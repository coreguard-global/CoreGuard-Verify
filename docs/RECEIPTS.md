# Receipts, verdicts and the decision table

This product issues **two different receipt families**. They answer different
questions and are never interchangeable. A receipt from one family never
satisfies a check meant for the other.

| | Evidence receipt | PIAR/1 authorization receipt |
| --- | --- | --- |
| schema | `cg-pi-receipt/2` (`server/receipts.mjs`); `cg-pi-receipt/1` still verifies read-only | `PIAR/1` (`piar1/packages/core/src/receipt.js`) |
| issued | during/after the payment flow | before approval, from the server-side intent |
| binds | steps + subject + verdict + network + mode + issuedAt + reason + checks digest + Merkle root | exact payment intent (network, amount, destination, memo) or exact XDR |
| verdicts | `ALLOW`, `BLOCK`, `UNKNOWN` | `PASS`, `BLOCK` |
| key | Ed25519 issuer key + per-issuer HMAC (derived from that key) | pinned Ed25519 issuer key |
| verifier needs | `GET /api/issuer-key` (or a pinned copy) | the pinned issuer key, no network |
| storage | append-only (`receipts.ndjson`, or the `receipts` table with `PI_STORE=sqlite`/`postgres` and database-level triggers) | returned in the authorize reply; not stored separately |
| proves execution? | only `execution` receipts, and only from platform evidence | never (`executionProof: NOT_INCLUDED`) |

## Schema v2: what changed and why

Schema v1 was deterministic but not *injective*: its canonical encoder dropped
`undefined` properties, turned functions and non-JSON objects into `null`, and
could not distinguish `-0` from `0`. Two different payloads could share a
digest. Schema v2 replaces that encoder with a total one (`server/canonical.mjs`)
that **throws** on unsupported values instead of silently changing them, tags
booleans (`b:1`/`b:0`), numbers (`n:…`) and strings so types cannot collide, and
keeps `-0` distinct. `1` and `1.0` are the same JavaScript number and therefore
encode identically in value mode, which is correct — the original critique got
that detail wrong, but the other aliasing paths were real and are closed. For
producers signing *raw JSON text*, `canonicalJsonText` offers lexical mode:
number lexemes are preserved (`1`, `1.0`, `1.00`, `1e0` all differ) while key
order, whitespace and string escapes are normalized by value; malformed JSON
and duplicate keys are refused. Stored receipts use value mode — their numbers
were serialized by `JSON.stringify` at issue time, leaving no original spelling
to recover.

Schema v2 also:

- commits the **whole header** (subject, network, mode, verdict, `issuedAt`,
  `reason`, a digest of `checks`, and the Merkle root) into the hash chain, so a
  timestamp, a reason, or a check detail can no longer be edited while keeping a
  valid seal;
- carries a **Merkle root over the steps** plus one inclusion proof per step.
  Proving that one step belongs to the sealed receipt is O(log n) and needs no
  other step; verifying the entire receipt still re-hashes every step, because
  the Ed25519 seal covers the linear chain head. The O(log n) claim is about
  inclusion proofs, not about skipping a full audit;
- derives the internal HMAC key **per issuer key generation**:
  `HMAC-SHA256(root, "cg-pi-receipt/2:issuer-hmac:" + issuerPublicKeyHex)`.
  Rotating the Ed25519 key rotates the HMAC key with it; `seal.kid` names the
  generation that sealed the receipt. The root secret is never published;
- keeps the `cg-pi-receipt/1` verifier path, so historical receipts still verify
  with their original encoder. A receipt is never silently upgraded;
- carries a **`rootSeal`** (since v0.45.11): an Ed25519 signature directly over
  `{merkleRoot, checksDigest, verdict, subject}`, on top of the chain-head seal.
  That enables `auditReceiptSample` — verify the root seal, then inclusion
  proofs for sampled steps only (O(k log n) for k samples, deterministic
  `sampleIndices` sampling). It is explicitly probabilistic: an unsampled
  tampered step passes spot audit but fails full verification, and both
  behaviors are asserted by tests. Receipts without a root seal answer
  `INCOMPLETE` to spot audit and verify fully as before;
- streams flat evidence files through `auditEvidenceFile` (one receipt per line,
  O(1) memory in file size, tampered lines pinpointed by number).

