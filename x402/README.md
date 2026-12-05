# x402/2 Pi scheme + facilitator

[x402](https://x402.org/) activates HTTP `402 Payment Required`: a server states its price, a client attaches a signed payment payload, and a facilitator verifies and settles it. The protocol defines the exchange; the **scheme** defines how value moves. This package is the Pi scheme (`PI` on `pinet:testnet` / `pinet:mainnet`), with the payment payload being a **PIAR/1 authorization** instead of an opaque token transfer.

```
GET /resource ──► 402 + PAYMENT-REQUIRED (scheme, network, amount, asset, payTo, maxTimeoutSeconds)
GET /resource + PAYMENT-SIGNATURE (PIAR/1 receipt + intent)
                 └─► facilitator.verify  → isValid / invalidReason
                 └─► facilitator.settle  → PAYMENT-RESPONSE (success, transaction, network)
```

## Why PIAR/1 underneath

A plain x402 payload says "I can move this token". A PIAR/1 payload says "this exact intent (payment id, amount, destination, memo) was authorized by a pinned key, inside a declared policy and window" — and it verifies offline. That is what lets a robot, an agent or a merchant reason about a payment before it moves, and what makes the receipt auditable afterwards.

## Schemes

| scheme | rule | use |
| --- | --- | --- |
| `exact` | payload amount == price | a fixed-price action |
| `upto` | payload amount <= price | metered work whose final cost is known after execution |

Amounts are atomic **stroops** (1 PI = 10^7), always canonical decimal strings.

## API

```js
import { createPaymentRequirements, createChallenge, createPiPaymentPayload } from './packages/core/src/pi-scheme.js';
import { createFacilitator, sandboxSettler } from './packages/core/src/facilitator.js';

const requirements = createPaymentRequirements({ scheme: 'exact', network: 'testnet', amount: '15000000', payTo, maxTimeoutSeconds: 300 });
const challenge = createChallenge({ resource: { url }, accepts: [requirements] });

const facilitator = createFacilitator({ issuerPublicKeys: [guardKey], settler: piPlatformSettler });
const verified = facilitator.verify({ paymentPayload, paymentRequirements: requirements });
const settled  = await facilitator.settle({ paymentPayload, paymentRequirements: requirements });
```

`settler.settle({ requirements, receipt, intent })` is injected: in production it runs the Pi Platform approve/complete flow; `sandboxSettler()` is for tests and labels its transaction `sandbox:`.

## Refusals (fail closed)

`invalid_envelope`, `invalid_payment_requirements`, `unsupported_scheme`, `unsupported_network`, `unsupported_asset`, `invalid_network`, `invalid_exact_pi_payload_amount_mismatch`, `invalid_upto_pi_payload_amount_mismatch`, `invalid_exact_pi_payload_recipient_mismatch`, `invalid_exact_pi_payload_authorization_expired`, `invalid_pi_receipt`, `duplicate_settlement`, `settlement_failed`.

A settled receipt id is reserved before settlement and released on failure, so a retry works and a replay does not.

## Honest limits

- `payer` is `null` at verify time: a Pi payer is a Pioneer account, known only to the Pi Platform at settlement.
- The sandbox settler moves no funds and is not a settlement proof.
- `executionProof: NOT_INCLUDED` — a settlement response is not on-chain evidence.

```bash
npm --prefix x402 test    # 17 tests
npm --prefix x402 run demo
```
