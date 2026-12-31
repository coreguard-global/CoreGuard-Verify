# CoreGuard Pi BNPL — internal model review

**Completed: 29 December 2026. Status: not ready to certify commercial credit launch.**

This is an internal, AI-assisted examination of the implementation and its
financial arithmetic. The assistant also implements the software and is not an
independent financial reviewer. This document is not an independent credit
opinion, licence, legal review, capital adequacy certificate or assurance of
repayment. The owner reports that a review occurred; no external report naming
its reviewer, qualifications, scope, date and conclusions was supplied here.

## Scope and evidence

Base reviewed: GitHub `main` at `a8db425208458083160f663195b3d376987f4293`.
Read: `sdk/bnpl-plan.js`, `server/pi-bnpl.mjs`, `server/pi-price.mjs`,
`server/repayment-shield.mjs`, `server/refunds.mjs`, the quote/facility/intent/
authorization/completion/direct-deal/early-payoff/refund handlers in
`server/index.mjs`, and the pre-commitment contract and public disclosures.
Tests use disposable sandbox records: **no real Pi is paid or refunded**.
The published mainnet reports `mainnet/live`; testnet reports `testnet/live`.
That identifies the deployment, not a completed payment or a credit review.

## Financial model

- Value is recorded in micro-USD; payments in Pi stroops (seven decimal places).
- For installment value V, reference P0 and spot P, effective price is
  `clamp(P, 0.8 P0, 1.2 P0)`; buyer Pi = `ceil(V / effective price)`.
- The default 20% price band means a **25% increase in Pi owed** at the lower
  edge and a **16.67% decrease in Pi owed** at the upper edge. It is not a
  symmetric 20% band on the number of Pi units.
- Default merchant fee: 2.5%. Reserve share: 30% of that fee, thus about **0.75%
  of purchase value**, not 30% of purchase value.
- Below the band, reserve support targets 80% of installment value, limited to
  the recorded reserve. Above the band, value above the installment value
  accrues to the recorded reserve. Dollar labels are accounting references;
  neither USD nor USDT is a settlement currency in these handlers.
- The upper band limits the Pi quantity, not the buyer's USD-equivalent cost.
  At double the reference price the minimum Pi costs about 66.67% more than
  the original reference value. The revised acceptance screen states this.

## Worked stress test — $100 reference purchase, P0 = $1/Pi

Illustrative values, not today's price or a real payment. Assume only the
purchase's $0.75 fee contribution is available. Each row is a separate
scenario, not a sequence. Values are accounting equivalents, not proof of
seller transfers.

| Spot | Buyer Pi | Spot value | Reserve draw | Seller value | Shortfall to $80 floor | Reserve credit |
|---|---:|---:|---:|---:|---:|---:|
| $0.20 (−80%) | 125 | $25 | $0.75 | $25.75 | $54.25 | $0 |
| $0.50 (−50%) | 125 | $62.50 | $0.75 | $63.25 | $16.75 | $0 |
| $0.80 (−20%) | 125 | $100 | $0 | $100 | $0 | $0 |
| $1.00 | 100 | $100 | $0 | $100 | $0 | $0 |
| $1.20 (+20%) | 83.3333334 | $100 | $0 | $100 | $0 | $0 |
| $2.00 (+100%) | 83.3333334 | $166.666666 | $0 | $100 | $0 | $66.666666 |

A −80% move requires $55 reserve value per $100 to reach the $80 floor.
The fee contribution supplies $0.75, roughly **1.36% of that requirement**.
A portfolio-wide shock is correlated; diversification between borrowers does
not diversify the Pi price. No default probability, loss model or real capital
proof is available from these arithmetic checks. A 5% or 10% accounting ratio
by itself is not an insurance or solvency guarantee.

## Implementation faults corrected in this release

1. **Buyer-controlled terms:** quote requests could choose a 90% band and zero
   seller fee/reserve share. The quote now uses system defaults or the existing
   platform-funded term uplift. Acceptance rejects previously sealed quotes
   with incompatible terms. The underlying collar and fee formulas are unchanged.
2. **Quote ownership:** a valid seal issued to one Pioneer could open a facility
   for another. Acceptance now checks the signed subject against the caller.
3. **Stale pay-all:** a total issued before a regular installment settled could
   still take the original amount. Old totals are closed; a new total includes
   only what remains. Authorization and completion re-check the records.
4. **Repaying covered installments:** pay-all marked installments paid but their
   invoice records could still accept payment. Opening and approving those
   invoices now refuses them, including pre-existing plans.
5. **False protection claims:** the public pages claimed reserve-ratio stopping,
   universal overdue blocking, automatic revenue interception and guarantor
   cover. These are not all enforced by the active handlers. Text now distinguishes
   active controls from design-only mechanisms and limits reserve support.
6. **Mainnet consistency:** the capability table still returned `PLAN_ONLY`
   under a mainnet/live configuration. It now reflects the current deployment.
   Initial badge loading says checking, not a guessed network. The mainnet label
   does not imply that app-to-user payouts or audited contracts are enabled.

Regression command: `node scripts/verify-credit-review.mjs` (12 checks).
It proves refusal of manipulated terms, cross-user quotes, stale pay-all before
and after approval, and an installment already covered by pay-all. Tests are
local and do not demonstrate any real payment.

## Open financial and operational limitations

### Funding and payout — launch blocker

`bnplReserveUsd` and the funding pool are accounting values, not an independently
reconciled Pi reserve wallet. Contributions can be recorded at origination before
fee cash is collected; one platform-funded contribution can credit both reserve
and pool accounting. No reconciliation proving separate funds was supplied.
At the inspection, `/api/config` on mainnet reported app-to-user payouts
**DISABLED**. Incoming installments go to the app wallet. A payout instruction,
pool debit or seller-value calculation does not prove the seller received Pi.
Do not claim complete merchant settlement based on these records alone.

