# Cube Energy (CUBE) & Founder NFT — Roadmap 2026–2028

> **Status of this document: a published roadmap, not an issuance.**
> No mainnet CUBE token exists today. No NFT has been minted. Nothing here
> is a promise of listing, price, allocation value, or returns. Windows are
> targets gated on official Pi processes named below. `VERIFIED ≠ SAFE`.
> **Testnet rehearsal (2026-12-14):** a classic `CUBE` asset is being
> issued on **Pi Testnet only** per the official Tokens guide — mechanics
> rehearsal (trustline → mint → home domain → `pi.toml` wallet listing),
> with **no value** and no mainnet rights. Runbook:
> `docs/CUBE-TOKEN-TESTNET.md`; tool: `scripts/cube-token.mjs`. The
> official mainnet launch remains Launchpad-gated below.

![Cube Energy poster — shopping, malls, apps, automotive and smart home, powered by Pi Network, with the CG token and the NFT marketplace](assets/cube-energy-poster.png)

## Why a token at all (and why this shape)

Pi's own ecosystem-token doctrine (PiRC1 / Pi Launchpad, released on
testnet March 2026) is product-first: tokens are user-acquisition and
in-app utility tools for working products, not capital raises. All Pi
committed by participants permanently seeds the liquidity pool — the
project does not keep launch proceeds. Allocation advantage follows
**engagement**: participants who actually use the product earn an
engagement score, and Pi Power staking sets their tier; better tiers
mean a lower effective price at launch.

CoreGuard is built for exactly that mechanism, because the behavior we
want to reward (merchants financing customers directly, in Pi, over
time, with settled tranches) *is* engagement. The token therefore
launches only onto a live product with a live engagement ledger behind
it — the March 2026 testnet Launchpad demonstrated this pattern, and
the mainnet version is the gate this plan respects.

## The instrument

- **Name / ticker:** **Cube Energy (CUBE)** — "مكعبات الطاقة", blocks
  of financing energy: each unit represents locked liquidity that
  merchants and customers can stake against fees, credit and rewards.
  CG Points (the internal engagement ledger) keep their separate name;
  only the launched token is CUBE. No ticker is tradable today.
- **Max supply:** **200,100,000 CUBE, hard cap, no mint after launch**
- **Rail:** issued and distributed exclusively through the official Pi
  Launchpad mechanism on Pi (no pre-sale, no off-platform sale, no
  IOU, no points-convertible instrument before launch)
- **Proceeds:** per Launchpad rules, participant Pi permanently seeds
  the CUBE/Pi liquidity pool; the project keeps none of it

### Proposed allocation (fixed at launch, on-chain)

| Bucket | Share | Amount (CUBE) | Notes |
|---|---|---|
| Early merchants, malls & apps | 25% | 50,000,000 | Weighted to tenants who chose MERCHANT_FUNDED (direct financing); unlocked by settled-volume tiers |
| Launch liquidity pool | 20% | 40,000,000 | Seeded by participant Pi per Launchpad rules |
| Customer rewards & cashback | 15% | 30,000,000 | Passport/passbook rewards, on-time streaks |
| Reserve & future financing collateral | 15% | 30,000,000 | Protocol treasury; vesting schedule published at launch |
| Team | 15% | 30,000,000 | 4-year vesting, 1-year cliff, published schedule |
| Ecosystem partnerships & grants | 10%* | 20,100,000 | Partner onboarding, developer grants (includes the 100,000 founding allocation) |

## CG Points → engagement tiers (the distribution engine, live now)

Points are **not** a token and are not promised to convert at any
price. They are the internal ledger that mirrors what Launchpad
measures externally:

- **1 point per $1 of settled MERCHANT_FUNDED tranche value**
- **0.1 points per $1 of settled PLATFORM_FUNDED tranche value**
- Computed live from settled tranches (`computeCgPoints`) — never
  client-declared, never a stored counter
- Anti-gaming: only *settled* value counts (originations alone earn
  nothing); the escrow already forbids buyer == merchant; defaulted
  value claws back naturally because it never settles; wash volume
  between related accounts is excluded by the passport/shield history

At launch, points history is published as the evidence trail for
engagement tiers. Final conversion mechanics follow whatever the
mainnet Launchpad specifies at that time — the ledger exists so that
early merchants are provably early, whatever the final formula.

*Percentages are rounded; amounts govern. Total issued at launch: 200,100,000 CUBE (50,000,000 + 40,000,000 + 30,000,000 + 30,000,000 + 30,000,000 + 20,100,000).

## Utility (in-app only, by design)

1. **Fee payment discount** — platform engine/settlement fees paid in
   CUBE at a published discount inside CoreGuard
2. **Rewards** — cashback tiers and passport boosts funded from the
   same fee pools described in `docs/PI-BNPL.md`
3. **Bounded governance** — votes on fee bands and reserve parameters
   within hard safety bounds (circuit breaker and collar physics are
   not votable away)
4. **Collateral (post-launch phase)** — locked CUBE as collateral for
   merchant credit lines and for SAKK bond issuance, only after the
   token is live, audited, and jurisdiction legal review is complete

## Cube Energy for daily life (مكعبات الطاقة للحياة اليومية)

CUBE is not a speculative chip attached to the product; it is the
product's everyday energy unit — the token people will touch every
day inside CoreGuard:

