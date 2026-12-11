# v0.45.36 — p5 gate fully green, mall-wide default rail, token renamed Cube Energy (200M)

## Arabic coverage completed: check:p5 is green for the first time at full scope

The coverage extension merged to main (all 22 pages) had left 216
prose strings untranslated across 11 pages, with the p5 job red on
main. This release translates **every missing string** (partner,
BNPL, brand, charity, circle, demo, docs, integrate, profile, sanad,
store, terms — professional Arabic entries in `web/src/lib/i18n-ar.ts`),
plus the two small a11y fixes already noted in v0.45.35 (labelled
BNPL demo fields, docs landmark order). Result: **check:p5 — 274/274
passed, 0 failed**, overall prose coverage back over the bar on every
page. English remains the default; Arabic fully replaces UI text when
selected, as before.

## Mall-wide default settlement policy

A mall/app can now register **one mall-wide default profile**
(`merchantId: "__default__"` inside its `mallId`) instead of per-tenant
setup: tenants with their own profile keep their own rail; every other
tenant inherits the mall default's model, hybrid split, payout and
fees — while plans, instructions and CG Points still carry the actual
tenant's identity (`profileSource: "tenant" | "mall-default"` in quote
responses). One integration, any number of independently-choosing
tenants — Web2, Web3, Pi-ecosystem, or another chain; customers always
installment in Pi.

## Token renamed: Cube Energy (CUBE), max supply 200,000,000

Pre-launch, so renaming is free: the planned Pi Launchpad token is now
**Cube Energy (CUBE)** — مكعبات الطاقة, blocks of financing energy /
locked liquidity. CG Points keep their name (internal engagement
ledger). Max supply raised to a fixed **200,000,000 CUBE** (allocation
percentages unchanged, amounts now published: 25% early
merchants/malls/apps = 50M, 20% liquidity = 40M, 15% customer rewards
= 30M, 15% reserve/collateral = 30M, 15% team vesting = 30M, 10%
ecosystem = 20M). Roadmap page and `docs/CUBE-ENERGY-ROADMAP-2027.md`
updated (the old `TOKEN-ROADMAP-2027.md` path is renamed). Windows are
unchanged targets — H2 2027 launch via official Pi Launchpad, Q4 2027
Founder Merchant NFT — still gated on Pi approval, still no issuance.

## Verification

- `npm run verify` — **638/638** (+2: mall-wide default registration;
  inheriting tenant keeps its identity in quote and instruction)
- `npm run check:p5` — **274/274** (216 Arabic translations added)
- `npm run smoke` — **156/156** · `npm run verify:assurance` — **97/97**
  · `npm run verify:postgres` — **36/36**

## What this release does not claim

Still roadmap, still gates: no CUBE token or NFT exists or is
purchasable; licensed-partner execution for fiat/USDT/cash and Pi
core-team contract deployment remain external. `VERIFIED != SAFE`.
