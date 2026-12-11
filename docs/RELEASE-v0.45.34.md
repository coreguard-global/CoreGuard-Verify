# v0.45.34 — Kraken joins the median: fourth reference-price venue (official PI/USD)

## What changed

`server/pi-price.mjs` now resolves the Pi/USD reference price as a
**median of four independent public tickers** — OKX, MEXC and Gate.io
PI/USDT spot, plus **Kraken's official PI/USD pair**
(`https://api.kraken.com/0/public/Ticker?pair=PIUSD`, last-trade
`result.PIUSD.c[0]`). Verified live before wiring: Kraken lists
`PIUSD` (`wsname: "PI/USD"`, status online) and its print sits inside
the pack (all four venues within ~1% at wiring time).

Kraken's wire quirks are handled strictly in `parseKrakenTicker`:

- Prices arrive padded to 9 decimals (`"0.050600000"`) — truncated to
  micro (6dp) precision before the existing strict normalizer.
- Any non-empty Kraken `error` array (e.g.
  `EQuery:Unknown asset pair`) is a hard rejection, never a price.
- Missing `PIUSD` row / non-positive price likewise throws; the source
  then simply does not vote (same semantics as the other venues).

Everything downstream is unchanged in shape and stronger in fact:

- Median with >5% outlier rejection now runs over up to four voters;
  **any one venue — Kraken included — can be manipulated or broken
  without moving the reference price** (tested: a Kraken print at 2×
  the pack is excluded from `sourcesUsed`).
- `sourcesUsed` in `GET /api/bnpl/price` and in quote responses now
  lists `KRAKEN` whenever its print agrees; the endpoint's `pair`
  field is `PI/USD` (Kraken quotes USD directly; the other venues
  quote USDT — the 5% outlier band absorbs any USDT/USD peg
  difference, and a genuine depeg beyond that is rejected as an
  outlier rather than silently absorbed).
- Single-survivor quote labels are now source-true
  (`<SOURCE>_LIVE` / `<SOURCE>_CACHE_STALE`, e.g. `KRAKEN_LIVE`)
  instead of always claiming OKX.
- OpenAPI summary and BNPL docs updated to the four-venue median.

Live check after wiring (local server): `source: "MEDIAN"`,
`sourcesUsed: ["OKX","MEXC","GATE","KRAKEN"]`, `stale: false`.

## Verification

- `npm run verify` — **620/620** checks (+4: Kraken PIUSD parse with
  9dp padding; Kraken error payload hard-rejected; Kraken wired as
  default fourth source; deviating Kraken print excluded as outlier,
  median unmoved — plus the existing median check now requires
  Kraken in `sourcesUsed`).
- `npm run verify:assurance` — **97/97** ·
  `npm run verify:postgres` — **36/36** ·
  `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

Four honest venues are stronger than three, not infallible: a
coordinated move across a majority of venues would still move a
median, which is why deployments that need a harder guarantee can
still pin `PI_BNPL_REFERENCE_PRICE_USD` (trusted feed) above
everything. Kraken's PI/USD book is thinner than the large USDT
books, so its weight in the median is exactly one vote — no more.
`VERIFIED != SAFE`; the collar/reserve/residual reporting is
unchanged.
