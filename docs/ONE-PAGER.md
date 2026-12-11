# CoreGuard BNPL — one page for partners and investors

**Buy now, pay later in Pi. One checkout, verified at every step.**

CoreGuard adds installments to any Pi checkout with one snippet. The buyer
pays in Pi over time. The seller is designed to be paid at origination by a
licensed lending partner. Every step is sealed in a receipt anyone can verify.

## The problem

Pi is volatile, so one plan creates three exposures. The buyer owes Pi and a
crash can multiply the cost. The seller expects value and a Pi-fixed plan can
pay far less. The platform earns a fee on a plan whose economics can invert.

Most BNPL products hide this in a fixed rate, a subsidy, or a promise nobody
can keep. Repayment history stays off the merchant's books, so good records
do not travel and bad ones do not follow the borrower. Lending is regulated.

## The solution

1. **Price the plan in value.** USD-equivalent value, anchored at a recorded
   reference price, repaid in equal tranches.
2. **Share volatility with a collar.** Inside a 20% band the Pi amount
   floats. Below the floor the buyer's Pi is capped at the maximum shown at
   signing, and the reserve tops the seller up. Above the cap the buyer pays
   less Pi; the seller still gets full value.
3. **Let the partner lend; prove the rest.** Licensing and disbursement sit
   with the partner. CoreGuard computes, records and verifies.

Partners add the card with one snippet: white-label, English and Arabic, no
keys in the widget.

## How evasion is prevented

No system can guarantee repayment. CoreGuard makes evasion expensive.

| barrier | effect |
| --- | --- |
| **Complete lock** | No new plan while anything is overdue. |
| **Revenue intercept** | A fixed share of every verified sale pays the debt first. |
| **Guarantor first loss** | A named guarantor covers the first loss before the platform. |
| **Freeze and passport** | Overdue terms freeze; a portable, receipt-backed record travels offline. |

Limits grow only from settled receipts. Missing evidence freezes the account;
it never becomes a default. Any residual is reported, and origination pauses
when the reserve is thin. A systemic collapse can still leave a loss. We state
that bound instead of promising zero risk.

## Market

We size the market from the bottom up:

**active Pi-accepting merchants × average order value × attach rate × take
rate.**

We publish no top-down total addressable market. No third-party figure for Pi
commerce is audited. The model will use partner data from the first live
checkouts.

The segments are Pi-native commerce, merchants outside Pi that want Pi demand
without Pi volatility, and buyers who need to spread a purchase. The first
market is one partner, one checkout and a measured record.

## Build status

Testnet prototype. No mainnet, audit, revenue, customer, partner or funding
claim.

| area | state |
| --- | --- |
| Quote engine | Built. Server quotes and widget previews share one plan function. |
| Widget | `1.3.0`. White-label name, colour, logo. English and Arabic. |
| Repayment shield | Seven layers, evidence-typed defaults, portable passport, freeze rules. |
| On-chain rail | Soroban escrow for the same collar. Repository reports 8/8 unit tests and a 38,420-byte WASM build. |
| Verification | 620 end-to-end, 134 smoke, 94 UI/i18n and 18 SDK tests pass on this build. |
| Standards | PiRC3 and the reference contract are in review (PiRC#416, SmartContracts#19). Not approved. |
| Not built | Mainnet, lending licence, disbursement, audited contracts, production key custody. |

CoreGuard does not lend or hold customer Pi. A licensed partner disburses. The
app runs on testnet and labels itself `SANDBOX` without Pi credentials.

## What we ask

- **Partners:** one checkout, one market, one measured pilot.
- **Investors:** fund the audit, licensing and engineering for a regulated
  pilot.
- **Pi Core Team:** review the standard and the widget.

Pilot metrics: attach rate, on-time repayment, residual loss, time to quote
and dispute rate. We will publish the method and the result, bad parts too.

**Links:** `/bnpl.html` · `docs/PI-BNPL.md` · `docs/REPAYMENT-SHIELD.md` ·
`contracts/pi-bnpl-escrow`

*This page states what is built and what is not. It is not an offer of
securities, credit or investment advice.*
