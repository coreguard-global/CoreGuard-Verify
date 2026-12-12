# v0.45.39 — Cube Energy explained for daily life: financing, loans, bond collateral, exclusively on Pi forever

## What changed (content, not mechanics)

The roadmap page gains a dedicated **"Cube Energy for daily life"**
card in the shield brand identity, and
`docs/CUBE-ENERGY-ROADMAP-2027.md` gains the matching sections:

- **Everyday energy unit** — CUBE is positioned as the token people
  touch daily inside CoreGuard: fee payment at a discount, cashback
  and rewards, repayment-passport staking boost, priority settlement
  for merchants, partner perks and marketplace access (table in doc).
- **Financing, loans & bond guarantee layer** — locked CUBE as the
  visible collateral behind merchant working-capital credit lines
  and SAKK debt bonds (30,000,000 reserve/collateral bucket,
  loan-to-value caps published pre-launch, residual exposure reported
  to the micro-unit). Collateral reduces loss; it never promises
  repayment — `VERIFIED != SAFE` applies to bonds too.
- **Exclusively on Pi Network, permanently** — CUBE is issued only
  through the official Pi Launchpad on Pi; CoreGuard settles in Pi
  only; there will never be a bridged, wrapped, or second-chain
  edition. Stated identically on the page, in the token doc, and in
  the integration-status doc.

Full Arabic translations for the new card (6 entries); the p5
extraction check confirms zero missing strings. No behavior, supply
(200,100,000 CUBE fixed), or gate changes.

## Verification

- `npm run verify` — **644/644** (roadmap guard now also requires the
  daily-life + exclusively-on-Pi copy)
- `npm run check:p5` — **274/274** · `npm run smoke` — **156/156**
- `npm run check:llms` — current

## Not claimed

Still a roadmap: no CUBE/NFT issued, launch windows gated on Pi
Launchpad mainnet approval, financing/bond phases gated on audit +
jurisdiction legal review. Daily-life utility describes the designed
post-launch surfaces, not anything purchasable today.
