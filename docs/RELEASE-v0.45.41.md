# v0.45.41 — free early settlement, actual BNPL card gallery (EN+AR), live price strip

## Early settlement with zero penalty (new)

Borrowers can settle early at the **same agreed terms** — no
early-settlement fee, ever (`earlySettlementFeePi` is always `0`):

- `POST /api/bnpl/early-settle` with `mode:"next"` returns the
  earliest pending tranche's invoice for immediate payment;
  `mode:"all"` creates (or reuses) one consolidated payoff invoice
  for every remaining installment across the plan — one Pi payment
  closes the whole schedule in a single sealed receipt.
- Settling the payoff invoice marks every covered tranche paid and
  completes the facility (completion hook on `bnpl-early-payoff`
  invoices); paying any tranche before its due date earns the
  standard early-repay rebate credit against future platform fees,
  as on sanads/plans. Competitors charge for early payoff; here it
  is a marketed feature, available per plan and across a borrower's
  whole schedule in their installment view (Sanad page buttons:
  "Pay next early" / "Pay all remaining — no extra fee").

## The actual BNPL card, always visible in the repo

`docs/BNPL-CARD.md` is the permanent gallery for the real embeddable
checkout card: the English render and the new Arabic render
(`docs/assets/bnpl-card-ar.svg`), plus the one-snippet embed for any
Web2/Web3/Pi/other-chain host. The README's top hero row now links
the actual card image to this gallery, so the product's primary
surface is visible in the repository at all times. The same release
puts the live median Pi price (OKX/MEXC/Gate/Kraken) with source
transparency on the BNPL page itself, and a plain-words
shopper/seller explanation for first-time Pioneers.

## Verification

- `npm run verify` — **650/650** (+3: free next-tranche early
  settlement, consolidated payoff settles and completes the facility
  with zero fee, EN+AR card gallery linked from README)
- `npm run check:p5` — **274/274** · `npm run smoke` — **156/156**
- `npm run verify:assurance` — **97/97** · `check:llms` current

## Not claimed

Early settlement changes timing, never terms: the remaining Pi owed
is the sum of the agreed tranche amounts (collar schedule fixed at
signing). No other behavior changes; external gates (licensed
partner execution, Pi core deployment, CUBE/NFT 2027 windows) are
unchanged. `VERIFIED != SAFE`.