A capital provider must specify actual funded Pi, custody, reconciliation,
settlement responsibility and loss limits. Do not silently enable fund movement
or promise capital that does not exist.

### Origination controls

The reserve-ratio result can be `PAUSED` in the quote, but facility creation
currently blocks on the oracle-critical verdict alone. The owner requested that
existing payment/origination rules remain unchanged, so this review corrects the
claim rather than changing that rule. Oracle history is process-local and needs
eight samples: a cold serverless instance has insufficient history. Large
cross-source disagreement can be assessed differently at quote and acceptance.

### Price authority

Four public venues are configured; a single survivor can be accepted. When no
quotes survive the outlier filter, the implementation may retain the original
parsed set. USDT prices are treated as USD, without a conversion rate. A last-known
cached price can be arbitrarily old; the owner explicitly chose to retain that
fallback on 26 December. Stale status and timestamp must stay visible.
A configured price overrides public prices. These are explicit review risks,
not assurances that a multi-venue median cannot be manipulated.

### Schedule and consistency

The public simulator and issued contract disclose actual dates, fees and bounds;
binding dates are generated at facility creation. The preview is not an executed
contract. Monetary engine math is integer-based, but some facility totals and
fee allocations in `index.mjs` still use two-decimal/float arithmetic. Direct
merchant-funded deals currently create fixed Pi invoices without a `bnplPlan`,
so they do not acquire the dynamic collar applied to ordinary BNPL facilities.
Consolidated early payoff currently uses remaining recorded invoice amounts;
it is not a new per-tranche market-price settlement or a reserve reconciliation.

### Missed installments and buyer protection

The seven-day shield function returns GRACE then UNKNOWN_HOLD for missing
proof, or DEFAULT_EVIDENCED only for contradictory BLOCK proof. It is not wired
as a universal automatic facility freeze/default transition. Eligibility checks
accepted overdue promises; that is not a universal arrears check for every
facility. Revenue interception and guarantor coverage math are not automatic
collection of money. A guarantor-required flag is not proof of funded collateral.
No income/affordability assessment, jurisdiction-specific credit determination
or independent fair-treatment opinion was established here.

### Refunds and disputes

Refund requests are tenant/operator-controlled, only against PAID payments,
reserve pending amounts and cannot cumulatively exceed Pi paid. Live approval
records AWAITING_TRANSFER; the module has no automatic transfer-confirmation
transition to SETTLED. An operator transfer must be separately evidenced and
reconciled; no automatic refund promise is justified. Return of an item does
not automatically cancel unpaid installments. Deposits have separate payments.
Refunds return Pi units, not their original USD-equivalent purchasing power.
There is no buyer-facing dispute submission flow yet; tenant dispute APIs do
not substitute for buyer access and a defined resolution process.

### Evidence and network separation

A signed receipt proves its stated checks, not universal safety. Histories show
recorded status separately from independent verification. A passport requires
settled records, not declared income. Distinct deployments and stores were
observed; both public configurations also report `laneGuard: BYPASSED`.
Existing guard settings were not altered. No cross-network payment was made.

## Pi feedback completion matrix

| Requested improvement | Status and boundary |
|---|---|
| One accurate environment label | Live mainnet/testnet identity; revised capability table. Not proof of payment. |
| Explain price impact before commitment | Full schedule, both bounds and worst-case gate implemented and tested. Upper-price economic risk made explicit. |
| Pi-only settlement and USD explanation | All incoming payments use Pi; source/time/stale and USD-reference explanation shown. Automatic seller payout not enabled. |
| Review the credit model before launch | This internal review completed. Independent qualified review and capital adequacy not certified. |
| Schedule, price source, fees, volatility limits | Implemented/tested for ordinary BNPL and fixed store plans; direct-deal/payout limitations listed above. |
| Missed installment/refund example and accessible history | Implemented as disclosed examples and evidence views; buyer dispute flow and live refund reconciliation remain open. |

Seven languages and four screen widths are interface checks, not evidence of
real capital, risk-free credit or a financial transfer. A competition result or
zero-error future operation cannot be guaranteed.

## Remaining from earlier owner requests

Scheduled Pi reminders have offline support but still need separate deployment
reminder secrets, scheduler enablement and an actual consenting Pi account to
verify delivery. They are not part of this financial review and are not claimed
as delivered. Final submission materials/video and an actual submission to Pi
are also not proved by a successful app deployment.

## Release checks

Record the tests and the two deployment results with the release. Test failures
must block release; do not treat this document alone as a passing check.

Checks completed locally for this correction: 12 credit-regression checks,
2328 translation assertions, 39 trust-plan checks, 14 price/evidence checks,
17 network-isolation checks, 331 interface checks, and 49 browser visits /
196 width checks / seven shock-and-consent journeys on changed pages.
Type checking with tsgo and Vite production bundling passed. The full
application suite and published confirmation are recorded separately.

## Addendum — 30 December 2026
The reviewer evidence pack corrects the constant-value reserve assumption: a 0.75 Pi reserve at P0=$1 is worth $0.15 after an 80% Pi drop, leaving $54.85 to the target. See `docs/reviewer-evidence/CAPITAL-PROPOSAL.md` for correlated capital stress and a conditional owner-funded Pi proposal. It is not actual capital or an independent opinion.

Buyer dispute/refund requests now have an own-payment UI and authenticated path. Refunds do not transfer on request. Outgoing preparation is linked to obligations, pending until strict official confirmation. Chain submission and real seller/funder/refund settlement remain untested and operationally pending. Notifications have an explicit no-send rehearsal and a one-message test; schedules require a separately verified activation flag. No real Pi or Pi notification was sent in the tests.
