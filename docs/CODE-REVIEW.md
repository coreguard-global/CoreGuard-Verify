# Code Review — CoreGuard Pi Verify

**Date:** 5 December 2026 · **Scope:** `server/*.mjs`, `public/js/*.js`, `public/sdk/pi-verify.mjs`,
`public/embed-badge.js`, `scripts/*.mjs` · **Method:** full read of each file, then every claim turned
into a check in `scripts/verify-all.mjs` (269 assertions) and run twice from a clean store.

Nothing below is a claim about production readiness. `VERIFIED != SAFE`, `PASS != SAFE`,
`UNKNOWN != success`.

## Summary

| # | Severity | Area | Finding | Status |
|---|---|---|---|---|
| 1 | Critical | Retry | A repeated `authorize` blocked itself on its own nonce | Fixed |
| 2 | Critical | Retry | A repeated `complete` downgraded a paid order to `UNKNOWN` | Fixed |
| 3 | High | Auth | `complete` accepted payments this server never authorized | Fixed |
| 4 | High | Auth | Any Pioneer could complete another Pioneer's intent | Fixed |
| 5 | High | XSS | Invoice label/id injected into `innerHTML` unescaped | Fixed |
| 6 | High | Integrity | Anyone could publish a price-book entry | Fixed |
| 7 | High | Verifiability | Receipts were HMAC-only, so "independent" verification needed our secret | Fixed |
| 8 | Medium | Reliability | No resume path for payments Pi hands back | Fixed |
| 9 | Medium | Reliability | Pi transport had no timeout and no retry policy | Fixed |
| 10 | Medium | Robustness | Oversized body reset the socket instead of answering 413 | Fixed |
| 11 | Low | Correctness | `verifyReceipt` status had a tautological branch | Fixed |
| 12 | Low | Hardening | Session cookie missing `Secure` on https | Fixed |
| 13 | Low | Hardening | A malformed cookie produced a 500 instead of "anonymous" | Fixed |
| 14 | High | Auth | A payment refused at authorization could still be settled by a later `complete` | Fixed |
| 15 | Medium | Hardening | Static path containment used a bare `startsWith`, so a sibling directory named `public*` was reachable | Fixed |
| 16 | Medium | Honesty | The sandbox UI claimed the token was "verified against `GET /v2/me`" when no token exists | Fixed |
| 17 | Medium | Hardening | No CSP / `Referrer-Policy` / `Permissions-Policy` on served pages | Fixed |
| 18 | Low | Integrity | An `UNKNOWN` receipt from a failed approval carried no failing check, so its verdict was incoherent | Fixed |
| 19 | Low | UX | A just-paid invoice stayed payable, walking the buyer into a duplicate `BLOCK` | Fixed |
| 20 | Low | Robustness | `verify.html` "load latest receipt" had no error path | Fixed |
| 21 | High | Access control | Any signed-in Pioneer could read the whole ledger and retire any invoice | Fixed |
| 22 | High | Access control | A freshly deployed store could be claimed by the first signed-in stranger | Fixed |
| 23 | High | Availability | A loop could flood the public API into writing receipts without limit | Fixed |

## The two critical ones, in detail

### 1–2. Retry safety

**What was wrong.** `authorizePayment` consumed the intent nonce on the first success, and
`completePayment` re-read and re-completed the payment every time it was called. Pi's SDK can fire
`onReadyForServerApproval` twice, and a mobile network duplicates POSTs. So:

- the second `authorize` saw its own nonce in `db().nonces` and returned `BLOCK` — a legitimate
  payment refused to the buyer;
- the second `complete` called `POST /v2/payments/{id}/complete` on an already-completed payment,
  the Platform API answered with an error, and the code recorded `UNKNOWN` for a payment that was
  **already paid**, issuing a second, contradictory receipt.

**Why it matters.** Both are the worst class of bug for this product: money moved and the receipt
says it did not. A store would be told "unproven" about a settled 50 Pi payment.

**Fix.** Both calls are now idempotent on `paymentId`. A payment that already has a decision returns
that decision and its sealed receipt (`idempotent: true`), and the ledger is not written twice. A
retry of the same `paymentId` is also excluded from the duplicate-payment check, so it is judged as a
retry rather than as a second payment.

**Proof.** `authorize` twice → same `receiptId`, both `ALLOW`. `complete` twice → same `receiptId`,
both `ALLOW`, order stays `PAID`. Resume on a settled payment → `ALLOW` with the sealed receipt.

### 3–4. Authorization before completion

`completePayment` trusted the `intentId`/`paymentId` pair from the request body. Nothing required the
payment to exist in the ledger, and nothing compared `intent.uid` to the session. Completion is the
step that marks an order paid, so this was the shortest path to a fake settlement.

**Fix.** `complete` requires a recorded authorization for that exact payment and intent; otherwise it
returns a `BLOCK` receipt explaining that completion must follow an approval. Both payment routes
return `403` when the intent belongs to another Pioneer. (The policy engine already checked the
session for `authorize`; this makes the boundary explicit at the route.)

**Proof.** Fabricated `paymentId` → `BLOCK`. A second Pioneer using my `intentId` → `403`.

### 7. A seal that can actually be checked by someone else

Receipts were sealed with HMAC-SHA256. HMAC needs the shared secret, so "anyone can verify without
trusting the issuer" was — strictly — false: you had to ask our server, which holds the key.

**Fix.** Every receipt now also carries an **Ed25519** seal (`seal.value`) and the public key that
signed it. The server publishes its half at `GET /api/issuer-key`. Chain integrity still comes from
the ordered SHA-256 chain, and the HMAC stays as a second internal seal.

