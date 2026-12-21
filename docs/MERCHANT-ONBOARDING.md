# Merchant onboarding — sell in installments, Pi only

Plain version. No manual IOU ("sanad") is involved in BNPL sales: plans
appear automatically for the customer and for the bound seller.

## The three setup choices (one time, in Merchant hub → store setup)

1. **Store ID** — your slug inside the mall/app (`my-store`). This is how
   every plan names you.
2. **Pi wallet address** — the `G…` address settlements arrive at.
   Settlement inside CoreGuard is **Pi only** (Pi Network rule): a Pi
   wallet is therefore required to receive. Creating one is a one-time
   step in the Pi Wallet; no wallet passphrase ever enters CoreGuard.
3. **How you are paid** — one of two models:
   - *Most money upfront* (`PLATFORM_FUNDED`, default): about 80% at
     sale, the rest as installments settle.
   - *Tranche by tranche* (`MERCHANT_FUNDED`): you receive each
     installment as the customer pays it.

## Seller guarantee (PLATFORM_FUNDED)

With *Most money upfront*, a funding pool (visible in the Merchant
hub, owner-credited, capped) pays ~80% of every sale the moment the
customer confirms — the merchant never chases the customer. The
remaining holdback releases per settled tranche. If a customer
defaults, the published waterfall applies in order: guarantor stake →
member lock → remainder reported openly on the facility
(`GET /api/bnpl/guarantee/:facilityId`). The guarantee is bounded by
the pool and the waterfall; nothing beyond them is promised. For a
mall, the owner sets the pool cap once; each tenant still chooses its
own model, and tenants without a profile inherit the mall default
(`merchantId: __default__`).

Signing in uses Pi sign-in — from Pi Browser, or from any normal browser
via Pi Sign-in OAuth. A merchant with no Pi account yet creates one
first (free, in the Pi app); there is no email/password path, by Pi's
authentication rules.

## Putting the card on your store/app/website

After saving setup, embed the widget (`mountBnpl` with your
`merchantId`, see the integration guide). The card needs no Pi Browser
on your side. Your customer taps it, lands on CoreGuard, signs in with
Pi, and confirms. The server re-issues the plan at the official
reference price and creates the facility with your settlement profile
frozen into it — automatically.

## Where you follow the money

- **My installments → Owed to me**: every customer grouped by place,
  what settled, what is outstanding, next due date. This is the same
  live data (`GET /api/bnpl/mine`), updated as each tranche settles.
- **Merchant hub → Settlement receipts**: the sealed instruction per
  plan with the per-tranche collar ledger (rate used, reserve top-up,
  surplus, seller payout).
- Each settled tranche pays out in Pi per your model above, to the
  wallet in your setup.

## Merchants who do not accept crypto today

The customer still pays CoreGuard installments **in Pi only** — that
rail never changes. What you receive is governed by your frozen
settlement instruction. If your commercial arrangement settles outside
Pi (cash, another asset, another chain), that execution happens between
you and your licensed settlement partner, outside CoreGuard, and is
recorded as an acknowledgement against the instruction. CoreGuard
itself never holds, converts or moves non-Pi value.
