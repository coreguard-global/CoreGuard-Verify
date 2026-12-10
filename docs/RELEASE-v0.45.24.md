# v0.45.24 — Pi BNPL collar: volatility-shared Buy Now, Pay Later in Pi only

A new installment engine for merchants, apps and companies inside or
outside the Pi ecosystem — usable by any partner willing to settle in Pi
(the platform rail), whatever they privately do afterwards.

## The mechanism (`server/pi-bnpl.mjs`)

Obligations are value-denominated against a recorded origination reference
price, repaid in equal value tranches, with the Pi amount per tranche
floating **inside a ±20% collar band** around that price:

- **Inside the band**: buyer Pi amount floats (`ceil(value/spot)`),
  merchant receives full tranche value, reserve untouched.
- **Crash below the floor**: buyer Pi is capped at the band edge — their
  worst-case Pi per tranche is known at signing (`maxPiAtFloor`); the
  merchant is topped up to the `(1−band)` value floor from the Volatility
  Reserve; anything beyond the reserve is reported as residual exposure.
- **Moon above the cap**: buyer benefit is capped at the band edge,
  merchant receives exactly tranche value, and the surplus spot value
  flows **into** the reserve — countercyclical funding: bull runs pay
  for crash protection.
- **Funding**: merchant discount (default 250 bps) splits 30% to the
  reserve, 70% platform net. **Circuit breaker**: origination pauses when
  reserve < 5% of open value (`evaluateOrigination`).

Worked example ($100 tranche, P0=$1): $1 → 100 Pi / $100 seller; $0.05 →
buyer capped 125 Pi, seller floored $80 via reserve; $10 → buyer
83.3333334 Pi, seller $100, reserve credited $733.33 surplus value.

## Surface

- `POST /api/bnpl/quote` — session-gated plan quote (schedule with
  per-tranche Pi bounds, fee split, origination status, optional
  `priceNowUsd` settlement preview). OpenAPI-documented; bidirectional
  coverage guard enforced.
- `docs/PI-BNPL.md` — mechanism, zone table, worked numbers, and the
  honest bound: no fee-funded reserve insures a systemic near-total
  collapse; the collar bounds, mutualizes, reports, and pauses instead
  of pretending.

## Verification

- `npm run verify` — **591/591** checks (+11 BNPL collar checks:
  schedule/fee split, same-price, crash, moon, inside-band, thin-reserve
  residual, circuit breaker, refusals, HTTP gates).
- `npm run verify:assurance` — **97/97**.
- `npm run verify:postgres` — **36/36**.
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

No 100% guarantee against a systemic asset collapse (stated in the doc and
in every settlement result as residual exposure); no disbursement by
CoreGuard (licensed lending partner pays the merchant at origination);
installments themselves always settle in Pi only; no `VERIFIED = SAFE`.