`scripts/verify-receipt.mjs` is a standalone verifier: it takes a receipt on stdin or as a file,
rebuilds the chain, and checks the Ed25519 signature against the published key. It does not import
CoreGuard code, does not need a session, and exits non-zero when the file was edited.

```bash
curl -s http://127.0.0.1:3000/api/receipts/rcpt_xxx | node scripts/verify-receipt.mjs
```

A receipt re-signed with a key the issuer does not publish is refused (`TAMPERED`), so carrying the
public key inside the receipt cannot be used to self-certify a forgery.

## Round 2 — signed-in view and second pass

This pass reviewed what a **signed-in** Pioneer and merchant actually see, at 390 px and 360 px, by
driving a real browser through sign-in → pay → replay → merchant, and re-read every server and
browser file. Screenshots were inspected, not just taken.

### 14. A refusal could be undone by a late completion

**What was wrong.** `authorize` could return `BLOCK` and write `status: BLOCK` to the ledger, but
`completePayment` only checked for "no record" and "already PAID". A `complete` call for a refused
payment therefore re-read the payment from the platform and re-judged it. In sandbox the missing
record made it fail closed, but the invariant the product advertises — *a refusal happens before the
wallet opens, so no funds ever move* — was enforced by luck, not by code.

**Fix.** `completePayment` now refuses outright when the payment was refused at authorization, and
seals a `BLOCK` receipt that says completion is unavailable. The refusal is final.

**Proof.** Two new checks: a refused payment completed later is `BLOCK`, the reason names the
refusal, the receipt carries a failing check, and that receipt still verifies `VALID`.

### 15. Path containment, by prefix instead of by boundary

`path.join(PUBLIC_DIR, rel)` was checked with `target.startsWith(PUBLIC_DIR)`, which also accepts
`…/public-backup/x`. The check now requires the separator (`PUBLIC_DIR + path.sep`). The traversal
assertion in `verify-all.mjs` covers the behaviour.

### 16. The sandbox claimed a verification that never happened

The Identity card said *"A Pi access token is verified server-side against `GET /v2/me`"* in both
lanes. In sandbox no token is sent to Pi at all, so the sentence was false in the exact mode used for
the demo. The copy, the pill (`sandbox · …` instead of `verified · …`) and the note under it are now
mode-aware, and the sandbox text says plainly that nothing was verified.

### 17. Pages had no security policy

Static responses now carry a CSP (`default-src 'self'`, scripts same-origin, `object-src 'none'`,
`base-uri 'none'`, `form-action 'self'`), `Referrer-Policy: no-referrer` and a restrictive
`Permissions-Policy`. Google Fonts stays the one explicit exception (`style-src`/`font-src`), because
the design loads Sora and Inter; everything else the app needs is same-origin. `script-src` keeps
`'unsafe-inline'` for the two pages that ship an inline module, which is stated here rather than
hidden. All seven pages were re-rendered under the policy with zero console violations.

`frame-ancestors` / `X-Frame-Options` are deliberately **not** set: the review environment previews
the app inside an iframe, and a deny rule would break that preview. A real deployment should send
`frame-ancestors 'none'`.

### 18–20. Smaller corrections

- A receipt for a failed approval was `UNKNOWN` with every check passing, which is self-contradictory
  evidence. The approval failure now pushes a failing `approval` check, and verification requires a
  verdict to be earned in both directions: `ALLOW` with no failures, `BLOCK`/`UNKNOWN` with at least
  one. `UNKNOWN` receipts are therefore still `VALID` (their seal and chain are intact) — the
  coherence check is about the evidence, not about whether the payment succeeded.
- A paid invoice stayed selected and payable. It now settles in place — dimmed, disabled, still
  selected so the total keeps matching the receipt above it — and the pay button stays disabled until
  another invoice is chosen.
- `verify.html`'s "load latest receipt" could reject silently; it now reports the error.

## Round 3 — merchant identity

### 21. The merchant hub was authenticated but not authorised

**What was wrong.** Every route in the hub checked only that *someone* was signed in. A second
Pioneer could read the whole payment ledger — settled volume, refused attempts, transaction ids,
shortened buyer uids — through `GET /api/merchant/summary`, and could retire any invoice in the
price book with `DELETE /api/invoices/:id`. Signing in is not the same as owning the store, and the
merchant page never distinguished the two.

**Fix.** A store now has a single owner, stored in the ledger and resolvable from
`PI_MERCHANT_UID` when a deployment wants to pin it:

