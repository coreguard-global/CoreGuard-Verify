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
   ownership, price book, rate limits, evidence receipts (`cg-pi-receipt/1`),
   sandbox/live transport. Report auth bypass, ownership takeover, refusal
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

The demo issuer keys are files under a git-ignored data directory (mode
`0600`). They are not a production key store. Real deployments need a KMS/HSM,
rotation and revocation. Treat any key that has appeared in a log, shell
history, bundle or screenshot as compromised.

## Claims

`piar1/scripts/check-claims.mjs` rejects unsupported claims in the module's
docs. `piar1/docs/STATUS.md` must keep its `BUILT`, `NOT_EXERCISED`, `DEMO` and
`NOT_INCLUDED` markers. Do not soften a claim to pass a check; remove the claim
or produce the evidence.
