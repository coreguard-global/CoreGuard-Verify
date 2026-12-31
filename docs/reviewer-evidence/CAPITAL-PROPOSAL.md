# Proposed Pi-only funding model — not funded or activated

## A realistic small pilot, conditional on review
Do not finance merchant upfront payouts from the 0.75% fee reserve. Start with merchant-funded installment proceeds; hold actual seller allocations and refund liquidity separately. Sponsor/owner contributes loss-absorbing **Pi equity** into a segregated reserve before creating protected exposure. Each additional merchant must either add real Pi capital or share a smaller approved exposure budget. No promise of future fees or unsecured borrowing counts as capital.

Illustration at P0=$1: cap open reference exposure at $100; require 350 Pi of external capital. This is **350% of the reference exposure**, intentionally high because capital also falls with Pi. It is not a proposed additional buyer fee and does not change payment terms. The operator's practical alternative, if they cannot supply it, is a much smaller pilot or no reserve protection—not a claim of insured exposure.

## Simultaneous stress
P=$0.20 (-80%), 10% defaults, zero recovery, 10% refund liquidity and $2.50 operational buffer per $100:
- $90 surviving value: 112.5 Pi paid, spot value $22.50; 80% target = $72; volatility need = $49.50.
- Default replacement target = $8.
- Refund liquidity buffer = $10 (liquidity, not necessarily loss; modeled separately and conservatively).
- Operations = $2.50.
- Total liquidity/loss budget = $70; 350 Pi is worth $70 at the shock price. No margin remains.

At P=$0.10 (-90%), the same reserve is worth $35 while required budget is $81.25, leaving **$46.25**. 100% defaults at P=$0.20 require $92.50 including buffers, or 462.5 Pi. Neither scenario is covered by 350 Pi. At a zero Pi price no finite Pi-only reserve can provide positive reference-value coverage. The reviewer should set a stronger buffer and lower exposure cap; 350 Pi is not a certified capital ratio.

## Funding and control proposal
1. Prove an actual deposit into the correct network's reserve wallet; record Pi amount, txid, ownership and restrictions, not just a typed USD balance.
2. Reconcile ledger allocations against on-chain spendable Pi, seller payables, requested/approved refunds, funder obligations and pending transfers. Capital cannot be pledged twice.
3. Proposed future exposure cap: at stress price 0.2 P0, conservative capacity ≈ verified free Pi × 0.2 P0 / 0.70, with additional concentration/tenor buffers determined by the reviewer. This is not currently an origination rule.
4. Monitor actual free Pi, shocks and arrears; stop new protected exposure when the approved budget fails, not merely when a 5% accounting ratio fails.
5. Maintain an incident plan: disclose shortfall immediately, prioritize lawful obligations, freeze new protected exposure and do not silently charge buyers more than their signed schedule.
6. Owner approves and funds the proposal; independent reviewer and legal reviewer approve obligations, withdrawal control and communication before adoption.

Live arbitrary USD funding-pool contributions are refused by the new handler. Legacy displayed balances and fee credits remain unverified accounting and require reconciliation. This release does not claim that the funding gap has been filled with money.
