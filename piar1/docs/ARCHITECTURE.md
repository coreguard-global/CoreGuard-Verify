# Architecture

CoreGuard Verify is a small, dependency-free authorization layer with one
deliberate split: **offline proof** and **on-chain execution** are different
answers, produced by different code, and never conflated.

```
                    ┌──────────────────────────────────────────┐
                    │              merchant / DApp             │
                    │  creates intent + policy, asks to sign   │
                    └───────────────┬──────────────────────────┘
                                    │ issueReceipt()
                                    ▼
┌───────────────────────────────────────────────────────────────────────┐
│ packages/core — deterministic, browser-safe                           │
│  canonical.js  sha256.js  uint.js  networks.js  intent.js             │
│  policy.js     binding.js  receipt.js  ed25519.js                     │
│                                                                       │
│  issuer.js + keys.js — node-only signing and StrKey helpers           │
└───────────────┬───────────────────────────────────────────────────────┘
                │ PIAR/1 receipt (+ context)
                ▼
      ┌───────────────────┐          ┌───────────────────────────────┐
      │ apps/verify       │          │ packages/verify               │
      │ offline browser   │◄────────►│ #v1 bundle encode/decode      │
      │ verifier          │          │ verifyBundle()                │
      └───────────────────┘          └───────────────────────────────┘
                │
                │ optional, separate question
                ▼
┌───────────────────────────────────────────────────────────────────────┐
│ packages/pi — Pi adapters, read-only                                  │
│  horizon.js        GET transactions / payments / accounts / ledgers   │
│  xdr.js            structural envelope sanity check                   │
│  platform.js       server-only Pi Platform approve/complete/cancel    │
│  verify-onchain.js offline receipt + Horizon evidence -> PASS/BLOCK/  │
│                    HOLD                                               │
└───────────────────────────────────────────────────────────────────────┘
```

## Trust boundaries

| Boundary | What crosses it | Rule |
| --- | --- | --- |
| Issuer → verifier | receipt, bundle | issuer key must be pinned out of band |
| Bundle → verifier | receipt, context, suggested key | suggested key is never auto-trusted |
| Verifier → Horizon | tx hash, network | read-only, no submit, HOLD on uncertainty |
| Merchant server → Pi Platform | API key, payment id, txid | server-only module, key never in browser |
| Browser → network | nothing, for offline verify | the verifier page makes no network calls |

## Issuance flow

1. The merchant builds a normalized payment intent:
   `{ v, network, paymentId, amount, asset, destination, memo }`.
2. It declares a closed payment policy:
   `{ v, purpose, asset, amountMax, destination, maxTtlSeconds }`.
3. `issueReceipt` checks:
   - the policy is valid and the intent satisfies it (asset, amount cap,
     destination);
   - issuance TTL is positive, within `maxTtlSeconds` and within 86,400 s;
   - exactly one of intent or XDR was supplied;
   - the issuer object signs with the public key it declares.
4. It computes the canonical core, SHA-256 digest and Ed25519 signature, then
   returns the receipt plus its binding and policy enforcement mode.
5. A violation at issuance is never signed: the call returns `ok: false`.

The issuer seed never appears on the returned issuer object. `issuer.js` is an
in-memory implementation for the CLI, tests and demo; real deployments should
swap `sign(bytes)` for a KMS/HSM call and keep only the public key in config.

## Verification flow (offline)

`verifyReceipt` is strict and fail-closed. Order matters:

1. receipt is a plain object with an exact field set, version and scope;
2. network, policy, binding, window and key shapes are normalized;
3. SHA-256 over the canonical core equals `receipt.digest`;
4. Ed25519 verification over the same bytes with `receipt.issuer`;
5. at least one issuer key is pinned and it matches `receipt.issuer`;
6. context is `{ network, intent }` or `{ network, xdr }`, exactly one;
7. context network equals the receipt network;
8. the expected binding equals the receipt binding;
9. if an external expected policy was supplied, it equals the signed policy;
10. TTL is within the policy cap and any verifier cap;
11. the clock is inside `[issuedAt - skew, expiresAt + skew]`;
12. for PAYMENT binding, the intent still satisfies the signed policy.

Any failure returns `BLOCK` with the first reason code and the full check list.
An exception returns `BLOCK / VERIFIER_ERROR`. A success returns `PASS` and
still reports `executionProof: "NOT_INCLUDED"`.

## Execution flow (on-chain)

`verifyExecution` first runs the offline verification. Only a PASS proceeds.
It then:

1. validates the transaction hash shape;
2. checks the Horizon client network matches the receipt network;
3. reads the transaction; absence or transport failure is HOLD;
4. checks the ledger transaction hash and `successful === true`;
5. checks execution time is inside the authorization window plus a bounded
   grace period;
6. for XDR binding, fingerprints `envelope_xdr` from the ledger and compares it
   byte-exactly;
7. for PAYMENT binding, reads payment operations and requires a native payment
   with the exact destination and amount (and the memo when one was signed).

Outcomes:

- `PASS` — receipt valid and ledger evidence matches.
- `BLOCK` — receipt invalid, wrong network, failed transaction, wrong XDR,
  wrong payment, memo mismatch or execution outside the window.
- `HOLD` — Horizon unavailable, transaction not found yet, envelope not
  observed, payment not observable, or execution time unknown. HOLD is never
  a pass.

## Why XDR binding is binding-only

PIAR/1 hashes the exact UTF-8 envelope string. That proves the receipt refers
to byte-identical bytes; it does not prove what those bytes pay, because the
zero-dependency verifier does not parse XDR. Rather than pretend, XDR receipts
report `policyEnforcement: "NOT_OBSERVABLE"`. A future version may add an
optional XDR decoder, but it would be a separate, explicitly selected profile.

## Why the Pi adapter is read-only

A verifier that can submit is a verifier that can accidentally become a signer.
`packages/pi/src/horizon.js` has no submit function. The only write surface is
`platform.js`, which talks to the Pi Platform API with an app server key and
refuses to load in a browser-like runtime. The merchant demo does not call it;
the approve/complete/cancel flow is documented and tested against a fake fetch,
not against the live service.

## Canonical profile separation

PIAR/1 uses its own domain strings and canonical encoder:

- `PIAR/1:RECEIPT` for the stable receipt id
- `PIAR/1:PAYMENT-INTENT` for the intent hash
- `PIAR/1:POLICY` for the policy hash
- `PIAR/1:BINDING` for the binding hash

Do not reuse a PEP/1, PSAR/1 or other profile's canonical bytes with these
signatures. The vendored PiProof file is used only for Ed25519 verification;
none of its canonical, registry, nonce or passport machinery is imported.

## Failure philosophy

- Unknown fields: reject.
- Missing fields: reject.
- JS Numbers for money: reject.
- Unpinned issuer: reject.
- Missing clock: reject (the verifier injects time).
- Network missing or ambiguous: reject.
- Horizon uncertain: HOLD, never PASS.
- Marketing claim without evidence: CI failure.

This is intentionally boring. A payment authorization system should fail in
ways that are easy to explain.
