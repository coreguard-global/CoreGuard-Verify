# PIAR/1 conformance kit

Three things, one purpose: a `PIAR/1` receipt must mean the same thing to
everyone who reads it, forever.

```
v1/FREEZE.md          the frozen specification (field sets, canonical bytes, rules, order)
v1/frozen.json        fingerprint of the spec + every source file that defines v1
v1/vectors.json       20 committed vectors: 5 PASS, 15 BLOCK, one per failure mode
verify_piar1.py       an independent verifier: Python standard library only
gen-vectors.mjs       regenerates vectors.json deterministically (fixed keys, injected clock)
freeze-v1.mjs         --check fails if v1 drifted, --write re-freezes a new version
run-conformance.mjs   runs both verifiers and compares them byte for byte
```

## Commands

```bash
npm run freeze:piar1        # v1 has not drifted (CI gate)
npm run conformance:piar1   # JS and Python agree on all 20 vectors
npm run vectors:piar1       # regenerate vectors.json (only when adding a vector)
cd piar1 && npm run check   # unit tests + demo + claims + freeze + conformance
```

## What "byte-for-byte" means here

Both verifiers produce a result object (`decision`, `code`, `reasons`, `checks`,
`receiptId`, `bindingKind`, `policyEnforcement`, `policyEvaluation`, `note`).
`run-conformance.mjs` serializes each result with sorted keys and no whitespace —
the same canonical JSON the receipts are signed over — and requires the two
strings to be identical. A difference in one character of one message is a
failure, because a verifier that "mostly agrees" is a second specification.

The Python implementation shares nothing with the JavaScript: canonical encoding,
SHA-256, Ed25519 verification (RFC 8032) and every validation rule are written
from `v1/FREEZE.md` using only the standard library. It has no dependencies to
install, so it runs anywhere `python3` exists.

## What the vectors cover

| # | vector | proves |
|---|---|---|
| 1 | `pass-payment-testnet` | the happy path a wallet produces |
| 2 | `pass-with-expected-policy` | a verifier can pin the policy too |
| 3 | `pass-xdr-binding` | XDR receipts verify byte-exactly and report `NOT_OBSERVABLE` |
| 4 | `pass-at-expiry-with-skew` | the 30s clock skew is inclusive |
| 5 | `pass-with-rotation-history` | a rotated-out key stays trusted while pinned |
| 6 | `block-bad-digest-tampered-policy` | changing one amount breaks the digest |
| 7 | `block-bad-signature` | corrupted signature bytes are refused |
| 8 | `block-issuer-mismatch` | a signer outside the pinned set is refused |
| 9 | `block-issuer-not-pinned` | no pinned key means no trust |
| 10 | `block-network-mismatch` | testnet vs mainnet context |
| 11 | `block-binding-mismatch-amount` | a different amount cannot reuse a receipt |
| 12 | `block-policy-mismatch` | the receipt is genuine but not the required policy |
| 13 | `block-policy-violation-crafted-issuer` | even a valid signature fails when the intent breaks the signed policy |
| 14 | `block-not-yet-valid` | checked before the window opens |
| 15 | `block-receipt-expired` | checked after the window closes |
| 16 | `block-ttl-too-long-by-argument` | a verifier can cap TTL tighter |
| 17 | `block-malformed-unknown-field` | an extra field is a defect |
| 18 | `block-malformed-missing-field` | a missing field is a defect |
| 19 | `block-malformed-version` | `PIAR/2` is never read as v1 |
| 20 | `block-malformed-missing-context` | no context, no verification |

Every PASS carries `executionProof: "NOT_INCLUDED"`: none of these vectors claim
that a payment executed. Execution evidence is Horizon's job, not PIAR/1's.
