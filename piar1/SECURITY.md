# Security policy

## Reporting

Please report vulnerabilities privately through GitHub Security Advisories on
this repository. Do not open a public issue for a signature bypass, a
canonicalization ambiguity, a receipt-forgery path or a key-handling defect.

Include the affected file, the exact input, the observed result and the result
you expected. A minimal reproduction is worth more than a severity label.

## Scope

In scope:

- PIAR/1 canonicalization, digest and signature verification
- receipt binding (PAYMENT and XDR) and policy enforcement
- issuer pinning and bundle trust rules
- the browser verifier and its zero-network property
- the Pi Horizon read-back adapter and its PASS/BLOCK/HOLD decisions
- the server-only Pi Platform client
- the demo merchant API (as demo code)

Out of scope:

- Pi Network itself, Horizon availability, Pi Browser wallet behaviour
- key custody: this repository does not hold Pioneer funds or merchant secrets
- the demo merchant UI's lack of authentication or tenancy
- social engineering and phishing that does not break a cryptographic check

## Security model in one page

1. **Pinned trust.** A receipt is accepted only if its issuer key is in the
   verifier's pinned set. A bundle can carry a key but cannot make it trusted.
2. **Closed schemas.** Receipt, intent, policy and binding have exact field
   sets. Unknown fields BLOCK.
3. **Canonical bytes.** The digest is SHA-256 over sorted-key canonical JSON of
   the receipt core, domain-separated. The signature is Ed25519 over those
   exact UTF-8 bytes.
4. **Exact binding.** PAYMENT binding hashes the normalized intent, including
   amount and destination. XDR binding hashes the exact envelope string.
5. **Policy re-evaluation.** A PAYMENT receipt's policy is re-evaluated against
   the intent at verification time. XDR receipts report policy as
   `NOT_OBSERVABLE`; they are binding-only.
6. **Window.** `issuedAt`, `expiresAt`, a policy TTL cap and a small clock-skew
   allowance are all enforced. The TTL can never exceed 86,400 seconds.
7. **Execution is separate.** Offline results say `executionProof:
   "NOT_INCLUDED"`. On-chain results require a real transaction hash and
   ledger evidence; when evidence is missing the answer is HOLD, not PASS.
8. **No submit path.** The repository has no transaction submission, no wallet
   signing and no custody. The Pi Platform API key is server-side only.

## Key handling

`packages/core/src/issuer.js` is a runnable in-memory issuer for the CLI, tests
and demo. It is not a production key store. In real use the issuer private key
belongs in a KMS/HSM and the service exposes only `sign(bytes)` and its public
key. Never commit a seed, a Pi Platform API key or an `S...` secret key.

The demo server creates `.data/issuer.json` with mode `0600`. `.data/` is
git-ignored. Treat any key that has ever been in a log, a shell history or a
bundle as compromised.

## Claims

This repository deliberately avoids unsupported claims. `npm run claims`
rejects language such as a completed audit, guaranteed safety, production
readiness or a live mainnet deployment. `docs/STATUS.md` must keep its
`BUILT`, `NOT_EXERCISED`, `DEMO` and `NOT_INCLUDED` markers.

## Dependencies

The runtime has zero npm dependencies. The only vendored cryptographic code is
`vendor/piproof/web-ed25519.js` (verify-only pure-JS Ed25519, PiOS License).
Node's built-in Ed25519 is used for signing and as an independent check.
