# v0.45.27 — server-authoritative reference price; grouped installments in the app

Closes the last gaps from the BNPL audit:

## Reference-price authority

The collar is only as honest as its reference price. When the deployment
sets `PI_BNPL_REFERENCE_PRICE_USD` (its own trusted feed), that value
overrides any client-supplied price at quote time
(`resolveReferencePrice` in `server/pi-bnpl.mjs`) — neither buyer nor
merchant can move the bands by naming their own price. Without the env
(sandbox/demo), the caller's declared price is used and recorded verbatim
in the issued plan, as before.

## My installments, grouped, inside the app

Sanad now renders the caller's schedule grouped by source plan — each
facility and sanad on its own (count, outstanding balance, next due date,
then every installment with amount/due/status) — fetched from
`GET /api/bnpl/mine` after Pi sign-in. A Pioneer paying many places sees
each place separately, with exact per-installment amounts.

## Credit-line rationale at confirmation

The BNPL confirmation card now also shows the caller's credit line from
the quote response (limit in Pi + tier): why this Pioneer has this limit
is in the response and on the card, derived from settled-evidence
history — never from declared income.

## Verification

- `npm run verify` — **603/603** checks (+2: reference-price authority,
  grouped-schedule/credit-line UI guard).
- `npm run check:p5` — **94/94** (coverage 229/229; index 385.5KB of the
  raised 392KB budget).
- `npm run smoke` — **134/134**.

## What this release does not claim

Still external by necessity: a live trusted price feed (env hook ready),
licensed-partner disbursement, signed partner brands on the wall (founding
slots until they sign), and a systemic-collapse guarantee no fee-funded
reserve can honestly make (residual exposure is reported, origination
pauses — see `docs/PI-BNPL.md`).
