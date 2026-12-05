# Security policy

Please report vulnerabilities privately through GitHub Security Advisories on
this repository. Do not open a public issue for a signature bypass, a
canonicalization ambiguity, a receipt-forgery path, a key-handling defect, an
ownership or rate-limit bypass, or a path-traversal in the static server.

Include the affected file, the exact input, the observed result and the result
you expected.

## Scope

This repository has two surfaces:

1. **The Pi app / merchant prototype** (`server/`, `public/`) — sessions, store
   ownership, price book, rate limits, CSRF/Origin checks, evidence receipts
   (`cg-pi-receipt/1`) in append-only `receipts.ndjson`, the single-writer data
   lock, sandbox/live transport. Report auth bypass, ownership takeover, refusal
   revival, receipt forgery, unbounded body or traversal issues here.
2. **The PIAR/1 authorization module** (`piar1/`) — its full threat model and
   scope are in `piar1/SECURITY.md` and `piar1/docs/THREAT-MODEL.md`. Report
   canonicalization, binding, policy, pinning, clock and on-chain decision
   issues there.

## Rules that are not negotiable

- `VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != VERIFIED`. Missing evidence is
  never success.
- The Pi Platform app server key stays server-side. It must never reach a
  browser, a receipt, a bundle, a log or a shared URL.
- No submit path in the verifier. Horizon access is read-only.
- Fail closed. A verifier exception is a refusal, not a pass.
- No mainnet claim without a real mainnet transaction hash and ledger evidence.

## Key handling

The issuer key can stay outside this process: `PI_KMS_PROVIDER=command` sends
the bytes to sign to an HSM/KMS CLI over stdin and reads back a 64-byte
signature, with the public key pinned by `PI_KMS_PUBLIC_KEY` and checked at
boot. Otherwise the key and the HMAC secrets are read from the environment
first: `PI_ISSUER_KEY` / `PI_ISSUER_KEY_FILE`, `PI_SESSION_SECRET` and
`PI_RECEIPT_SECRET`. A secret shorter than 32 characters or a signer that does
not match its public key stops the process at boot. `PI_ISSUER_PUBLIC_KEYS`
publishes rotated-out keys for verification. Only when none is configured does
a sandbox deployment fall back to a generated key and secrets under the
git-ignored data directory (mode `0600`). That fallback is not a production key
store. Treat any key that has appeared in a log, shell history, bundle or
screenshot as compromised.

## Hardening in this tree

- The session cookie is `HttpOnly; SameSite=Strict` and mutating API calls are
  origin-checked (`Origin` / `Sec-Fetch-Site`).
- Receipts are immutable evidence: append-only, `fsync`ed or transactional,
  never truncated.
- With the JSON backend one process owns one data directory (pid lock); with
  SQLite a renewable leadership lease fences every write and gives
  active/passive failover.
- Request ids and JSON logs never include bodies, cookies or secrets.
- `docs/OPERATIONS.md` documents configuration, retention, proxy trust,
  rotation and the remaining limits (in-memory rate limiter, no Postgres
  backend).

## Claims

`piar1/scripts/check-claims.mjs` rejects unsupported claims in the module's
docs. `piar1/docs/STATUS.md` must keep its `BUILT`, `NOT_EXERCISED`, `DEMO` and
`NOT_INCLUDED` markers. Do not soften a claim to pass a check; remove the claim
or produce the evidence.
