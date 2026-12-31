# Calculations, assumptions, risks and unresolved questions

## Exact model
Payment amounts use Pi stroops (10^-7); value accounting uses micro-USD (10^-6). For value V, reference P0 and spot P: effective = clamp(P, 0.8 P0, 1.2 P0); Pi due = ceil(V / effective) to a stroop. Default seller fee = 250 bps, reserve share = 30% of that fee, thus 0.75% of purchase value. Term-adjusted and merchant-funded fee schedules vary; founding partners may waive fees. Do not extrapolate the default contribution to every plan.

A 20% price band implies +25% Pi at its lower edge and -16.67% Pi at its upper edge, not symmetric Pi changes. At P=2 P0, 83.3333334 Pi on a $100 value costs about $166.67. Below the band, reserve support targets 80% of value, limited by available reserve. This is a target, not a guarantee. Cached fallback pricing remains unchanged and must disclose actual source and time.

## Reserve correction
The earlier internal table treated a $0.75 accounting balance as constant during a shock. If it is held as 0.75 Pi at P0=$1 and P falls to $0.20, its value is $0.15. The $55 top-up requirement leaves **$54.85** uncovered, not $54.25. A Pi-only reserve is correlated with the liability; a recorded USD credit is not a funded asset. Allocation of a fee to both a volatility reserve and a funding pool double-counts the same money unless separate assets fund them. Reconcile all historical balances before launch. No fee-income ledger is presented as evidence that cash/Pi was collected.

## Operational evidence and duties
Buyer payment is received by the app wallet. Seller/funder entitlement must be reconciled in exact Pi, with fees, reserve, refunds and holdback separated. New seller transfers require a settled source payment, a sealed merchant-funded instruction, a named operator's reconciled allocation and the frozen recipient. Platform-funded upfront disbursement is not completed by this release; funder allocation and funded-wallet execution remain open.

A buyer requests a refund or dispute against their own PAID payment. Refund requests reserve their amount; approvals do not move Pi. Live refunds stay AWAITING_TRANSFER until a matching, completed, verified app-to-user Pi PaymentDTO confirms source, recipient UID/address, amount, network and txid. An open dispute is not an upheld claim; an upheld claim does not itself execute a refund or cancel remaining installments. Original payment and case evidence are preserved.

A2U creation prepares a payment; it does not sign or submit a chain transaction. This release does not handle a wallet seed or execute that chain step. Approved outgoing-wallet operations must perform the official chain submission/completion safely; the app confirms by read-back. A wrong or unavailable proof stays pending/unknown. One outgoing pilot claim per original payment prevents duplicate sends; further partial disbursements require operator investigation, not automatic unlocks.

## Risks to challenge
- Correlated Pi price collapse and borrower defaults; zero-price/total liquidity loss cannot be insured by finite Pi capital.
- Source reliability, stale prices, cross-venue divergence, settlement timing and gaps beyond the band.
- No empirically calibrated default/recovery model; 10% default and 0% recovery are illustrative stresses, not forecasts.
- Separate operating liquidity/refunds from seller/funder amounts and volatility cover; no double-counting.
- No demonstrated funded reserve or live seller/refund chain transaction in these tests.
- Retention and multi-instance state conflict behaviour; immutable receipts do not guarantee unlimited retained history.
- Notification permission, missed/delayed scheduling and ambiguous delivery; a reminder cannot authorize payment or add a late fee.
- Operator access, disputes adjudication, refund deadlines, sanctions, licensing, consumer disclosure and insolvency handling.

## Evidence to request, not fabricate
1. Outgoing-wallet approval scope for the correct mainnet app; owner reports approval but has not supplied its proof yet.
2. Segregated wallet balances and on-chain capital deposits, reconciliation date, locked obligations and withdrawal authority.
3. Clear legal operator and funder identity; capital source, enforceable contributions and responsibility for seller/refund payments.
4. Real repayment cohorts: delinquency, defaults, recoveries, refunds, fraud and exposure concentration by tenor/merchant.
5. One low-value authorized testnet seller and refund chain journey, with immutable source/recipient and receipt/txid; mainnet pilot only after gates.
6. Notification permission from the actual signed-in account, one acknowledged test and user-confirmed receipt in Pi notification center.
7. Escalation service level, refund/dispute resolution policy and who handles operator unavailability.
8. Decision whether to apply a funded-capital exposure cap to future originations. Existing rules were not changed by the proposal.
