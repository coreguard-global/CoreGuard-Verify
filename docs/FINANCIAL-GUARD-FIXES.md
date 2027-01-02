# Financial guards and Pi midpoint status

This is an internal implementation/test report, not an independent credit review, proof of funding, legal approval or a live Pi-transfer certificate.

## Corrected rules

- A cached market price is valid for less than 30 seconds. If the sources fail after that, `PRICE_UNAVAILABLE` is returned; no stale fallback prices a new payment or plan. Live quotes and payments use market sources, not an untimed static environment value.
- The signed plan contains the actual price timestamp and expiry, bounded by the original price age. An expired signed quote is rejected at acceptance. A direct-deal proposal also expires with its price and cannot be accepted later.
- The BNPL origination guard includes the proposed value as well as open exposure. Below the existing 5% threshold it refuses creation, including the first plan on an empty reserve. Pending fee allocations are subtracted from the accounting reserve, not treated as available money. The guard also applies to direct-deal acceptance; the oracle breaker remains enforced.
- `Pay all` and single installments use the same pure `priceInstallments` calculation, price and collar limits. Pi is summed in stroops. The payoff invoice is repriced at intent creation, records the covered installments, and an old approved payoff cannot settle a changed remainder.
- The accepted pricing lines are frozen in the payment intent. Confirmed payoff settlement adds each covered collar calculation to the receipt and applies the reserve movements and merchant collar ledger once. Pending, refused and replayed payments do not count as new settlements.
- A paid direct-deal installment now updates the same paid/history fields and duplicate checks as the other facility installments. The existing fixed-Pi direct-deal terms and separate testnet/mainnet payment lanes are preserved.
- Collar facility amounts retain seven-decimal precision instead of being rounded to two decimals before repricing.
- The buyer sees the updated price-age and reserve rules; a paused quote cannot be accepted in the screen. New explanatory text has translations for all six non-English language packs, with English as the default.

- Live checking also found plan signing attempted to write a new key file on Vercel’s read-only filesystem. Plan keys now derive from the existing private deployment seed with purpose and network separation. No new secret or real Pi transfer is needed, and receipt-signing keys remain unchanged.

## Reproducible checks

Run against disposable local sandbox state only:

```text
node scripts/verify-financial-guards.mjs
node scripts/verify-credit-review.mjs
node scripts/verify-clean.mjs
node scripts/verify-price-review.mjs
bun scripts/verify-trust-plan.ts
bun scripts/verify-trust-languages.ts
```

The financial regression tests cover a 30-day-old price, the exact 30-second boundary, the empty-reserve first-plan case, the 5% threshold including proposed exposure, unpaid-fee exclusion, a correctly signed expired quote, falling/unchanged/rising price totals, actual payoff and intent pricing, partial payment followed by an old approved payoff, the remaining payoff receipt and paid direct-deal history. Test capital is explicit sandbox fixture data, never a claim of real funded Pi.

Worked example: value 30 USD, three installments, signing price 1 USD/Pi and a 20% band. At spot 0.5 USD/Pi, effective price is 0.8: each installment is 12.5 Pi and `Pay all` is 37.5 Pi. After one installment is confirmed, `Pay all` is 25 Pi for the two remaining installments. At spot 2, the cap is 1.2: each is 8.3333334 Pi and the total is 25.0000002 Pi.

## Pi midpoint requirements

| Requirement | Implementation and evidence | Remaining external dependency |
|---|---|---|
| Explain price changes before acceptance | Full issued Pi schedule, both collar limits and worst-case acknowledgement; fixed-Pi storefront plans explicitly distinguish USD reference changes from Pi owed | None for the screen; live payment testing is not replaced by simulation |
| One accurate environment label | `EnvLabel` reads deployment health; mainnet uses MAINNET live, testnet uses TESTNET live | Network label is not approval or transfer proof |
| Pi-only settlement and explain USD | USD = Pi × PI/USD; price source and timestamp shown; paid amounts and refunds are Pi | Seller automatic outgoing transfers are not claimed enabled |
| Credit-model review before launch | Internal AI-assisted review and reviewer evidence, expressly labelled non-independent | A qualified independent reviewer must supply their own signed report; no such report has been supplied |
| Full schedule, fees, price source and both limits | Issued plan terms before commitment and interactive worst case; unavailable price and insufficient reserve fail closed | Actual reserve funding/reconciliation is still required before protected origination can resume |
| Missed installments and refunds with examples | `/trust#missed` and `/trust#refunds`; 30 Pi missed-payment timeline and 120 Pi purchase with two 30 Pi payments, refundable ceiling 60 Pi | A refund completes only after the actual Pi transfer is confirmed |
| Accessible payment history | `/installments`; per-payment receipt, transaction, verification and refund states; UNKNOWN is not success | No fabricated customer data or live transfer evidence |

## Important limits

This change does not supply independent-review credentials, actual capital, outgoing-wallet approval evidence or a real Pi Browser notification receipt. Accounting adequacy is not wallet reconciliation. Price-source quorum/disagreement policy, repeated grace extensions without a bound seller and the remaining correlated-loss/capital questions still require review; they have not been silently changed in this request. Existing fixed-Pi agreements remain unchanged.
