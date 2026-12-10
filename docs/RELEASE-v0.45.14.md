# v0.45.14 — partner Pi settlement engine + Pi-ecosystem service parity

Positions the product as the Pi Network ecosystem's financial-services
layer — ValU-grade categories (BNPL, cards, marketplace cashback, gift
cards, invoice advances, loans, luxury/auto financing, investing, business
payroll), rebuilt natively on Pi rails with sealed evidence underneath.
Independent product; no affiliation with ValU or any named suite.

## What's new

- **`server/partner-settlement.mjs`** — the Pi-only partner settlement
  engine:
  - Tiers by *settled Pi volume* (server-derived, never declared):
    community 250 bps → growth 180 bps → anchor 120 bps base fee,
    loyalty discount to an 80 bps floor, consumer rebate 50 → 200+ bps,
    cadence scheduled → priority.
  - Settlement instructions always leave the platform in **Pi**
    (`currency: 'PI'` enforced in code). The partner's
    `payoutPreference` (e.g. EGP/USD/hold-Pi) is recorded as a private
    off-platform label only — conversion happens outside CoreGuard, on
    the partner's own arrangements.
  - Exact integer-stroop math: fee rounds half-up, rebate floors, net =
    gross − fee, always.
- **`POST /api/partners/settle/quote`** — session-gated quote endpoint;
  volume and reliability come from the caller's settled receipts via
  `computeProfile`, never from the request body. Documented in OpenAPI.
- **`docs/PI-ECOSYSTEM.md`** — the service-by-service parity map against
  leading regional suites (BUILT / PARTIAL / ROADMAP per row, honestly),
  the Pi-only settlement doctrine and demand loop, and the global rollout
  waves under existing country gates and licensed-partner disbursement.

## Why partners will pull toward Pi

Fees fall as Pi volume rises, cadence improves at anchor tier, and the
consumer rebate (funded from the fee pool) makes buyers prefer
Pi-accepting stores — merchants compete to accept Pi because Pi is where
their discount, their customers, and their repayment passport already are.

## Verification

- `npm run verify` — **575/575** checks (+7 partner-settlement checks).
- `npm run verify:assurance` — **97/97**.
- `npm run verify:postgres` — **36/36**.
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

No affiliation with ValU; no lending license or disbursement by CoreGuard
(licensed partners per jurisdiction, existing country gates unchanged);
no fiat rail; no 100% repayment guarantee; no granted patent; cards and
investment products are partner-dependent roadmap rows, stated as such.
