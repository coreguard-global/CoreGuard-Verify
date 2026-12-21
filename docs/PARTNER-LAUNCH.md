# Partner launch — founding program, guarantee and growth

## The offer (first partner: mall.salla-shop.com)

- **Founding partners 1–5: zero platform fees forever.** The slot is
  stamped on the settlement profile at creation (`partnerSlot`,
  `partnerTier: FOUNDING`) and quoted in every payout preview as
  `fees.feeWaived: true`. It never expires and never reprices.
- **From partner 6:** standard rail economics — merchant-funded engine
  fee tiers (100 → 75 → 50 bps by settled volume) or the
  platform-funded merchant discount (250 bps, 30% to the Volatility
  Reserve). Passive revenue scales with settled volume, in Pi.
- **80% at sale** (`PLATFORM_FUNDED`, default): the funding pool pays
  the merchant the instant share at origination; the customer then
  owes the pool. Holdback releases per settled tranche.
- **Onboarding is one-time and in-page:** Store ID, Pi wallet, model —
  then the BNPL card snippet (`mountBnpl` with `merchantId`) in the
  checkout. Every tenant in a mall decides its own model; tenants
  without a profile inherit the mall default (`__default__`).

## Why merchants cannot simply copy it

- **Sealed economics:** every plan freezes a digest-sealed settlement
  instruction (model, fees, payout, collar) — verifiable offline.
- **Collar + reserve:** price moves are shared by formula; the
  Volatility Reserve funds crash top-ups countercyclically (moon
  surplus in, crash draw out), with a published residual, never a
  hidden one.
- **Evasion economics:** overdue borrowers lose trust level
  immediately (limits freeze), guarantor stakes and member locks sit
  behind every facility, and settled history travels as a portable
  passport. Delaying or dodging is expensive and visible.
- **Multi-venue price authority:** reference price is a live median
  of OKX/MEXC/Gate/Kraken with outlier rejection; no merchant app can
  name its own price.
- **Post-quantum attestations:** plans and receipts are sealed with
  Ed25519 + ML-DSA-65 (plans) — third parties verify without trusting
  the presenter.

## Growth loop

Merchants who accept installments earn CG Points from settled volume
(1 pt/$1 merchant-funded, 0.1 platform-funded) — computed live from
evidence, designed to map to the Pi Launchpad engagement score at
mainnet launch. Customers who settle on time raise their trust level
and limits. The partner wall + founding slots create the race:
merchants press their mall/app to add the card, and the dashboard
shows the rush live.

## Operations

- Owner dashboard (`/admin`, owner username only): registered
  Pioneers, plans, outstanding, revenue settled/accrued, founding
  slots used/left, partner table, CG Points — all computed live from
  sealed evidence on every request.
- Both lanes run on permanent, separate Neon Postgres (free tier);
  see `docs/OPERATIONS.md`.
- Any product or service can be installment-financed in Pi only,
  through the same widget → CoreGuard → facility path.
