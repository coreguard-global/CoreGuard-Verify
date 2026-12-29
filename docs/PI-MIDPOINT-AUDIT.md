# Pi midpoint review — audit and evidence

## Scope
Display and read-only evidence changes. No payment keys, network choice,
settlement formulas, refund transitions or cached-price fallback were changed.
Commercial credit readiness requires independent review; no completed review
or real-payment verification is claimed by this work.

## BNPL findings
- The system clamps the price to both origination bounds (20% by default)
  and rounds payments upward to a Pi stroop. Display simulations are not quotes.
- Seller fee is 250 basis points, with 30% of that fee allocated to the reserve.
- Seller support is limited by reserve funds; the floor is 80% of tranche value,
  and unfunded residual is explicitly returned. This is not unlimited insurance.
- Reserve-ratio PAUSED is advisory at creation; only oracle-critical currently
  blocks ordinary facility creation. Earlier audit wording overstated this.
  See CREDIT-MODEL-REVIEW.md for the internal review and unresolved launch risks.
- Store plans have fixed Pi amounts, a separate 20% deposit above 100 Pi and
  rounded installment remainders. The preview discloses the deposit separately.

## Price-source findings
- Public spot sources: OKX, MEXC, Gate (PI/USDT) and Kraken (PI/USD).
- A median and 5% outlier screen are implemented; a single survivor is allowed.
  Disagreement does not enforce a minimum quorum. Independent review must assess
  this risk; this display change does not introduce a new quorum rule.
- Cache is fresh for 30 seconds. On all-feed failure, the original last-known
  timestamp is kept and stale is true, with no maximum age. The owner explicitly
  chose to preserve this rule and disclose the age (26 December 2026).
- Cold cache + all sources failing returns PRICE_UNAVAILABLE.
- Live origination rejects client-named prices; a configured reference feed can
  override the public spot median. The issued plan is the binding source.
- USDT is treated as a USD reference, not as fiat or stablecoin settlement.

## Refunds and evidence
- Live refund approval means AWAITING_TRANSFER, not proof of returned Pi.
- Refund requests reserve their amount and cumulative requests cannot exceed
  paid Pi. A deposit is a separate payment requiring a separate refund record.
- Original receipts remain unchanged. New refund records carry their own receipt.
- Missing evidence after grace means UNKNOWN_HOLD; only contradictory BLOCK
  evidence after grace means DEFAULT_EVIDENCED. UNKNOWN is never success.
- A receipt ID alone is RECORDED, not independently verified. The passport and
  timeline link the actual receipt to the existing verifier and show missing
  transaction or timestamp fields as not recorded.

## Verification status
Offline math/source tests and browser tests are recorded during implementation.
No real Pi payment is made in these tests. A published LIVE label describes the
network environment, not successful movement of funds or an independent audit.

## Kept test commands
- `bun scripts/verify-trust-plan.ts`: amounts, both bounds, issued quote, fees,
  deposit, price shocks, grace, refunds and evidence states.
- `node scripts/verify-price-review.mjs`: source rejection, stale fallback, cold
  failure, real receipt/payment correlation and refund isolation.
- `bun scripts/verify-trust-languages.ts`: every review text in all six packs.
- `bun scripts/check-p5.mjs`: interface, languages, accessibility and page budget.
- `node scripts/verify-lanes.mjs`: testnet/mainnet separation, guards, honest mode.
- `npm run verify:clean`: complete application suite on a disposable ledger.
- `python3 scripts/verify-trust-browser.py`: local server on port 3011, mocked
  config/health/price and visitor identity; no real Pi payment or account.

The 80KB global CSS budget is retained. Contract styles load only on relevant
pages. The first-transfer page budget was increased by 24KB to 440KB for the
full schedule, consent gate, health badge and evidence trail; all page CSS
links now count in the check rather than counting only the home stylesheet.

## Checked in this revision
- 752 application checks passed on a disposable sandbox ledger.
- 39 trust-plan math checks, 14 price/evidence checks, 17 lane checks passed.
- 1968 translation checks and 331 interface checks passed.
- 168 page/language visits and 672 width checks passed at 320/390/768/1280.
- Mock store, private history and issued-BNPL acceptance flows passed.
- Typecheck and production build passed.
No real payment or independent commercial credit review was performed.
