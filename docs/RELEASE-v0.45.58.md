# v0.45.58 — BNPL interim subscription rail envelope (every facility) + portal registration runbook

Until the dedicated Soroban escrow deploys (core-team review),
BNPL plans now carry an explicit **interim subscription-rail
envelope** riding Pi's on-chain Subscription service:

- Every facility created through the finance/BNPL paths carries
  `subscriptionRail` (`cg-bnpl-subscription/1`, planned by
  `planBnplSubscriptionRail`): the buyer's pre-approved allowance
  bound as the **exact sum of remaining tranches** (the service
  can never pull beyond it), cadence from the plan interval
  (monthly/weekly), service id/name when provided at origination,
  and one scheduled pull per remaining tranche with due dates.
- `POST /api/bnpl/subscription-rail` re-reads the envelope
  (borrower-only; strangers get 403, unknown facilities 404) —
  the same envelope is exposed in OpenAPI.
- Honest interim semantics, disclosed in every envelope:
  pulls execute through the existing Pi payment paths under the
  assurance layer with sealed receipts; the buyer *can* revoke
  the allowance in the Pi model — revocation past grace is
  recorded as evidenced default, freezes the shield, and travels
  in the passport. CoreGuard never holds the pre-approved funds.
- The platform's own entitlement tiers (Pro ID 588 — 5 Test-Pi/
  month, 14-day trial; Sprint ID 590 — 2.5 Test-Pi/week, 7-day
  trial) are unchanged and explicitly distinguished: they gate
  paid platform features, not installments.

`docs/PI-BNPL-SUBSCRIPTION-REGISTRATION.md` is the owner runbook
for registering BNPL service(s) in the Developer Portal (merchant
wallet, naming by cadence+count, price/approval-length semantics
for fixed-price vs per-plan-envelope shapes, cadence, zero trial
for credit products), and `docs/PI-BNPL.md` documents the interim
rail and its retirement plan (escrow replaces it plan-by-plan on
deployment).

Verification: `verify` 661/661 (+1: envelope bound math, 4 monthly
pulls, borrower-only read) · `check:p5` 274/274 · `smoke` 156/156
· `verify:postgres` 36/36 · sdk tests 19/19 · `check:llms` current.
Registering a BNPL service in the Portal (an on-chain transaction
signed by the app wallet) remains the owner's one action; the
server side is ready for the resulting service IDs today.