| Daily use | Who benefits | How it works |
|---|---|---|
| Fee payment at a discount | Merchants, partners | Engine/settlement fees paid in CUBE inside the app at a published discount |
| Cashback & rewards | Customers | On-time installments and passport growth earn CUBE-funded rewards from the same fee pools as Pi cashback |
| Passport staking boost | Customers | Locked CUBE visibly backs a borrower's credit line (post-launch design; caps published at launch) |
| Priority settlement | Merchants | Locked CUBE raises settlement cadence tier for instant-rail partners |
| Partner perks & marketplace access | Merchants, malls, apps | Founding badges, partner-wall placement, NFT marketplace access |

## Financing, loans & bond collateral (guarantee layer)

Locked CUBE is the visible guarantee layer behind financed growth —
capped by the fixed 200,100,000 supply, never printed beyond it:

1. **Merchant credit lines** — merchants lock CUBE as collateral for
   working-capital lines inside CoreGuard (post-launch, audited,
   loan-to-value caps published before opening).
2. **SAKK debt bonds** — bond issuance collateralized in part by the
   locked-CUBE reserve bucket (30,000,000) alongside the Volatility
   Reserve, so bondholders see the backing on-chain/explained in the
   bond record, with any residual exposure reported to the micro-unit
   — the same honesty rules as the BNPL collar.
3. **Daily-life compounding** — the same locked CUBE that earns fee
   discounts also stands behind credit, so everyday use (paying fees,
   earning rewards, staking for passport) builds the collateral base
   organically instead of extracting it.

Every financing phase is gated: token live + audited, jurisdiction
legal review complete, Pi rules satisfied. Collateral reduces loss;
it does not promise repayment — `VERIFIED != SAFE` applies to bonds
exactly as it does to receipts.

## Exclusively on Pi Network — permanently

- CUBE is issued **only** through the official Pi Launchpad on Pi.
- CoreGuard settles in Pi only (Pi-only transactions inside the app,
  per Ecosystem listing rules) — customers always installment in Pi.
- There will **never** be a bridged, wrapped, pegged, or second-chain
  edition of CUBE. One home network, forever: if CUBE is not on Pi,
  it is not CUBE. (Merchants' own off-platform conversions of their
  Pi proceeds are their private affair and do not create CUBE copies.)

## Founder Merchant NFT (Q4 2027 window)

- **Who:** merchants who financed customers directly
  (`MERCHANT_FUNDED`) and did **not** take instant collection, ranked
  by settled volume snapshot announced in advance
- **Form:** a Founder Merchant Pass (perks soulbound to the verified
  merchant identity; a separate limited tradable edition may follow
  for the marketplace)
- **Perks:** lifetime engine-fee discount, founding badge on the
  partners wall, priority settlement cadence tier, marketplace access
- **Marketplace:** CoreGuard-operated v1 for founder passes/editions
  and partner showcases — utility first, speculation last

## Timeline

| Window | Milestone | Gate |
|---|---|---|
| Now – Dec 2026 | Dual-rail settlement switch, per-tenant profiles, CG Points ledger, roadmap page | Built (this release) |
| H1 2027 | Mainnet Ecosystem listing path (developer KYC, listing review), contract audits, testnet Launchpad rehearsal | Pi listing process; audit completion |
| H2 2027 (target) | Cube Energy (CUBE) launch window via official Pi Launchpad; points → engagement-tier distribution published | Pi Launchpad mainnet + project approval |
| Q4 2027 (target) | Founder Merchant NFT drop + marketplace v1 | Snapshot integrity; token live |
| 2028 (exploration) | Token-collateralized merchant credit & SAKK bonds | Legal review per jurisdiction; token live & audited |
| Pi NEXT (conditional) | Prize pledge activates only if announced a winner: 50% financing pool / first partner, 25% platform+contracts under core-team guidance, 25% contributors & integrations | Hackathon outcome (never promised) |

## Pi NEXT hackathon prize pledge (conditional on winning)

If CoreGuard is announced a winner at Pi NEXT, any prize is
allocated **50 / 25 / 25**, published here and on the roadmap page
so the community can hold us to it:

- **50% — financing fund (CoreGuard Global)**: goes to
  **CoreGuard Global** — our organization — as the first financing
  partner for loans and credit (a licensed lending partner), or
  becomes the financing pool itself if no licensed partner
  arrives first. Follow the organization:
  [LinkedIn](https://www.linkedin.com/company/coreguard-global) ·
  [GitHub](https://github.com/coreguard-global). The pool
  funds merchant credit and SAKK-bond collateral under the same
  honesty rules (residual reported, never hidden).
- **25% — platform & contract development under Pi core-team
  guidance**: strengthening the platform, the Soroban escrow and
  the widget rails, with the explicit ambition of becoming a
  supported application within the core Pi Ecosystem under
  core-team supervision.
- **25% — contributors, companies & integrations**: rewards for
  the builders, companies and integration partners who ship with
  us (the same settled-evidence principle as CG Points).

This is a pledge for winners'-announcement day. Winning is never
promised, and no allocation exists until a prize does; if we do
not win, this section simply never activates.

## What could make this not happen (stated plainly)

Pi Launchpad mainnet timing/rules are Pi's to set; Ecosystem listing
is a review, not a right; securities and lending regulation varies by
country and may require restructuring or local partners; the Soroban
escrow deployment awaits Pi core-team review. If any gate fails, the
settlement engine, points ledger, and BNPL product remain fully
functional without a token — the token is an accelerant for merchant
behavior we already reward in product terms, never a precondition.
