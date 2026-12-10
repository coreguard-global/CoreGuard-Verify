# v0.45.12 — RepaymentShield: seven-layer anti-evasion financing engine

A new financing layer on top of the existing facilities/sanads stack,
built on the same evidence primitives (settled receipts, sealed headers,
root seals). Honest framing throughout: no system guarantees 100%
repayment; this compresses expected loss by stacking barriers tied to
evidence.

## What's new

- **`server/repayment-shield.mjs`** — pure, deterministic engine:
  - `computeShieldTerms`: evidence-based limit
    `min(tierCap, 50 + 25 × settledTranches)`, fee
    `max(200, 800 − 50 × onTimeStreak)` bps, utilization-driven intercept
    share, 20% first-loss coverage with exact shortfall, freeze on overdue.
  - `allocateWaterfall`: revenue-intercept split in integer stroops —
    debt service first (ceiling division), remainder releasable, split
    always sums exactly to the verified sale.
  - `evaluateShieldState`: `CURRENT / GRACE / UNKNOWN_HOLD /
    DEFAULT_EVIDENCED` — UNKNOWN or missing evidence can never become a
    default declaration.
  - `buildRepaymentPassport` / `verifyRepaymentPassport`: a signed
    `cg-pi-receipt/2` over the settlement history whose aggregates
    (count, on-time streak, total settled) a verifier recomputes;
    spot-auditable via the root seal; portable across apps with no
    central registry.
- **`POST /api/finance/shield/passport`** — issues the caller's passport
  from server-side settled tranches/installments only (never client
  supplied history), with shield terms for an optional requested amount.
  No settled history → `422 NO_SETTLED_HISTORY`, not an empty credential.
- **`docs/REPAYMENT-SHIELD.md`** — the seven layers, the transparent
  pricing formulas, the evasion analysis per layer, and an
  invention-disclosure-style novelty note (no patent filed or granted).

## Verification

- `npm run verify` — **557/557** checks (+18 shield checks).
- `npm run verify:assurance` — **97/97**.
- `npm run verify:postgres` — **36/36**.
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

No 100% repayment guarantee, no disbursement by CoreGuard (licensed
partner lends), no automatic in-path waterfall application (the allocation
engine is the integration point), no granted patent, no `VERIFIED = SAFE`.