- `POST /api/merchant/claim` (sandbox demo only — see #22) claims an **unowned** store once. An owned
  store answers `409` and names its owner — even when the owner asks again; claiming without a
  session is `401`.
- `GET /api/merchant/summary` is `401` anonymous, `403` for a signed-in non-owner.
- `POST /api/invoices` and `DELETE /api/invoices/:id` are `401` anonymous, `403` non-owner. Retiring a
  price moves money exactly as much as publishing one does, so it gets the same gate.
- Reads that were meant to be public stay public: `GET /api/invoices` and `GET /api/badge/:id` answer
  without an account, which is what a PiNet visitor needs. `GET /api/merchant` exposes only the
  owner's handle and whether the current session is that owner — never the ledger, never a uid.

The hub renders the price book for everyone and hides the KPI row, the ledger and the activity feed
until the session is the owner; the publish button stays disabled and says why, and an unowned demo
store offers the claim as an explicit button instead of doing it silently on sign-in.

**Proof.** Five new checks at the time: anonymous `401`, non-owner `403` (summary, publish, retire),
a second claim `409`, and the public book/badge still answering `200`. The suite stands at 269 checks,
0 failed; #22 below added the fourteen that cover who may become the owner in the first place.

### 22. A fresh store handed itself to the first visitor who signed in

**What was wrong.** The owner gate from #21 was real, but the identity it checked was first-come. On a
brand-new deployment with no `PI_MERCHANT_UID`, any signed-in Pioneer could `POST
/api/merchant/claim` and become the owner. The first person to open the merchant page after go-live —
a stranger browsing PiNet, or an early visitor — would hold the payment ledger and every price write.
Merchant ownership cannot be something a stranger takes by being first.

**Fix.** Ownership is explicit for anything that looks like a deployment:

- The first-come claim is a **sandbox-demo** convenience. Live mode (`PI_API_KEY` set) never accepts
  it, and `PI_MERCHANT_CLAIM=off` disables it in the sandbox too. The refusal is `403` with
  `code: OWNER_NOT_CONFIGURED` and the exact setup command; it is not a silent no-op.
- A real deployment names its owner with `PI_MERCHANT_UID`, or an operator runs
  `node scripts/set-merchant.mjs <uid> [username]` — a shell-only step that writes the ledger file and
  is unreachable over HTTP. The script refuses to run when the env pin is set, because the pin wins.
- Moving an owned store is `--handover <uid> [username]` and nothing else: a plain set refuses an owned
  store and a same-uid handover is refused, so a transfer is never a side effect. The record keeps
  `handover.from`, and after the restart the old owner answers `403` on the ledger and on price
  writes while the new owner writes normally.
- An unowned store has no writable surface: `POST /api/invoices` and `DELETE /api/invoices/:id` answer
  `403 OWNER_NOT_CONFIGURED`, and `GET /api/merchant/summary` answers `403`. `GET /api/invoices` and
  `GET /api/badge/:id` stay public, which is correct for an unowned store.
- `GET /api/merchant` reports `claimPolicy: 'sandbox-demo' | 'operator-only'`, so the hub explains why
  the claim button is absent instead of hiding a live store's owner gap.

The hub's note separates "claim this demo store" from "the operator must configure an owner", and the
publish button stays disabled with the same explanation.

**Proof.** Twenty-one checks against two isolated stores (own `PI_DATA_DIR`, own port). A fresh sandbox
store still offers the demo claim and its first signed-in visitor becomes the owner. The same server
with claims off starts unowned, offers no claim, and refuses a signed-in visitor's claim, price write
and ledger read while the price book stays public; `scripts/set-merchant.mjs` then sets the owner and
hands the store to another uid — the old owner is refused the ledger and price writes, the new owner
publishes a price, and a plain set or a same-uid handover is refused. Plus three on the main store: the
ownership policy is reported, the store identity stays public to an anonymous visitor without leaking
a ledger, and a repeat claim on an owned store is refused with `409` — 123 checks, 0 failed.

### 23. Nothing stopped a flood from writing receipts

**What was wrong.** The public API had no limit at all. `POST /api/attack/:id` seals and stores a
receipt per call and needs no session, and the payment routes write intents, payments and receipts too.
One loop could fill the bounded ledger, drown the merchant's activity feed and burn the Platform API
calls the live transport makes — the app would look "protected" while being trivially unusable.

**Fix.** Every `/api/*` call except `/api/health` passes a fixed one-minute window checked twice —
per session uid and per client IP — before the body is read and before any handler runs:

- attack 40/min per IP, 15/min per session; money (intents, authorize, complete, resume) 120/30;
  price and claim writes 40/20; sign-in 30 per IP; everything else 1200 per IP.
- A refused call answers `429` with `code: RATE_LIMITED`, the bucket and a `Retry-After` header, and
  writes nothing — no receipt, no intent, no event. `GET /api/stats` shows the receipt count unchanged.
- `X-Forwarded-For` is ignored unless `PI_TRUST_PROXY=1`, because otherwise a caller mints a new IP per
  request. Budgets are tunable with `PI_RATE_LIMITS` and published at `/api/config`.

This is a coarse flood guard, not a DDoS defence: an attacker with many IPs still needs an upstream
limiter, which is listed as an accepted risk rather than implied away.

**Proof.** Eleven checks against a third isolated store with tight budgets: the attack lab refuses the
fourth call from one session and the seventh per IP, the receipt count does not move on either refusal,
the `429` carries `Retry-After`, payment intents are capped per session while another session keeps its
own budget, sign-in is capped per IP, a read flood is refused, and `/api/config` publishes the policy —
269 checks, 0 failed.

## Audit write cost on the payment path

The audit line was written with `fsync` inside the request, and that disk wait sat on `authorize` and
`complete`. It is now buffered by default (`PI_AUDIT_MODE=batched`, flush every 25ms or 200 lines,
`fsync` on the flush) with `PI_AUDIT_MODE=sync` kept for deployments that need the line through a hard
kill. `npm run bench:audit` runs the same 120 authorize+complete cycles against three servers that
differ only in how the audit line is written, interleaved and with the order swapped each round:

| mode | authorize p50 | complete p50 | writer time per cycle (its own counters) |
| --- | --- | --- | --- |
| `sync` | 2.99ms | 2.99ms | 3.58ms (1.69ms of it `fsync`, ~8 flushes) |
| `batched` (default) | 2.89ms | 2.87ms | 0.53ms (0.25ms `fsync`, ~0.8 flushes) |
| `sync`, `PI_AUDIT_FSYNC=0` | 2.82ms | 2.82ms | 0.41ms |

What the numbers say, and what they do not: the writer's own `write`+`fsync` time drops by roughly
3ms per payment cycle (a direct measurement of `audit()` puts a synced line at ~140µs versus ~1–2µs
buffered on this VM's 9p `/tmp`), but the end-to-end p50 difference measured here is 0.1–0.2ms and
inside the run-to-run noise. **No latency win is claimed.** The change is justified by removing a
synchronous disk wait from the request path and by the measured per-event cost, not by a headline
number; re-run `npm run bench:audit` on the target host before quoting any figure.

## Hardening pass (follow-up review)

These items were fixed after the first review and merge. Each one is covered by
the suite; the count grew from 123 to 269 checks.

| priority | item | what changed | proof |
| --- | --- | --- | --- |
| P0 | CSRF | `SameSite=Strict`; every mutating `/api/*` request is checked against `Origin` and `Sec-Fetch-Site`; `PI_ALLOWED_ORIGINS` covers a proxy's public origin | foreign origin `403 CSRF_ORIGIN`, cross-site `403 CSRF_SITE`, same-origin `200`, reads unaffected |
| P0 | Receipt retention | receipts moved to append-only `receipts.ndjson` with `fsync`; legacy `store.json` arrays migrate once; the 400-record cap is gone; filters and `limit` on `GET /api/receipts` | 5 receipts appended, file lines match, restart keeps all, 405 records kept, legacy store no longer carries receipts |
| P1 | Secrets | `PI_SESSION_SECRET`, `PI_RECEIPT_SECRET`, `PI_ISSUER_KEY`/`PI_ISSUER_KEY_FILE` are read first; a short secret refuses to boot | short secret exits non-zero, env issuer key is the published one |
| P1 | Single writer | pid lock on `PI_DATA_DIR`; a second process exits instead of overwriting; stale locks are reclaimed | second server refused, clean stop releases, SIGKILL lock reclaimed |
| P1 | KMS/HSM signer | `PI_KMS_PROVIDER=command` signs through an external command (HSM/KMS CLI) without the private key entering the process; every provider is self-checked at boot; `PI_ISSUER_PUBLIC_KEYS` keeps rotated-out keys verifiable | command-signed receipt verifies `VALID`, a failing command stops the server, old receipt `VALID` with history and `TAMPERED` without it |
| P1 | SQLite + leadership lease | `PI_STORE=sqlite` stores state, receipts and a renewable lease in `store.db`; active/passive failover with write fencing; one-way migration from the JSON directory | SQLite restart keeps receipts, JSON receipts migrate, second instance refused, standby takes over after SIGKILL, graceful stop releases |
| P2 | Postgres + Supabase | `PI_STORE=postgres` (Supabase-compatible) with queued writes flushed before the response; Supabase read model with RLS; Lovable dashboard spec; JSON→Postgres migration; fleet-wide rate limiting with `PI_RATE_SHARED=1` (atomic Postgres buckets); active-active replicas with `PI_MULTIINSTANCE=1` (no lease, optimistic-concurrency state writes, conflicts fail the one request with 409) | 27 Postgres checks (durability before response, restart, lease takeover, migration, shared bucket carried across instances, two active-active instances both serving and writing) and 11 RLS checks (anon, two merchants, forged write refused, service role) |
| P2 | x402 server leg | `PI_X402=1`: `GET /api/x402`, a 402 challenge for a priced invoice, verify/settle routes with the Pi scheme over PIAR/1, sandbox-only settlement, replay refusal | 14 checks: off by default, challenge header, server-side price/payee, verify, labelled settlement, PAYMENT-RESPONSE, replay refused, amount tamper, malformed envelope |
| P2 | FABRIC conformance | `fabric/` matches the official SDK for webhook HMAC, recovery Ed25519, auth headers, idempotency, error envelopes and MCP envelopes; official vectors plus a live cross-check | 20 tests + conformance: the official SDK's signatures verify with ours and ours match theirs byte for byte |
| P2 | FABRIC REST client | `FabricClient` mirrors the official SDK methods (`me`, `getEvents`, `searchListings`, `createOffer`, recovery, session) with injected fetch and `watchEvents` (cursor store, dedupe, backoff) | 5 tests against a local stub: auth scheme, query, idempotency reuse, error envelope, event dedupe/cursor |
| P2 | x402 middleware + client | resource-server middleware (402 challenge, verify, handler, settle-after-success, PAYMENT-RESPONSE), facilitator HTTP surface (`/verify`, `/settle`) and a paying fetch (one signed retry) | 9 tests: challenge, allow, replay, invalid payload, failed handler does not settle, facilitator routes, client retry/decline, real-socket exchange |
| P2 | Official Pi SDK | `public/js/pi-sdk.js` loads `window.Pi` from `sdk.minepi.com`, initializes once, and only calls authenticate/payments inside Pi Browser; CSP allows the official origins; `wallet_address`/native features available | static integration; the sandbox fallback is covered by the existing sign-in checks |
| P2 | Pi transport completeness | `cancel`, `getIncompletePayments` and A2U `createA2UPayment` added to both transports; `POST /api/payments/cancel` only before settlement | cancel confirmed, cancelled payment cannot complete, anonymous cancel 401 |
| P2 | Guard MCP server | `robot/packages/mcp/server.mjs` (stdio) and `http-server.mjs` (stateless sessions + SSE stream, optional Bearer auth): `authorize_robot_operation`, `verify_robot_completion`, `verify_capability_token`, `audit_chain`; fail-closed when unconfigured | 13 tests: handshake, tools/list, notifications, errors, unconfigured refusal, stdio authorize session, HTTP initialize/authorize, session lifecycle (issue/404/DELETE), bearer auth, SSE first chunk, batch, parse errors |
| P2 | Submission packages | `submissions/pi-app/` (listing metadata + copy), `submissions/om1/` (mode JSON5 mounting the MCP server) and `submissions/openmind/` (pitch, integration proposal, one-pager, outreach templates); `docs/SUBMISSION.md` runbook | `npm run check:submission`: 29 checks (fields, referenced files, no forbidden claim, OM1 mode fields, no invented email addresses) |
| P1 | Delegated capability chain | `robot-delegation.js`: operator → fleet → robot sub-tokens that can only attenuate (operation, ceilings, destination, window), each link signed and digest-linked; signed revocation lists fail closed when invalid or expired | 7 tests: two-level chain PASS, widened ceiling refused at creation and verification, window widening refused, wrong delegator/broken link BLOCK, revoked digest and revoked robot BLOCK |
| P1 | Offline bundles + sync | `robot-sync.js`: a robot signs a batch of authorizations/completions offline; verification re-checks every record, duplicates inside a bundle BLOCK, `syncInto` merge is idempotent by receipt id / completion digest | 5 tests: PASS bundle, tamper BLOCK, duplicate BLOCK, unlinked completion BLOCK, double-sync adds nothing |
| P1 | Daily Merkle anchor | `robot-anchor.js`: one signed root per day over the day's receipt digests, with inclusion proofs for single receipts | 6 tests: anchor PASS, deterministic order-sensitive root, tampered day BLOCK, inclusion proofs for every index, forged signature BLOCK, empty day |
| P2 | One-command pilot + vectors | `robot/scripts/pilot.mjs`: delegation → authorize → x402 verify/settle (sandbox) → completion → audit → anchor → bundle sync, 16 steps with expected refusals; deterministic x402 Pi vectors in `x402/conformance/pi-vectors.json` replayed by tests | pilot test; vectors test (6 committed vectors, exact-ok settles once then refuses replay) |
| P2 | Fuzzing + benchmarks | deterministic mutation fuzz over tokens/authorizations/completions/headers/webhooks/MCP frames (760+ runs, must BLOCK or refuse, never throw); `bench.mjs` measures guard + facilitator throughput | fuzz found and fixed a real bug (verifyAuthorization threw on a malformed amount); numbers in `docs/BENCHMARKS.md` |
| Python robot verifier | `python/robot_verify.py`: stdlib-only canonical JSON + pure-Python Ed25519 verify **and issuance** (signing) for capability tokens, sensor measurements and completions, plus verification of PIAR/1 receipts, delegation chains (with revocation) and offline bundles, checked against vectors generated by the JS guard | 16 unittest cases (token/completion/PIAR/delegation/bundle vectors, issuance byte-identical to JS, garbage never raises) |
| Horizon read-back | `server/horizon.mjs` + completion integration: with `PI_HORIZON_VERIFY=1` the server independently confirms txid + payee + amount on Horizon; a mismatch downgrades the execution receipt to UNKNOWN | 3 unit checks (match/wrong amount/404) + 3 integration checks (ALLOW with read-back check, unconfirmed payment UNKNOWN) |
| Native verification | injectable `signatureVerifier` seam in the PIAR/1 core; `PI_NATIVE_VERIFY=1` wires `node:crypto` verification into the server bridge, x402 facilitator and robot guard paths with identical decisions | 3 piar1 tests (same PASS/BLOCK decisions) + 3 server checks; verifyAuthorization 16.0 → 0.9 ms/op locally |
| P2 | A2U operator policy | `POST /api/payments/a2u` behind `PI_A2U_ENABLED=1`: store-owner session only, per-payment and per-day caps, sealed receipt, both transports | 8 checks: disabled by default, owner payout + VALID receipt, over-payment 422, over-daily 422, non-owner 403 |
| P2 | Daily evidence anchor | `GET /api/anchor?date=` returns one signed Merkle root over the day's evidence receipts (leaves included); `POST /api/anchor/verify` recomputes root+digest and checks the signature against the published issuer key (incl. rotated keys) | 3 checks: anchor over today's receipts, valid verifies, tampered root refused |
| P2 | OpenAPI + release signing | `GET /api/openapi.json` serves the OpenAPI 3.1 description (the suite extracts every `route()` from `server/index.mjs` and fails on drift); `scripts/release-assets.mjs` writes signed `SHA256SUMS` + CycloneDX SBOM and verifies them | 3 OpenAPI checks + 5 release-asset checks (generate, sums match, SBOM parses, verify passes, tampered sums rejected) |
| P2 | Selective disclosure + witness | `robot-disclosure.js`: holder-signed redacted copies (salts stay private; full reveal re-proves every field) — attested redaction, not ZK; `POST /api/anchor/publish` (owner only) pushes the day anchor to an independent witness (`server/witness.mjs`) that re-verifies before storing | 6 disclosure tests + 5 witness checks (publish, stored root matches, tampered anchor 422, non-owner 403) |
| P1 | Merkle selective disclosure | `createMerkleDisclosure`: every envelope field is a salted leaf under one holder-signed root; disclosed fields carry inclusion proofs a verifier folds to the root, hidden fields stay behind their salts until a full reveal re-proves every leaf — cryptographic binding, still not zero-knowledge | 5 tests (verify PASS + hidden fields absent, tampered disclosed value BLOCKs, forged signature BLOCKs, reveal PASS / wrong salt BLOCKs) |
| P1 | ZK range proof | `robot-zkp.js` + `ed25519-group.js`: a real zero-knowledge proof that a committed amount is in `[0, ceiling]` (Pedersen commitment on ed25519, per-bit Chaum-Pedersen OR-proofs, Fiat-Shamir). The amount and every bit stay hidden. Not a SNARK over the receipt; `docs/ZK-DISCLOSURE.md` states the exact statement, the limits and the circuit path | 11 tests (valid PASS + no amount leak, boundary, zero, over-ceiling refused, tampered commitment/challenge/response/residual BLOCK, swapped commitment BLOCK, raised ceiling BLOCK, missing context BLOCK, malformed never throws, hiding/binding) |
| P1 | Receipt-amount SNARK | `zk/`: Groth16 (bn128) circuit over one SHA-256 block (`receiptDigest \|\| amount \|\| salt`) plus an in-circuit 64-bit `amount <= ceiling` check; `robot-zk-binding.js` is the guard-signed `RZKB/1` binding the circuit proves over. 30,549 constraints, 65 public signals. A committed proof vector is re-verified in CI; phase 1 is the Hermez 15 ptau (blake2b pinned) and phase 2 is a single-party dev contribution labelled `DEV_SETUP_NOT_AUDITED`, so it is not trusted | 13 tests: circuit compiles and matches its committed shape/R1CS digest, the circuit's constraints reject over-ceiling/other-amount/other-receipt witnesses, the committed proof verifies, raised ceiling / swapped digest / tampered proof / leaked opening / tampered hash all fail |
| P1 | Issuer-attested ZK amount | `attestAmountCommitment` (guard verifies the opening and signs the commitment + receipt digest) + `verifyAmountAttestation` (pinned issuer signature, window, commitment match, range proof) — the holder no longer attests which amount was committed | 1 test covering PASS and four BLOCK paths (opening mismatch, other commitment, expired, forged signature) |
| P1 | Post-quantum hybrid signatures | `pq/src/xmss.js` (XMSS-SHA2 per RFC 8391: WOTS+, treeHash, MAC'd state file that persists before releasing a signature, exhaustion refuses) + `pq/src/hybrid.js` (Ed25519 AND XMSS over a key-bound preimage) + `robot-pq.js` sidecar over authorization receipts; `pq/src/runtime.js` probes ML-DSA/ML-KEM and reports QKD as hardware-only. ML-KEM (FIPS 203) is built and covered by its own row; no QKD claim | 13 pq tests (pinned vectors incl. XMSS-SHA2_10_256 OID/size, tamper matrix, exhaustion, state rollback, persist-before-release, hybrid BLOCK matrix) + 1 robot sidecar test |
| P1 | Post-quantum encryption (ML-KEM seal) | `pq/src/mlkem.js`: pure-JS ML-KEM per FIPS 203 (K-PKE + FO wrapper, implicit rejection, section 7 checks), ACVP-validated byte-for-byte incl. modified-ciphertext decapsulation; `pq/src/seal.js` AND-combines ML-KEM with X25519 under a transcript-bound AES-256-GCM key, one indistinguishable `UNSEAL_FAILED`; `robot-pq-seal.js` seals authorizations to robots; `pq/src/qkd.js` is a fail-closed hardware-adapter contract (QKD still NOT_CLAIMED) | 17 new pq tests (10 ML-KEM incl. 3 ACVP files' cases, 4 seal, 3 QKD) + 1 robot sealed-authorization test |
| P1 | ML-DSA signatures (FIPS 204) | `pq/src/mldsa.js`: pure-JS ML-DSA-44/65/87 (ExpandA/ExpandS/ExpandMask, SampleInBall, full NTT, Power2Round/Decompose/hints, hedged sign with rejection loop), ACVP-validated byte-for-byte (keygen, deterministic sign, valid/modified verify); Ed25519+ML-DSA AND hybrid + `robot-pq.js` ML-DSA attestation sidecar. Stateless lattice complement to XMSS | 12 new pq tests (8 ML-DSA incl. ACVP + NTT-vs-schoolbook, 4 hybrid) + 1 robot ML-DSA attestation test |
| P1 | ACVP-complete PQ coverage + mutation fuzz | NIST ACVP vectors now cover **every** parameter set (ML-KEM 512/768/1024, ML-DSA 44/65/87: keygen/encaps/sign/verify byte-for-byte incl. modified ciphertexts/signatures); `pq/test/fuzz.test.js` adds seeded single-bit mutation fuzzing across XMSS/ML-KEM/ML-DSA/hybrid/seal parsers (verifiers never throw/accept; decapsulation never reproduces the honest secret; seals throw only typed errors) | 7 new pq tests (2 all-set ACVP, 5 fuzz suites, ~970 mutations per run) |
| P1 | SLH-DSA signatures (FIPS 205) | `pq/src/slhdsa.js`: pure-JS SLH-DSA all 12 sets (SHA2/SHAKE tweakable hashes, WOTS+, FORS, hypertree, MGF1 Hmsg), ACVP-validated keygen (all sets) + deterministic sign/verify (128s both families); Ed25519+SLH-DSA hybrid + robot SLH-DSA attestation. Stateless hash-only third PQ signature family beside XMSS/ML-DSA | 11 new pq tests (7 SLH-DSA incl. ACVP, 4 hybrid) + 1 robot attestation test |
| P1 | SLH-DSA parity + fuzz completion | ACVP verification vectors now cover all 12 SLH-DSA sets; `python/slhdsa_verify.py` independently verifies SHA2-128s/128f (NIST vectors + JS-produced signature agree); mutation fuzz extended to SLH-DSA signatures and hybrids | 3 new pq tests (all-set ACVP verify, SLH fuzz, SLH hybrid fuzz) + 8-check Python parity suite in CI conformance job |
| P1 | FABRIC→OM1→RoboPay robotics pipeline | `robotics-pipeline.js`: offer→task→token→OM1 authorize→RoboPay dispatch gate→completion, HMAC-signed FABRIC events per transition, fail-closed at every step; `robopay.js` refuses dispatch unless authorization verifies and binds digest/amount/destination/robot. Live tunnel/robot remain external | 4 tests (happy path with signed events, over-cap BLOCK no-dispatch, non-PI refusal, tamper/expiry gate) + demo script |
| P1 | RoboPay tunnel acknowledgement loop | `robopay.js` adds signed TASK_ACK (robot Ed25519 over dispatch digest + robot id + receivedAt) with pinned-key, digest-binding and freshness verification; OM1 gains `verify_robot_ack`; pipeline requires a valid ack from the configured tunnel before completion counts (forged/stale/mismatched BLOCKs, dispatch kept for inspection). Live tunnel transport remains external | 5 tests (ack sign/verify, forged/stale/mismatch BLOCK, OM1 ack tool, pipeline ack-required happy path + forged-ack refusal) |
| P1 | FABRIC event delivery + MCP ack tool | `deliverFabricEvents` POSTs each signed pipeline event to the configured FABRIC webhook (injectable fetch; non-2xx/throw = FABRIC_DELIVERY_FAILED BLOCK with completion evidence retained); MCP stdio/HTTP expose `verify_robot_ack` alongside authorize/completion tools | 3 tests (delivery success captures signed POSTs, HTTP-500 delivery BLOCK, MCP ack tool ALLOW/BLOCK) |
| P1 | HTTP RoboPay tunnel client | `createHttpRoboPayTunnel`: POSTs dispatch JSON to the configured tunnel endpoint, returns the enveloped TASK_ACK; HTTP/network/malformed failures are typed errors the pipeline turns into BLOCK before completion. Live tunnel beside ROS2 remains external; demo runs a signing simulator endpoint behind the real client | 4 tests (client success + typed failures, pipeline over HTTP tunnel, forged-ack-over-HTTP refusal) |
| P1 | Pi killer rungs: wallet guard + browser overlay | `evaluateWalletSignPolicy` (SDK + browser twin `public/js/wallet-guard.js`, `guardCreatePayment` never invokes the wallet on BLOCK_SIGN) and fail-closed `public/js/overlay.js` verification chip (UNKNOWN until `/api/config` answers); ladder pinned honestly in `docs/PI-KILLER-FEATURES.md` (attestation service remains PLANNED) | 3 SDK tests (policy ALLOW/BLOCK matrix, malformed fail-closed, browser/SDK parity + callback-not-invoked) |
| P1 | B2B attestation service core | `attestation/` package: `issueAttestation` verifies every {receipt,intent} entry PASS (pinned receipt issuers) plus subject-destination binding before signing a CG-ATTEST/1 envelope over the receipt set (+ optional anchor root); `verifyAttestation`/`replayAttestationVerification` check digest, pinned signature, window and set-digest offline. Hosted endpoint remains deployment work, stated honestly | 4 tests (issue/verify/replay PASS, tampered/empty/duplicate refusal, tamper/forgery/expiry/pin BLOCK matrix) + demo |
| P1 | Hosted attestation endpoints | `server/attestation.mjs` + routes: owner-only `POST /api/attestations` over the tenant's VALID+ALLOW receipts (409 INSUFFICIENT_EVIDENCE when none), public fetch by id, offline-shape verify endpoint; OpenAPI paths added (drift-tested) | 8 new main-suite checks (issue, verify, tamper refusal, fetch by id, 401/403 issuance guards, empty-tenant 409) — suite 269 → 277 |
| P1 | Python parity for RoboPay dispatch/ack | `python/robot_verify.py` gains independent stdlib implementations of `verify_robopay_dispatch` and `verify_robopay_ack` (field sets, safety constants, Ed25519 ack signature, dispatch-digest binding, freshness); `robot/scripts/gen-python-vectors.mjs` emits 6 JS-generated RoboPay vectors so the Python side is checked against the reference, not itself | 3 new Python tests (dispatch cases, ack cases, malformed BLOCK) — Python suite 16 → 19 |
| P1 | Python parity for merchant attestations | `python/robot_verify.py` gains `verify_merchant_attestation` mirroring the hosted CG-ATTEST/1 verifier (exact reason strings, digest, id, receipt-set binding, window, SPKI pin, Ed25519); `server/attestation.mjs` accepts an explicit issuer so the vector generator never touches the store keypair, and `gen-python-vectors.mjs` derives expected results by calling the JS verifier itself | 2 new Python tests (6 vector cases via the reference-derived expectations + raw-hex pin equivalence) — Python suite 19 → 21 |
| P2 | Docs page + CI release assets | `public/docs.html` renders `/api/openapi.json` with no external resources; `.github/workflows/release-assets.yml` generates checksums/SBOM (signed with `RELEASE_SEED_HEX` when configured, unsigned otherwise) and uploads them on every `v*` tag | docs page served check; unsigned generate+verify checks |
| P2 | x402 batch settlement | `facilitator.settleBatch`: validate every item first (one invalid or duplicate refuses the batch and settles nothing), then settle sequentially; server route `POST /api/x402/settle-batch` (sandbox-only, same honesty rule) | 3 facilitator tests + 1 server check (batch of two settles together) |
| P1 | Observability | `X-Request-Id` on every response, one JSON log object per line, `GET /api/metrics` | request id echoed, every log line parses, metrics carry counters only |
| P1 | PIAR/1 bridge | `PI_PIAR1=1` issues a PIAR/1 receipt from the server-side intent before approval; `GET /api/piar1`, `POST /api/piar1/verify`; no receipt means no approval | authorize stays `ALLOW`, receipt verifies `PASS`, tampered intent `BLOCK`s, disabled server answers `503` |
| P1 | Multi-tenant isolation | A tenant owns a price book, a receiving wallet and its payments; invoices/intents/payments/receipts carry `tenantId`; `?tenant=` / `X-Tenant` selects one; cross-tenant ids answer `404`, merchant routes require the tenant owner; `/api/metrics` reports `tenants.byTenant` | `npm run verify:p1`: two tenants, price books exclude each other, cross-tenant retire/intent 404, per-tenant summary/metrics/payee |
| P1 | Restart + JSON → SQLite migration | `normalizeState` backfills tenant ids for rows written before tenancy; `PI_STORE=sqlite` imports an existing JSON ledger (state + evidence) on first start and leaves the old files untouched | verify:p1 pays, restarts on the same directory and re-verifies the receipt, then migrates a JSON ledger and re-verifies VALID |
| P1 | Structured audit | `audit.ndjson` next to the evidence: append-only, one JSON object per line, written for every business event; batched by default (`PI_AUDIT_MODE=sync` restores fsync per event); `GET /api/audit?tenant=` is owner-only and never contains secrets | verify:p1: alpha sees its own tenant/invoice/receipt lines, beta and anonymous get 403 |
| P1 | kid / key rotation | `kid` is derived (first 16 hex of SHA-256 over the raw key), never assigned; `/api/issuer-key` publishes the active kid plus a kid per rotated key, and every receipt's `seal.kid` names the key that sealed it | verify:p1 asserts the kid shape, the receipt↔key match and kids on rotated keys |
| P1 | Agent mandates | `server/mandates.mjs`: payer-granted, tenant-bound, total + daily caps, expiry ≤ 90d, optional invoice allowlist, revocation; `POST /api/mandates/:id/charge` judges the mandate before the wallet opens and records usage only on `ALLOW` | `verify:p3p4`: charge inside caps, daily cap `402`, total cap `402`, invoice not allowed `402`, revoked `402`, expired `402`, stranger `403`, and no charge recorded on refusal |
| P1 | Refunds | `server/refunds.mjs`: `REQUESTED -> SETTLED`, only a `PAID` payment of the same tenant, cumulative ≤ paid, idempotent `requestKey`, own sealed receipt, `SANDBOX_RECORDED` label | partial refund VALID receipt, over-refund `409 REFUND_EXCEEDS_PAYMENT`, retry returns the same record, unpaid payment refused, other tenant refused |
| P1 | Disputes | `OPEN -> RESOLVED`, one open per payment, outcome `UPHELD`/`REFUSED`, sealed resolution, no reopen | open, duplicate `409`, invalid outcome `400`, resolve once, receipt VALID, reopen `409` |
| P1 | Webhooks | `server/webhooks.mjs`: per-tenant endpoints, HMAC-SHA256 over `${timestamp}.${body}`, at-least-once with bounded backoff, attempt history, https/private-address rules outside sandbox, never in the money path | local listener receives `payment.settled` and `refund.settled` with a verifiable signature and timestamp; a dead endpoint stays `PENDING` with `attempts: 1` and a recorded error |
| P2 | CSV + KPI | `server/csv.mjs` (RFC 4180 quoting, formula defusing, stable headers) and `server/refunds.mjs#tenantKpis` | header stability, quoted comma/quote reason, `403` across tenants, gross `4` / refunded `2` / net `2`, refund rate `1.5`, disputes `1 upheld` |
| P2 | Receipt decision table | `docs/RECEIPTS.md` documents both families, the verdict mapping and what neither proves | linked from README and referenced by the review |
| P2 | Retention/proxy tests | restart retention and `PI_TRUST_PROXY` off/on run on isolated ports and directories | forwarded IP is ignored by default and honoured when trusted |

## Accepted risks (deliberate, with the reason)

| Risk | Why it is accepted here | What changes before mainnet |
|---|---|---|
| Demo claim in sandbox | A sandbox store with no configured owner can be claimed by its first signed-in visitor, because the demo needs a merchant lane without setup. It never runs in live mode, and `PI_MERCHANT_CLAIM=off` disables it. | Nothing — the live path requires an explicit owner before the store accepts writes. |
| CSRF token | The session cookie is `SameSite=Strict` and every mutating `/api/*` call is checked against `Origin`/`Sec-Fetch-Site`; bodies are JSON. A per-session token is still the belt-and-braces step. | Add a per-session CSRF token if a browser client ever needs cross-origin writes. |
| Storage durability | The JSON backend is a single-process document with a pid lock; SQLite and Postgres add transactions, a leadership lease and write fencing for active/passive failover. Postgres writes are committed before the response. This is still active/passive, not horizontal scale-out, and the rate limiter is per active instance. | A shared rate-limit store and a multi-writer state model before horizontal scale-out. |
| Fixed-window rate limiting | One in-memory counter per session and IP per minute on the active instance: a determined attacker with many IPs is slowed, not stopped, and a shared NAT can legitimately hit a budget. Buckets reset on failover. | Add an upstream WAF/CDN limiter and a shared counter store before any mainnet traffic. |
| `invoice_match` passes when metadata is absent | The Platform API does not always return metadata for a payment; refusing every such payment would block honest ones. It is recorded as `not provided` in the evidence. | Make metadata mandatory once the live integration is registered. |
| Sandbox issuer key in the data file | Only the fallback when no provider is configured: `PI_KMS_PROVIDER=command`, `PI_ISSUER_KEY`/`PI_ISSUER_KEY_FILE` and the HMAC secrets are read first, and a bad signer or short secret stops the process at boot. | Keep the KMS/HSM provider mandatory in production and document the key custody policy. |

## Not claimed

- No security audit was performed. This is an internal review, not an external one.
- No Pi protocol-level interception or protection exists or is claimed.
- No mainnet, production, revenue, customer or partnership claim is made by this review or the code
  it describes.

## Reproduce

```bash
npm start                 # terminal 1
npm run verify            # terminal 2 — 269 checks, exits non-zero on any disagreement
```
