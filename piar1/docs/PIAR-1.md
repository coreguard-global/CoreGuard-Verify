# PIAR/1 — Pi Payment Authorization Receipt

Version: `PIAR/1`
Status: implementation draft, testnet-first.
Canonical profile: `PIAR/1` only. Do not mix bytes with PEP/1 or any other
profile.

## Which receipt is this?

PIAR/1 answers one question: **was this exact payment intent authorized by a
pinned key before anything moved?** It is not the evidence receipt that records
what the product did afterwards.

| you have | verify with | verdicts |
| --- | --- | --- |
| a PIAR/1 receipt and the exact intent (or XDR) it binds | `verifyReceipt()` here, or `POST /api/piar1/verify` in the product | `PASS` / `BLOCK` |
| a `cg-pi-receipt/1` evidence receipt | `scripts/verify-receipt.mjs` in the product | `ALLOW` / `BLOCK` / `UNKNOWN` |

`PASS` maps to the product's `ALLOW` (authorization succeeded for this exact
intent), `BLOCK` maps to `BLOCK`, and `UNKNOWN` has no PIAR/1 equivalent: an
unproven result must never be expressible as a pass. `PASS != SAFE` and
`PASS != executed`. The full decision table is in `docs/RECEIPTS.md` at the
repository root.

## 1. Scope

PIAR/1 is a signed authorization object for one Pi payment action. It binds:

- a network (`pinet:testnet` or `pinet:mainnet`);
- a payment intent hash, or an exact XDR envelope fingerprint;
- a closed payment policy;
- an issuer Ed25519 public key;
- an authorization window.

It is not a transaction, a wallet signature, a settlement proof or a receipt
that a payment executed. Execution evidence is a separate Horizon read.

## 2. Canonical JSON

All signed objects use one encoder:

- object keys sorted lexicographically by UTF-16 code unit;
- no whitespace;
- UTF-8 output;
- only `null`, `true`, `false`, strings, arrays and plain objects;
- numbers only when they are safe, non-negative integers (no floats, no
  `-0`, no `NaN`, no `Infinity`);
- no `undefined`, no `Date`, no `Map`, no `BigInt`;
- amounts and TTL caps are strings, never JS Numbers.

`canonicalJson(value)` in `packages/core/src/canonical.js` is normative.

Domain-separated hash:

```
H(domain, value) = SHA-256( UTF-8(domain) || 0x00 || UTF-8(canonicalJson(value)) )
```

The NUL byte makes the domain/data split unambiguous.

Domains used by PIAR/1:

| Domain | Purpose |
| --- | --- |
| `PIAR/1:RECEIPT` | stable receipt id over the full receipt |
| `PIAR/1:PAYMENT-INTENT` | intent hash used by PAYMENT binding |
| `PIAR/1:POLICY` | policy hash (available to verifiers) |
| `PIAR/1:BINDING` | binding hash (available to verifiers) |

## 3. Payment intent

Exact fields, no extras:

```json
{
  "v": "PIAR/1",
  "network": "pinet:testnet",
  "paymentId": "pay_123",
  "amount": "1.5",
  "asset": "PI",
  "destination": "G...56 chars...",
  "memo": "order-1"
}
```

Rules:

- `network` must resolve to a known Pi network.
- `paymentId` is 1–128 characters of `[A-Za-z0-9._:-]`.
- `amount` is a decimal string, no leading zeros, at most 7 fractional digits,
  normalized to minimal form (`1.5000000` → `1.5`), strictly greater than zero.
- `asset` is exactly `PI`.
- `destination` is a Pi/Stellar StrKey public address (`G` + 55 base32 chars).
- `memo` is at most 28 UTF-8 bytes and must not contain control characters.
- `memo` may be empty; it is always present.

`paymentIntentHash = H("PIAR/1:PAYMENT-INTENT", intent)`.

## 4. Payment policy

Exact fields, no extras:

```json
{
  "v": "PIAR/1",
  "purpose": "PAYMENT",
  "asset": "PI",
  "amountMax": "2",
  "destination": "G... or *",
  "maxTtlSeconds": "600"
}
```

Rules:

- `purpose` is exactly `PAYMENT`.
- `asset` is exactly `PI`.
- `amountMax` follows the amount rules and is greater than zero.
- `destination` is `*` (any) or a Pi public address.
- `maxTtlSeconds` is a canonical decimal string, greater than zero and at most
  `86400`.

Evaluation is deterministic and has exactly three rules: `ASSET`,
`AMOUNT_MAX`, `DESTINATION`. A payment intent must satisfy all three whenever
the receipt uses PAYMENT binding.

## 5. Receipt

Exact fields, no extras:

```json
{
  "v": "PIAR/1",
  "scope": "PI_PAYMENT_AUTHORIZATION",
  "network": "pinet:testnet",
  "binding": { "...": "..." },
  "policy": { "...": "..." },
  "issuedAt": 1800000000,
  "expiresAt": 1800000600,
  "issuer": "<64 lowercase hex>",
  "digest": "<64 lowercase hex>",
  "signature": "<128 lowercase hex>"
}
```

The **core** is the first eight fields, in this exact set:

```
v, scope, network, binding, policy, issuedAt, expiresAt, issuer
```

```
digest = SHA-256( canonicalJson(core) )
signature = Ed25519(issuer private key, UTF-8(canonicalJson(core)))
receiptId = H("PIAR/1:RECEIPT", full receipt)
```

