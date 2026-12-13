# Registering the BNPL subscription service (Developer Portal runbook)

The BNPL plan's interim rail runs on Pi's on-chain **Subscription
service**. The platform already has two entitlement services
registered on testnet (don't confuse them with the BNPL rail —
different purpose, see below). This runbook registers the
*per-plan BNPL* service family so buyers pre-approve an allowance
envelope per plan.

## Already registered (platform entitlement tiers — not BNPL)

| Service | ID | Price | Trial | Approval |
|---|---|---|---|---|
| CoreGuard Verify Pro | 588 | 5 Test-Pi / month | 14 days | 1 period |
| CoreGuard Verify Sprint | 590 | 2.5 Test-Pi / week | 7 days | 4 periods |

These gate paid *platform features* (attestation issuance) via the
server entitlement check (`server/subscription.mjs`). They are not
the BNPL tranche rail and must not be reused for it.

## Register a BNPL service (owner action in Developer Portal)

1. Developers Portal → your app → **Subscription Services** →
   **Register New Service** (submits an on-chain registration tx;
   the app wallet signs and pays the network fee).
2. **Merchant Wallet**: the app wallet shown (must match the
   `GA3RG…FCPEQ` wallet already on the registered services).
3. **Service Name**: one service **per plan shape**, e.g.
   `CoreGuard BNPL — 4 monthly installments` (name them by
   cadence + count so buyers see exactly what they approve).
4. **Price (Test-Pi per billing period)**: plan values vary per
   purchase (e.g. a $40 plan ≠ a $400 plan), so the per-plan
   envelope is NOT a fixed-price portal service. Two honest
   options:
   - **Per-merchant fixed-price services** (for stores with fixed
     installment amounts): register the store's tranche amount.
   - **Per-plan dynamic allowance** (current design): the
     subscription service carries the buyer's pre-approved
     *envelope* (exact sum of remaining tranches, computed by
     `planBnplSubscriptionRail`); each pull is for one tranche's
     exact amount. Register one BNPL service shell and bind the
     envelope at origination — the portal price then represents
     the standard tranche size you choose for the shell
     (e.g. every plan's first tranche), and amounts above it are
     covered by multiple periods you schedule server-side.
   Pick per merchant at onboarding; record the chosen `serviceId`
   on the facility (`subscriptionServiceId`) so receipts and the
   passport name the exact service used.
5. **Billing Cadence**: Monthly for 30-day plans, Weekly for
   7-day plans (portal has no biweekly option).
6. **Free Trial**: 0 days for BNPL (a trial period on a credit
   product just delays first payment; the product's free part is
   the quote/preview).
7. **Approval Length**: set to the plan's tranche count (e.g. 4
   periods for a 4-installment plan) — the buyer approves exactly
   that many pulls, never more.
8. Submit → note the **Service ID** → store it in
   `docs/DEVELOPERS-LISTING.md` and pass it at facility creation.

## Runtime flow (interim, until the Soroban escrow deploys)

1. Facility originates (existing paths) → server attaches
   `subscriptionRail` envelope: `approvalAmountPi` (exact sum of
   remaining tranches), cadence, per-tranche pull schedule.
2. Buyer pre-approves that envelope once via the official Pi SDK
   subscription service in Pi Browser (native consent; never
   mimicked). The service can never pull beyond the envelope.
3. At each due date the tranche pull executes against the
   allowance through the existing server-side Pi payment paths;
   settlement seals a receipt and marks the tranche paid (same
   completion hooks as manual payment, including early-settle
   payoff marking all covered tranches).
4. Revocation/shortfall past grace = evidenced default: shield
   freeze + passport record, exactly as manual misses. The rail
   never hides it.
5. When the dedicated escrow (`contracts/pi-bnpl-escrow`) deploys
   after core-team review, new plans originate there and this
   interim envelope retires plan-by-plan; existing plans finish
   on whichever rail they started.
