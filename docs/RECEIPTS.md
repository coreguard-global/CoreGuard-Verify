# Receipts, verdicts and the decision table

This product issues **two different receipt families**. They answer different
questions and are never interchangeable. A receipt from one family never
satisfies a check meant for the other.

| | Evidence receipt | PIAR/1 authorization receipt |
| --- | --- | --- |
| schema | `cg-pi-receipt/1` (`server/receipts.mjs`) | `PIAR/1` (`piar1/packages/core/src/receipt.js`) |
| issued | during/after the payment flow | before approval, from the server-side intent |
| binds | steps, subject, verdict, network, mode | exact payment intent (network, amount, destination, memo) or exact XDR |
| verdicts | `ALLOW`, `BLOCK`, `UNKNOWN` | `PASS`, `BLOCK` |
| key | Ed25519 issuer key + internal HMAC | pinned Ed25519 issuer key |
| verifier needs | `GET /api/issuer-key` (or a pinned copy) | the pinned issuer key, no network |
| storage | append-only (`receipts.ndjson`, or the `receipts` table with `PI_STORE=sqlite`) | returned in the authorize reply; not stored separately |
| proves execution? | only `execution` receipts, and only from platform evidence | never (`executionProof: NOT_INCLUDED`) |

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
verification suite proves that.

## What a receipt never proves

- That a payment executed (except an `execution` evidence receipt built from
  platform-reported evidence).
- That an authorization was wise, or that the Pioneer understood it.
- That the amount in an XDR envelope matches the policy: PIAR/1 does not parse
  XDR, so XDR receipts report `policyEnforcement: NOT_OBSERVABLE`.
- That the system is safe. `VERIFIED != SAFE`, `PASS != SAFE`,
  `UNKNOWN != VERIFIED`.
