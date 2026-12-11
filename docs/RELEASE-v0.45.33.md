# v0.45.33 — multi-source median reference price; auto-funded reserve; transparent revenue split

## Median-of-venues reference price (free, no single point of trust)

`server/pi-price.mjs` now resolves the Pi/USD reference price as a
**median of three independent public tickers** — OKX, MEXC and Gate.io
PI/USDT spot endpoints (all keyless) — fetched in parallel, strictly
validated per source, with sources deviating >5% from the median
discarded and the median recomputed over survivors:

- A manipulated or broken feed cannot move the reference price alone;
  one venue down still leaves a two-source median.
- Cache: 30 seconds fresh (`cached`), then a labelled stale fallback on
  upstream failure, then explicit `502 PRICE_UNAVAILABLE` fail-closed —
  a price is never invented.
- Quote-time authority order: `PI_BNPL_REFERENCE_PRICE_USD` env (trusted
  feed) → live median when the caller supplies no price (labelled
  `MULTI_SOURCE_LIVE` / `MULTI_SOURCE_STALE` with `sourcesUsed`) →
  client-declared (labelled, sandbox/demo).

## Reserve funding lifecycle (automatic)

- Creating a facility with `bnplValueUsd` automatically credits the
  Volatility Reserve with its contribution (default 30% of the 250 bps
  fee = 0.75% of financed value), recorded server-side.
- Open exposure for the circuit breaker is now **computed live** from
  pending BNPL facilities' remaining value — no stored counter to drift.

## Revenue transparency

Quote responses already itemized the money; the docs now state the full
model in one place (`docs/PI-BNPL.md`): buyer owes value tranches (no
compounding interest markup in the engine), merchant discount splits
30% reserve / 70% platform net, partner settlement fees tier by settled
Pi volume, consumer cashback is funded from the same fee pools. Every
party's cost is visible before signing.

## Verification

- `npm run verify` — **616/616** checks (+2: median outlier rejection;
  origination auto-credits reserve, reflected in the next quote).
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

The median is only as honest as its venues' majority; a deployment that
needs a harder guarantee sets the env feed or an oracle-signed price.
Reserve still cannot insure a systemic near-total collapse — residual
exposure is reported and origination pauses, as documented.
