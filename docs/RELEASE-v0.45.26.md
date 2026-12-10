# v0.45.26 — BNPL checkout deep-link, grouped installments, owner-only admin

Completes the Buy Now, Pay Later distribution loop:

## Choose anywhere, confirm inside CoreGuard

The embeddable widget's CTA now deep-links the customer's chosen plan
into the app (`?bnpl=1&amountUsd=…&tranches=…&referencePriceUsd=…`).
Inside Pi Browser — after the branded sign-in gate and the official Pi
SDK authorization (native Pi consent dialog) — Sanad shows a branded
confirmation card with the server-issued plan (tranche count and values,
per-tranche Pi bounds, fee, credit line with its rationale). Confirming
creates the facility record through the existing server-side path; every
settlement then closes with sealed receipts. The widget itself never
collects credentials or payments.

## My installments, grouped by plan

`GET /api/bnpl/mine` now also returns `groups`: each facility/sanad on
its own with count, outstanding balance and next due date — a Pioneer
paying many places sees each plan separately, and every flat installment
beside it.

## Credit-line rationale on every quote

`/api/bnpl/quote` now returns `creditLine` (from `computeShieldTerms`
over the caller's settled-evidence profile): the limit, tier, fee and
intercept that apply to *this* Pioneer and why — limits grow with settled
history, freeze on overdue obligations, and differ per person by
construction. The widget/merchant copy can quote the same numbers the
server will enforce.

## Owner administration (`eslamheshamX` only)

- `GET /api/admin/overview` — session-gated, then restricted to the
  configured owner Pi username (`CG_ADMIN_USERNAME`, default
  `eslamheshamX`), verified from the server-side Pi session. Everyone
  else gets a flat 403 with no metrics. Sandbox sessions normalize the
  `sandbox_` prefix before comparison.
- **Admin tab** in the header appears only when the verified session
  username matches; `/admin.html` shows known Pioneers (distinct
  usernames across settled evidence/promises), installment plan count
  and total value, total outstanding, and per-person outstanding
  balances for reconciliation. Signed-out visitors see a sign-in prompt;
  signed-in non-owners see the restricted notice and no data.
- README carries the dashboard and the widget embed snippet at the top.

## Verification

- `npm run verify` — **601/601** checks (+5: deep-link guard, grouped
  schedule, admin 401/403/owner-200).
- `npm run check:p5` — **94/94** (coverage 229/229) ·
  `npm run smoke` — **134/134**.

## What this release does not claim

The admin overview counts Pioneers *in evidence* (receipts, sanads,
facilities, circles) — it is not a signup registry export. Disbursement
remains with licensed lending partners; installments settle in Pi only;
no 100% repayment guarantee; no `VERIFIED = SAFE`.