`issuedAt` and `expiresAt` are Unix seconds, non-negative safe integers, with
`expiresAt > issuedAt`. The effective TTL is `expiresAt - issuedAt`, which must
be at most both `policy.maxTtlSeconds` and 86,400 seconds, and at most any
external verifier cap.

## 6. Binding

### 6.1 PAYMENT

```json
{
  "kind": "PAYMENT",
  "paymentId": "pay_123",
  "intentHash": "<64 lowercase hex>"
}
```

The binding commits to the normalized intent, including amount, asset,
destination and memo. Policy is observable: the verifier re-evaluates it.

### 6.2 XDR

```json
{
  "kind": "XDR",
  "xdrFingerprint": "<64 lowercase hex>"
}
```

```
xdrFingerprint = SHA-256( UTF-8(exact envelope string) )
```

The envelope must be a non-empty string of at most 100,000 characters. The
fingerprint is over the exact string, not a parsed or normalized form. One
changed character invalidates the receipt.

XDR receipts are **binding-only**: PIAR/1 does not parse XDR, so the policy is
declared and signed but `policyEnforcement` is `NOT_OBSERVABLE`. `xdr.js`
performs only a structural sanity check (standard base64, plausible size,
envelope union discriminant 2 or 5) before issuance in the demo server; the
receipt itself still commits to the exact string.

## 7. Verification algorithm

Inputs: receipt, context, pinned issuer key(s), current time.

1. receipt is a plain object; field set is exactly the ten receipt fields.
2. `v == "PIAR/1"` and `scope == "PI_PAYMENT_AUTHORIZATION"`.
3. network resolves; policy normalizes; binding normalizes.
4. time fields are safe integers, `expiresAt > issuedAt`.
5. issuer/digest/signature have the right hex shape.
6. recomputed digest equals `receipt.digest` → else `BAD_DIGEST`.
7. Ed25519 verify over canonical core → else `BAD_SIGNATURE`.
8. pinned key set is non-empty → else `ISSUER_KEY_NOT_PINNED`.
9. receipt issuer is in the pinned set → else `ISSUER_MISMATCH`.
10. context is exactly one of `{network,intent}` or `{network,xdr}`.
11. context network equals receipt network → else `NETWORK_MISMATCH`.
12. expected binding equals receipt binding → else `BINDING_MISMATCH`.
13. if an external policy is pinned, it equals the signed policy → else
    `POLICY_MISMATCH`.
14. TTL is within caps → else `TTL_TOO_LONG`.
15. `now >= issuedAt - skew` → else `NOT_YET_VALID`.
16. `now <= expiresAt + skew` → else `RECEIPT_EXPIRED`.
17. PAYMENT only: intent satisfies policy → else `POLICY_VIOLATION`.

Default clock skew is 30 seconds. There is no default clock: the caller
injects `nowSeconds`.

## 8. Result object

```json
{
  "decision": "PASS | BLOCK",
  "code": null,
  "reasons": [],
  "executionProof": "NOT_INCLUDED",
  "receiptId": "<hex|null>",
  "checkedAtSeconds": 1800000010,
  "bindingKind": "PAYMENT | XDR | null",
  "policyEnforcement": "OBSERVABLE | NOT_OBSERVABLE | null",
  "checks": [{ "id": "BAD_DIGEST", "ok": true, "detail": "..." }],
  "reason": "..."
}
```

Offline verification always reports `executionProof: "NOT_INCLUDED"`.

Reject codes:

```
MALFORMED_RECEIPT   MALFORMED_INPUT     BAD_DIGEST
BAD_SIGNATURE       ISSUER_MISMATCH     ISSUER_KEY_NOT_PINNED
NETWORK_MISMATCH    BINDING_MISMATCH    POLICY_MISMATCH
POLICY_VIOLATION    NOT_YET_VALID       RECEIPT_EXPIRED
TTL_TOO_LONG        VERIFIER_ERROR
```

## 9. Execution result

`verifyExecution` adds ledger evidence and returns one of:

- `PASS` with `executionProof: "HORIZON_TX"`;
- `BLOCK` (invalid receipt, wrong transaction, failed execution, wrong XDR,
  wrong payment, memo mismatch, outside window);
- `HOLD` when the ledger cannot confirm yet (`EXECUTION_NOT_FOUND`,
  `HORIZON_UNAVAILABLE`, `ENVELOPE_NOT_OBSERVED`, `PAYMENT_NOT_OBSERVED`,
  `EXECUTION_TIME_UNKNOWN`).

HOLD is never a pass.

## 10. Bundle (`#v1.`)

A share bundle is a JSON object:

```json
{
  "v": "PIAR/1-BUNDLE",
  "receipt": { "...": "..." },
  "context": { "network": "pinet:testnet", "intent": { "...": "..." } },
  "issuerPublicKey": "<optional 64 hex>"
}
```

Encoded as UTF-8 JSON → base64url without padding → prefixed `v1.` and placed
in a URL fragment. Maximum encoded bundle size is 65,536 bytes.

`issuerPublicKey` is a convenience hint only. Verification uses the verifier's
pinned keys. If no key is pinned, the result is `ISSUER_KEY_NOT_PINNED` even
when the bundle carries a key.

## 11. Compatibility and versioning

- A verifier MUST reject an unknown receipt `v`, an unknown bundle `v`, an
  unknown binding kind and unknown fields.
- A new signed field requires a new version; it cannot be added silently.
- PIAR/1 does not negotiate algorithms. The issuer algorithm is Ed25519.
- PIAR/1 canonical bytes are never interchangeable with another profile.
