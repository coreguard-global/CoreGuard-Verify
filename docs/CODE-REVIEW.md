# Code Review — CoreGuard Pi Verify

**Date:** 4 December 2026 · **Scope:** `server/*.mjs`, `public/js/*.js`, `public/sdk/pi-verify.mjs`,
`public/embed-badge.js`, `scripts/*.mjs` · **Method:** full read of each file, then every claim turned
into a check in `scripts/verify-all.mjs` (70 assertions) and run twice from a clean store.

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

## Accepted risks (deliberate, with the reason)

| Risk | Why it is accepted here | What changes before mainnet |
|---|---|---|
| `GET /api/merchant/summary` is public | Testnet transparency is the demo: a judge can read the ledger without an account. Only shortened ids, amounts and verdicts are exposed — no identity, no secrets. | Gate behind merchant auth or scope it to a merchant id. |
| No CSRF token | Session cookie is `SameSite=Lax`, bodies are JSON, and every call is same-origin `fetch`. | Add an origin/`Sec-Fetch-Site` check and a per-session token. |
| Single JSON document store (`.data/store.json`) | One process, atomic tmp+rename writes, bounded arrays. Keeps the audit surface small and dependency-free. | SQLite or Postgres with real transactions; the ledger is the system of record. |
| No rate limiting | Demo scale; `/api/attack/:id` writes a receipt per call. | Per-IP and per-session limits before any public deployment. |
| `invoice_match` passes when metadata is absent | The Platform API does not always return metadata for a payment; refusing every such payment would block honest ones. It is recorded as `not provided` in the evidence. | Make metadata mandatory once the live integration is registered. |
| Issuer private key in the data file | Prototype convenience, same file as the ledger, excluded from git. | KMS / env secret, rotation, and a published key history. |

## Not claimed

- No security audit was performed. This is an internal review, not an external one.
- No Pi protocol-level interception or protection exists or is claimed.
- No mainnet, production, revenue, customer or partnership claim is made by this review or the code
  it describes.

## Reproduce

```bash
npm start                 # terminal 1
npm run verify            # terminal 2 — 70 checks, exits non-zero on any disagreement
```
