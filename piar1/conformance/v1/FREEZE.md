# PIAR/1 v1 — frozen specification

Status: **frozen**. This document plus the source files listed in `frozen.json`
define what a `PIAR/1` receipt means. Any change to either side fails
`npm run freeze:piar1`. New behaviour needs a new version string, not an edit.

## 1. Receipt

Exactly ten fields, no more and no less:

| field | type | meaning |
|---|---|---|
| `v` | `"PIAR/1"` | version |
| `scope` | `"PI_PAYMENT_AUTHORIZATION"` | what the signature authorizes |
| `network` | `"pinet:testnet"` \| `"pinet:mainnet"` | CAIP-2 network the authorization is for |
| `binding` | `{kind, paymentId, intentHash}` or `{kind, xdrFingerprint}` | what exactly was authorized |
| `policy` | policy object (§3) | the guard rails the issuer declared |
| `issuedAt` | integer seconds | when the issuer signed |
| `expiresAt` | integer seconds | `issuedAt + ttl`, `ttl <= 86 400` |
| `issuer` | 32-byte lowercase hex | the Ed25519 public key that signed |
| `digest` | 64 hex chars | `sha256(canonical(core))` over §1 fields 1–8 |
| `signature` | 128 hex chars | Ed25519 signature over `utf8(canonical(core))` |

`core` is the receipt without `digest` and `signature`.

## 2. Canonical JSON

One byte encoding per logical value, used for both the digest and the signature:

- `null`, `true`, `false` as literals;
- strings as JSON escapes, UTF-8, no normalization;
- integers only (`Number.isSafeInteger`); money and large values are decimal strings;
  floats, `-0`, `NaN`, `Infinity` and >2^53 fail closed;
- arrays in order;
- plain objects only, keys sorted by UTF-16 code unit order, each key JSON-escaped;
- `undefined`, functions, Dates, Maps and class instances fail closed.

## 3. Policy (exactly six fields)

`v: "PIAR/1"`, `purpose: "PAYMENT"`, `asset: "PI"`, `amountMax` (positive decimal
string, ≤ 7 fractional digits), `destination` (`"*"` or a Pi address `G…` 56 chars),
`maxTtlSeconds` (canonical positive decimal string ≤ `"86400"`).

Rules evaluated by any verifier: `ASSET`, `AMOUNT_MAX` (compare as stroops, never
as floats), `DESTINATION`. A failed rule is `POLICY_VIOLATION`.

## 4. Intent (exactly seven fields)

`v: "PIAR/1"`, `network` (CAIP-2), `paymentId` (`[A-Za-z0-9._:-]{1,128}`),
`amount` (decimal string, no leading zeros, ≤ 7 fractional digits, > 0),
`asset: "PI"`, `destination` (Pi address), `memo` (≤ 28 UTF-8 bytes, no control
characters). `paymentId` comes from the wallet/platform; `memo` may be empty.

Binding `PAYMENT` = `{kind:"PAYMENT", paymentId, intentHash}` where
`intentHash = H("PIAR/1:PAYMENT-INTENT" ‖ 0x00 ‖ canonical(intent))`.
Binding `XDR` = `{kind:"XDR", xdrFingerprint}` where the fingerprint is
`sha256(exact envelope string)`; it proves byte equality only, never an amount.
`policyEnforcement` is `OBSERVABLE` for `PAYMENT` and `NOT_OBSERVABLE` for `XDR`.

## 5. Verification, in this order

`BLOCK` on the first failing step, with the reason code below:

1. `MALFORMED_RECEIPT` — not a plain object, wrong field set, bad version/scope,
   unknown network, invalid policy/binding/timestamps/issuer/digest/signature;
2. `RECEIPT_SHAPE` (pass record);
3. `BAD_DIGEST` — `sha256(canonical(core)) != digest`;
4. `BAD_SIGNATURE` — Ed25519 over `utf8(canonical(core))` with `issuer`;
5. `ISSUER_KEY_NOT_PINNED` — the verifier pinned no key;
6. `ISSUER_MISMATCH` — `issuer` is not among the pinned keys;
7. `MALFORMED_INPUT` — no/!valid context;
8. `NETWORK_MISMATCH` — context network differs from `receipt.network`;
9. `BINDING_MISMATCH` — context intent/xdr does not reproduce `receipt.binding`;
10. `POLICY_MISMATCH` — only when the verifier supplies `expectedPolicy`;
11. `TTL_TOO_LONG` — `expiresAt - issuedAt` above `min(policy.maxTtlSeconds, arg)`;
12. `NOT_YET_VALID` — `now < issuedAt - clockSkew`;
13. `RECEIPT_EXPIRED` — `now > expiresAt + clockSkew`;
14. `POLICY_VIOLATION` — the context intent violates the signed policy;
15. `VERIFIER_ERROR` — any exception; never a pass.

Default `clockSkewSeconds` is 30. `checkedAtSeconds` echoes the injected clock.
Every result carries `executionProof: "NOT_INCLUDED"`: a PASS proves
authorization for that exact intent, **never** that money moved.

## 6. Interoperability requirement

An independent implementation must reproduce, for the same receipt/context/keys/
clock, the same `decision`, `code`, `reasons`, `checks`, `receiptId`,
`bindingKind`, `policyEnforcement` and `policyEvaluation`. `npm run
conformance:piar1` checks that against the Python verifier on 20 vectors.
