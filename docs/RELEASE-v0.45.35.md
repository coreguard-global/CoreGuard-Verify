# v0.45.35 — dual-rail settlement switch, CG Points, funded escrow rail, branded roadmap

## Dual-rail merchant settlement switch (the core release)

Every tenant inside a mall/app now carries its own settlement profile
(`server/merchant-settlement.mjs`, `POST /api/partners/settlement-profile`,
`GET /api/partners/settlement-profile/mine`):

- **PLATFORM_FUNDED** (default): licensed funder/escrow pays the merchant
  at origination — hybrid **80% instant / 20% holdback** by default,
  holdback released per settled tranche. Economics unchanged: 250 bps
  merchant discount → 30% Volatility Reserve, 70% platform net.
- **MERCHANT_FUNDED**: the merchant finances its own customer and
  receives each settled tranche on its registered payout. CoreGuard
  earns a volume-tiered engine fee (100→75→50 bps) plus an optional
  50 bps reserve-cover premium (auto-credited to the reserve).
- **Payout preference** is the merchant's label — PI to a validated
  G-address, FIAT, USDT on a named network, or CASH agent — frozen into
  a **digest-sealed settlement instruction** (`cg-settlement-instruction/1`)
  at origination. CoreGuard settles in Pi only; non-Pi legs execute
  off-platform by the merchant or a licensed partner. Buyer-facing
  views mask the destination; wallet rotation requires confirmation,
  is audited, and never rewrites issued instructions; profiles are
  tenant-claimed once (second account → 409).
- Quote responses preview the switch per tenant (`merchantPayout`)
  without ever changing customer collar terms; the partners wall
  badges registered tenants (`Direct Financier` / `Instant Settlement`);
  the owner admin overview gains a settlement block (profiles by
  model, instructions issued, CG Points).

## CG Points engagement ledger

Computed live from settled tranche value (never declared, never a
stored counter): **1 point per $1 settled MERCHANT_FUNDED, 0.1 per $1
PLATFORM_FUNDED**. Points are an engagement ledger designed to map to
the official Pi Launchpad engagement-score mechanism — not a token,
no price or listing promise (see `docs/TOKEN-ROADMAP-2027.md`).

## Soroban funded rail

`contracts/pi-bnpl-escrow` gains `open_plan_funded` (FundingTerms:
funder + instant bps): the funder pays the merchant instantly at
origination (10,000 bps = full factoring, 8,000 = 80/20 hybrid), the
first and later tranches reimburse the funder, the holdback share
releases to the merchant per settlement, and reserve top-ups follow
the funder. Classic `open_plan` is untouched. **11/11 tests pass**
(1.89.0); WASM 42,174 bytes, sha256 `b661c1be…a3b`. Deployment still
awaits Pi core-team review — built and tested is not deployed, and
the PI-BNPL docs now say so next to the number.

## Branded roadmap page + token/NFT plan

`/roadmap.html` (header + footer linked, shield-fire brand hero,
graphite/orange identity): dual-rail live now, CG Points live now,
mainnet-listing gates H1 2027, **CG token via the official Pi
Launchpad targeted H2 2027** (fixed max supply 100,000,000, published
allocation, utility, engagement-tier distribution aligned to PiRC
Launchpad rules — product-first, participant Pi permanently seeds
liquidity), **Founder Merchant NFT + marketplace Q4 2027** for
merchants who financed directly, and 2028 token-collateralized credit
exploration. Full Arabic translation added (42 dictionary entries);
the p5 page-weight budget rises 392→400KB for the shared i18n chunk,
documented in the gate. `docs/TOKEN-ROADMAP-2027.md` carries the full
plan and its failure gates. The BNPL docs also answer the mall
owner's question head-on: full payment never leaves the mall; the
CoreGuard step exists only for installments, because official Pi
consent happens inside Pi Browser.

## Verification

- `npm run verify` — **636/636** (+12: per-tenant profiles on both
  rails, malformed-wallet refusal, tenant-claim 409, quote payout
  preview math, frozen sealed instruction + masked destination,
  reserve-cover premium auto-credit, confirmed rotation never
  rewriting issued instructions, points accrual math, points
  endpoint, wall badge, roadmap page/brand/i18n)
- `cargo +1.89.0 test` (contracts) — **11/11**; WASM built (above)
- `npm run verify:assurance` — **97/97** ·
  `npm run verify:postgres` — **36/36** ·
  `npm run check:p5` — **262 passed, 12 failed, all pre-existing on main**: the coverage extension merged to main (191a0159, its CI already red) left 11 older pages below the Arabic-coverage bar plus the overall line; this release's roadmap page passes at 21/21 (100%) and its two tiny a11y fixes (labelled BNPL demo fields, docs landmark order) pass too · `npm run smoke` — **156/156**

## What this release does not claim

No token or NFT exists or is purchasable; H2/Q4 2027 are target
windows gated on Pi Launchpad mainnet approval and listing rules.
No fiat/USDT/cash moves through CoreGuard — instructions are sealed
records for licensed partners to execute. The funded escrow rail is
tested, not deployed. `VERIFIED != SAFE`.
