# The Pi ecosystem playbook — ValU-grade services, Pi-native rails

**Positioning:** the financial-services layer of the Pi Network ecosystem,
built the CoreGuard way: every product below settles in Pi, every claim is
recomputable from sealed evidence, and no product promises what a
jurisdiction or a balance sheet cannot deliver. Inspired by the *feature
categories* of leading regional BNPL/fintech suites (ValU and peers); this
is an independent product with its own brand, cryptography, and rules —
no affiliation with, or endorsement by, any of them.

**Brand names:** SANAD · SAKK · SOUQ · HADIA · SALAF · QARD · ZAYN · TARIQ ·
NAMAA · MIZAN · DAWRA — the naming system, with roots and status per name,
lives in `docs/BRAND-ECOSYSTEM.md` and is presented bilingually on the
homepage.

## Service parity map

Statuses use the repository's literal scale: **BUILT** (code + executed
tests today), **PARTIAL** (core exists, partner/regulatory piece pending),
**ROADMAP** (designed, not built). Nothing commercial is claimed beyond
the code.

| category (ValU-style) | Pi-native equivalent here | status |
| --- | --- | --- |
| BNPL across thousands of stores, long tenors (**U**) | Storefront + facility tranches + sanad installments, limits from settled receipts, tenors of 7/30-day schedules today | **PARTIAL** — long-tenor (to 60 months) schedules ride on the licensed lending partner |
| Cards: prepaid + bank-issued credit card (**Cards**) | Pi balance is the card: prepaid behaviour via subscriptions/wallet flows; a co-branded card is a partner-bank program | **ROADMAP** (partner-issued by necessity) |
| Marketplace + instant cashback (**Shop'IT**) | CoreGuard Store (items, plans, digital unlock) + consumer rebate engine funded from settlement fees (`rebateBps` by tier) | **BUILT** core |
| Gift cards (**Flip**) | Digital store items delivered by verified unlock — a gift-card equivalent with receipt-grade provenance | **BUILT** |
| Invoice → cash (**Sha2labaz**) | Invoice-backed advances: settled-receipt history drives shield limits, waterfall intercepts verified revenue toward the advance | **PARTIAL** (disbursement by licensed partner) |
| Personal loans (**Loans**) | Purpose facilities + shield terms (transparent fee/limit formulas) | **PARTIAL** (partner disburses) |
| Luxury financing (**Ulter**) | High-value purposes (study/vehicle) with 20% collateral + guarantor rules; luxury goods via store | **PARTIAL** |
| Auto financing (**Shift**) | Vehicle-purpose facilities with guarantor+collateral; dealer network is a partner program | **PARTIAL** |
| Invest: money fund + trading (**Invest**) | Savings circles (AssuredCircle), subscriptions; a Pi money-market/trading product requires a regulated partner | **ROADMAP** (circles **BUILT**) |
| Business: SME platform, payroll, salary card, benefits (**Business**) | Partner program, exports/KPI, A2U disbursements for payroll-scale payouts, mandates for bounded agent spending | **PARTIAL** |

Underneath all of it sit the layers the incumbent stacks don't have:
`ALLOW/BLOCK/UNKNOWN` authorization, sealed receipts with Merkle inclusion
and root seals, durable nonce/idempotency, independent replay, and the
seven-layer RepaymentShield. A ValU-grade frontend on CoreGuard rails is
strictly more provable: every purchase, installment, and settlement
carries its own verifiable evidence.

**Buy Now, Pay Later (the installment engine):** value-denominated
tranches inside a ±20% volatility collar around the origination price —
buyer Pi capped at the band edge, merchant floored at (1−band) of value
from a fee-funded Volatility Reserve, moon surpluses credited back to
that reserve, and origination circuit-breaker below a 5% reserve ratio.
Any merchant/app/company on any chain can plug in by settling in Pi.
Full mechanism: `docs/PI-BNPL.md`.

## The Pi-only settlement doctrine (and why partners will ask for Pi)

- **One rail.** The platform settles partners in Pi. Full stop. There is
  no fiat leg to negotiate, hedge, or reconcile at any tier.
- **Private conversion.** What a partner does with Pi afterwards — hold,
  spend, or convert through their own arrangements — is their private
  off-platform choice. The settlement instruction records their preference
  as a label only (`payoutPreference`); CoreGuard never holds or promises
  another currency (`server/partner-settlement.mjs`).
- **Pull, don't push.** Partner economics improve *because* volume is in
  Pi: fees step down across community → growth → anchor tiers
  (250 → 180 → 120 bps base, loyalty floor 80 bps), consumer rebate rises
  (50 → 200+ bps), and settlement cadence improves to priority at anchor.
  A merchant who routes volume through Pi literally lowers their own fee
  and raises their customers' cashback — the incentive gradient points at
  Pi from both sides of the counter.
- **The demand loop.** Consumer cashback (funded from the fee pool) →
  buyers prefer Pi-accepting stores → merchants compete to accept Pi →
  volume tiers unlock cheaper settlement → rebates grow. Marketing
  becomes arithmetic: every receipt a partner earns in Pi is also a
  receipt that proves them to the next lender, the next circle, the next
  passport check.

## Global rollout, honestly sequenced

The community is worldwide; financial regulation is not. Expansion follows
the repository's existing country gates and licensed-partner model
(`docs/FINANCING-LAUNCH-GATES.md`): documentation and non-custodial
tooling (store, circles planning, passports, verification) can be global
immediately; **disbursement** happens country-by-country through licensed
partners, in waves, with local counsel. Amounts are Pi stroops everywhere,
so no FX layer ever enters the formulas; ISO country codes already gate
sanad activation.

Wave 0 (today): Pi-native store, BNPL-documentation facilities, sanads,
assured circles, subscriptions, partner settlement quotes — sandbox-proven,
testnet-live.
Wave 1 (per-country partners): long-tenor BNPL, invoice advances, auto
financing with dealer networks.
Wave 2 (regulated partners): co-branded cards, money-market/investment
products, payroll at scale.

The Pi currency mark and its launch path (launchpad → launch platform →
mainnet gate) are recorded in `docs/COIN-ROADMAP.md`.

## Verification

- `npm run verify` — **575/575** checks, including the partner-settlement
  section (tier thresholds, loyalty floor, Pi-only instruction math,
  refusal of invalid preferences/zero amounts, HTTP quote gates).
- `npm run verify:assurance` — **97/97** · `npm run verify:postgres` — **36/36**.

## What this does not claim

No affiliation with ValU or any named suite; no lending license anywhere;
no disbursement by CoreGuard; no 100% repayment guarantee; no fiat rail;
no granted patent. Feature parity is a roadmap with shipped cores, stated
row by row above.