### Verified claims, stated precisely

| claim | status |
| --- | --- |
| editing any step breaks verification | true; the chain and the Merkle proofs both change |
| editing the verdict/amount/payee/network breaks verification | true; all are in the sealed header |
| editing `reason`, `issuedAt` or a check detail breaks verification | true in v2 (was false in v1) |
| one step can be proven to belong to a receipt without reading all steps | true in v2, O(log n) per step |
| the whole receipt can be verified without reading all steps | **false for deterministic full audit** — the seal covers the chain head, so full verification is O(n) by necessity; **true probabilistically** via root-seal spot audit (sampled steps only, `sampledOnly: true`) |
| a database row cannot be rewritten by direct SQL | true for SQLite and Postgres (triggers abort UPDATE/DELETE) |

## Evidence receipt kinds

`GET /api/receipts?kind=...` filters by the `kind` field. Every record is
append-only and kept forever (see `docs/OPERATIONS.md`).

| kind | issued by | what it records |
| --- | --- | --- |
| `authorization` | `POST /api/payments/authorize` | the policy decision and whether the platform accepted the approval |
| `execution` | `POST /api/payments/complete` | what the platform reported after the payment was submitted |
| `attack` | `POST /api/attack/:id` | a deliberately adversarial scenario and its expected verdict |

## What each verdict means

Evidence receipts:

- **`ALLOW`** — every check in this receipt passed. For an `authorization`
  receipt that means the policy allowed it *and* the platform accepted the
  approval. It does not mean the payment settled.
- **`BLOCK`** — at least one check failed and the flow was refused. No funds can
  move on a refused authorization.
- **`UNKNOWN`** — the server could not establish success: the platform did not
  answer, the approval could not be confirmed, or required evidence was
  missing. `UNKNOWN` is never success and is never displayed as one.

PIAR/1 receipts:

- **`PASS`** — the receipt is well-formed, its digest and signature verify
  against a pinned key, the window is valid, the network matches, and the exact
  intent (and expected policy, when supplied) matches the signed binding.
- **`BLOCK`** — anything else, including malformed input and verifier
  exceptions. Fail closed, always.

## Mapping between the two tables

| product verdict | PIAR/1 verdict | meaning |
| --- | --- | --- |
| `ALLOW` | `PASS` | authorization succeeded for this exact intent |
| `BLOCK` | `BLOCK` | refused; nothing is authorized |
| `UNKNOWN` | *(no equivalent)* | deliberately no PIAR/1 representation: an unproven result must not be expressible as a pass |

The mapping is one-way on purpose. `PASS` proves authorization for the bound
intent; it does not prove the payment executed, and it does not upgrade an
`UNKNOWN` evidence receipt.

## Verifying a receipt

Evidence receipt, standalone (imports no CoreGuard code):

```bash
node scripts/verify-receipt.mjs --endpoint http://127.0.0.1:3000 < receipt.json
```

Evidence receipt, through the server:

```bash
curl -s -X POST http://127.0.0.1:3000/api/verify/receipt \
  -H 'Content-Type: application/json' \
  -d '{"receiptId":"rcpt_..."}'
```

PIAR/1 receipt (requires `PI_PIAR1=1`):

```bash
curl -s -X POST http://127.0.0.1:3000/api/piar1/verify \
  -H 'Content-Type: application/json' \
  -d '{"receipt":{...},"intent":{...},"expectedPolicy":{...}}'
```

A receipt is only meaningful together with the exact object it binds. A
verifier that is handed an edited intent must answer `BLOCK`, and the
verification suite proves that. The standalone verifier prints the chain,
Merkle and seal checks separately and exits non-zero on any disagreement; it
accepts both schema generations and says which one it checked.

## What a receipt never proves

- That a payment executed (except an `execution` evidence receipt built from
  platform-reported evidence).
- That an authorization was wise, or that the Pioneer understood it.
- That the amount in an XDR envelope matches the policy: PIAR/1 does not parse
  XDR, so XDR receipts report `policyEnforcement: NOT_OBSERVABLE`.
- That the system is safe. `VERIFIED != SAFE`, `PASS != SAFE`,
  `UNKNOWN != VERIFIED`.
