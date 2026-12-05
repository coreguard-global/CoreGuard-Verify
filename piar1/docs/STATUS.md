# Status — honesty ledger

Last updated: 2026-12-05
Version: 0.1.0
Primary target: Pi testnet / sandbox. No mainnet execution is claimed.

This file records what exists, what was actually run, and what was not. If a
line here and a marketing sentence disagree, this file wins.

## BUILT

| Component | Notes |
| --- | --- |
| PIAR/1 core | canonical JSON, SHA-256, Ed25519, intent, policy, binding, receipt issue/verify |
| Fail-closed verifier | exact field sets, issuer pinning, network/binding/policy/window checks, `VERIFIER_ERROR` |
| Ed25519 issuer | node-only in-memory signer for CLI/tests/demo; not a KMS |
| Pi StrKey helpers | G/S encode, decode, CRC16 check |
| XDR structural check | standard base64, size, envelope type 2 or 5; no XDR field parsing |
| Horizon adapter | read-only transaction, payments, account and ledger reads; exercised against real Pi Testnet |
| Execution verifier | offline PASS gating + ledger evidence → PASS / BLOCK / HOLD |
| Pi Platform client | server-only approve / complete / cancel / reads; refuses browser-like runtime |
| `#v1.` bundles | encode, decode, size limit, pinned-key verification |
| CLI | `keygen`, `pubkey`, `issue`, `verify`, `verify-onchain`, `link`, `status` |
| Browser verifier | offline page, pure-JS Ed25519, localStorage pins, no network calls |
| Merchant console | demo HTTP API + UI, in-memory or single-file store |
| Claim guard | CI check for unsupported claims and hardcoded secrets |
| Docs | architecture, protocol, threat model, status, mainnet gate, reuse map |

## TEST_EXECUTED

- `npm test` — 71 tests, all passing on Node v22.23.2 (2026-12-05).
  - canonicalization, SHA-256 known answers, base64url
  - RFC 8032 Ed25519 vector + 40 cross-checks against `node:crypto`
  - StrKey round trips and checksum rejection
  - amount/Intent/policy normalization and fail-closed cases
  - receipt PASS plus every rejection code reachable offline
  - PAYMENT and XDR bindings, bundle round trips, trust-bootstrap refusal
  - mocked Horizon: PASS, BLOCK (failed tx, wrong hash, wrong XDR, window,
    memo) and HOLD (missing tx, unavailable, missing envelope/payment)
  - Pi Platform client request shape, server-only guard, error sanitization
  - merchant API: create → authorize → link → offline verify → completion
  - CLI end-to-end issue → verify → link, plus exit codes
- `npm run demo` — deterministic offline demo passed: valid PASS, tampered
  amount/destination/network/issuer BLOCK, expiry BLOCK, unpinned BLOCK, XDR
  binding PASS with `NOT_OBSERVABLE`.
- `npm run claims` — claim guard passes after the docs were added.
- `npm run live:testnet` — **real Pi Testnet, read-only.** On 2026-12-05 the
  script read ledger `28062765` (hash `b70de320…f38f7a2`), read real transaction
  `210f95b92089edc709383efcc3da64f5612c5274a278af2b3c28158ce0d2198e`, issued a
  local PIAR/1 XDR receipt over that exact envelope and got `PASS` with
  `executionProof: "HORIZON_TX"` and `XDR_BINDING_MISMATCH` satisfied. Evidence:
  [docs/evidence/testnet-read-back-2026-12-05.json](evidence/testnet-read-back-2026-12-05.json).
  This proves the read path and XDR binding against a real ledger. It does not
  prove a payment to a merchant, and it does not touch mainnet.

## NOT_EXERCISED

These are not done, and the repository does not claim them:

- **Real PAYMENT-bound execution.** Real testnet Horizon reads are exercised
  (latest ledger, transaction and XDR binding), but no real Pi payment to a
  merchant was made, so the PAYMENT branch of `verifyExecution` was exercised
  against a mocked Horizon only. It has not proven a real payment end to end.
- **Pi Browser / Pi SDK.** `Pi.createPayment`, `Pi.authenticate` and
  `Pi.Wallet.submitTransaction` were not run. The SDK only runs inside Pi
  Browser.
- **Pi Platform API.** Approve / complete / cancel were not called against the
  live service. A live test needs an app server key and a real app.
- **Mainnet.** No mainnet transaction, mainnet read, mainnet deployment or
  mainnet approval exists. `pinet:mainnet` is a constant, not evidence.
- **XDR semantics.** The envelope is fingerprinted exactly, but PIAR/1 does not
  decode operations, amounts or destinations from XDR. No third-party Stellar
  XDR library was used or checked.
- **Independent security review.** No external audit has been performed.
- **Browser automation.** The verifier page is a static module app; no headless
  browser E2E run is included in CI. Its core imports are covered by unit tests.
- **Load, fuzzing, long-run soak.** Not performed.
- **Key custody.** No HSM/KMS integration. The demo key is a file on disk.

## DEMO

The merchant console is a demonstration surface:

- no authentication, no accounts, no tenancy;
- one in-memory store, optionally one JSON file;
- no custody and no real funds;
- no Pi Platform approve/complete calls;
- static key file in `.data/` with mode `0600`.

Do not expose it to the public internet.

## NOT_INCLUDED

- Execution proof in an offline receipt. Every offline result says
  `executionProof: "NOT_INCLUDED"`.
- Policy observability for XDR receipts. They report `NOT_OBSERVABLE`.
- Transaction submission, wallet signing, custody, escrow, refunds.
- Badges, delivery, court, recovery, agent-commerce or marketing surfaces.
- A production identity system for issuers. Pinning is the whole trust model.

## Known limitations

1. **Trust is a pinned key.** A verifier with no pin cannot verify. A verifier
   that pins the wrong key will confidently verify the wrong issuer.
2. **HOLD is common on a fresh transaction.** Horizon visibility can lag; the
   caller must retry rather than treat HOLD as failure or success.
3. **XDR receipts are not amount-checked.** Use PAYMENT binding for policy.
4. **The memo check is exact text only.** No hash-memo support in this version.
5. **Clock skew is 30 seconds by default.** A badly skewed verifier clock will
   reject valid receipts or accept near-expiry ones within the skew window.
6. **The demo issuer key is not isolated.** Real deployments need KMS/HSM and
   key rotation; this version has neither.

## Evidence policy

A claim of execution requires a real transaction hash on the named network, a
ledger number and a reproducible read. A claim of mainnet requires the same on
mainnet, plus the mainnet gate. Until then: `NOT_EXERCISED`.
