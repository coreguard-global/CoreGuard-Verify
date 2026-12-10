# RepaymentShield — seven-layer anti-evasion financing

**Status:** engine built and exercised (`server/repayment-shield.mjs`,
`POST /api/finance/shield/passport`). Indicative terms only: no funds are
disbursed by CoreGuard, and financing — where offered — comes from a
licensed partner in the borrower's jurisdiction.

## The honest premise

No system on Earth guarantees 100% repayment, and anyone who promises that
is selling something. RepaymentShield does not promise it either. It makes
evasion *structurally expensive* by stacking seven independent barriers,
each tied to sealed evidence rather than to declarations. Expected loss is
compressed toward the smallest achievable bound; it is never claimed to be
zero.

| layer | mechanism | where |
| --- | --- | --- |
| L1 Identity | Pi session verified server-side via `/v2/me` | existing auth |
| L2 Evidence-based origination | limits derive only from **settled receipts** — declared income counts for nothing | `computeProfile`, shield terms |
| L3 Progressive tranches | the next tranche opens only after the previous settles verified; limits grow deterministically per settled tranche (capped per tier) | facility tranche lock + `computeShieldTerms` |
| L4 Revenue-intercept waterfall | a deterministic share of every verified sale is applied to outstanding debt before the remainder is releasable: debt service = min(outstanding, ⌈sale × interceptBps / 10000⌉), integer stroops, exact split | `allocateWaterfall` |
| L5 Guarantor first-loss | required coverage = 20% of the request; above 500 Pi a guarantor stake must cover it or eligibility blocks with the exact shortfall named | `computeShieldTerms`, sanad stakes |
| L6 Evidence-grade default | `CURRENT → GRACE → UNKNOWN_HOLD / DEFAULT_EVIDENCED`. UNKNOWN or missing evidence can **never** become a default declaration; only contradictory evidence past deadline+grace can | `evaluateShieldState` |
| L7 Portable passport | the borrower's settlement history as a signed `cg-pi-receipt/2` whose aggregates a verifier recomputes; spot-auditable via the root seal; verifiable offline by any lender in any app, with no central registry | `buildRepaymentPassport`, `verifyRepaymentPassport` |

## Why evasion gets hard

- **Hide income?** Your limit is computed from settled receipts. No
  verified revenue, no growth — invisibility costs you credit capacity.
- **Skip a tranche?** The next one never opens, the shield freezes new
  terms while anything is overdue, and the passport records the settled
  history exactly as it happened.
- **Spend the sale proceeds first?** The waterfall takes debt service off
  the top of every verified sale; the borrower only ever controls the
  releasable remainder.
- **Disappear to another app?** The passport is portable evidence: sealed
  steps, recomputed aggregates, root-seal spot audit, offline checks with
  the published issuer key. A fresh identity starts again at the starter
  limit (50 Pi) — reputation must be re-earned, and it cannot be borrowed
  from someone else's history because the subject binds the borrower uid.
- **Claim confusion?** L6 makes the system's own uncertainty explicit:
  missing evidence freezes and follows up; it never accuses.

## Transparent pricing (no black box)

All formulas live in `computeShieldTerms` and are identical everywhere:

- **Limit**: `min(tierCap, 50 + 25 × settledTranches)` Pi, tiers
  starter ≤300 / settled ≤2000 / trusted ≤10000.
- **Fee**: `max(200, 800 − 50 × onTimeStreak)` bps; overdue resets to base
  and freezes eligibility.
- **Intercept**: standby 1000 bps with no balance; otherwise
  `min(4000, 1500 + utilizationBps/4)` — the share rises with utilization,
  so large open balances are serviced faster, automatically.
- **Coverage**: 20% of the request must be covered by guarantor stake once
  the request exceeds 500 Pi; the shortfall is reported to the stroop.

Same inputs, same outputs, in every jurisdiction. Country gating already
in the sanad layer (ISO codes, local-counsel rules) applies unchanged;
amounts are Pi-denominated stroops everywhere, so no FX conversion enters
any formula.

## The passport in detail

`POST /api/finance/shield/passport` assembles the caller's *settled*
facility tranches and sanad installments from the server's own records
(never from client-supplied history), then issues a passport:

- steps = one sealed step per settlement (`receiptId`, amount, on-time flag);
- subject = `{kind: 'repayment-passport', borrowerUid, settledCount,
  onTimeStreak, totalSettledPi, outstandingPi}` inside the sealed header;
- `verifyRepaymentPassport` requires receipt `VALID` **and** every
  aggregate equal to its recomputation from the sealed steps;
- spot-audit any subset of settlements against the root seal in
  O(k log n) — a lender can sample-check a stranger's passport before
  trusting the aggregates, offline.

A borrower with no settled history gets `422 NO_SETTLED_HISTORY`, not an
empty credential: a passport with no evidence would be exactly the kind of
cheap claim this architecture exists to replace.

## Novelty note (invention disclosure style — not a granted patent)

The combination claimed as novel here is: (a) revenue-intercept waterfall
percentages driven by *verified-receipt* utilization rather than declared
cash flow, (b) default determination that is evidence-typed
(`UNKNOWN_HOLD` vs `DEFAULT_EVIDENCED`) so absence of proof can never
manufacture a default, and (c) a portable, aggregate-recomputed,
spot-auditable repayment passport that needs no registry. No patent has
been filed or granted by this release; this file is a technical disclosure
in the repository's existing patent-pack style (`docs/PATENT-*.md`).

## Verification

- `npm run verify` — **557/557** checks, including the RepaymentShield
  section (terms growth/caps/floor, freeze, coverage shortfall, exact
  waterfall splits incl. one-stroop ceiling, all four shield states,
  passport valid/tampered/spot-audit/empty-history, HTTP 401/422 gates).
- `npm run verify:assurance` — **97/97** · `npm run verify:postgres` — **36/36**.

## What this does not claim

- No 100% repayment guarantee — by design and by honesty.
- No disbursement: CoreGuard records evidence and computes terms; a
  licensed partner lends.
- The waterfall preview/engine is pure; automatic application inside the
  live settlement path is a deployment decision for the lending partner's
  integration, using exactly this allocation function.
- Sandbox settlement is per-process; live settlement state is the Pi
  Platform API's.
