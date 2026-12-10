# v0.45.13 — AssuredCircle: collateral-complete جمعيات (no unsecured position)

New planning engine for rotating savings circles, layered on the existing
circles feature (guarantee deposits, rounds, covers) without changing its
flows.

## What's new

- **`server/assured-circle.mjs`** — pure integer-stroop planning math:
  - `planCircle`: position-scaled requirements. After position *i* of *N*
    receives pot `N·c`, remaining obligations are `(N−i)·c`;
    `requiredLock = ceil(remaining × lockPct/100)` (default 100%) and a
    drip `retained = min(ceil(pot × (100−releaseNowPct)/100), remaining)`
    is withheld from the payout. Early positions (borrowers) lock the
    most; the final position (saver) locks zero and releases in full.
  - `evaluateTurn`: lock + guarantor stake must complete the requirement
    before payout; shortfall is named to the stroop.
  - `slashingPlan`: a miss is absorbed retained-drip → guarantor →
    member lock → honestly reported residual.
  - `evaluateMemberObligation`: delegates to the shield's evidence-grade
    states — UNKNOWN evidence is held, never defaulted.
- **Circle creation** now attaches the `assuredPlan` (additive field;
  existing flows unchanged).
- **`POST /api/circles/shield/plan`** — session-gated preview/evaluation
  endpoint (422 on invalid parameters), documented in OpenAPI.
- **`docs/ASSURED-CIRCLES.md`** — the construction, its fairness logic
  (late/saver positions post no lock), residual risks stated plainly
  (escrow custody, platform availability, cross-border enforceability),
  and an invention-disclosure-style novelty note.

## The honesty boundary (unchanged, now sharper)

An unsecured 100% repayment guarantee is impossible for anyone, anywhere.
Collateral-complete circles don't promise behavior — they remove the
unsecured surface: obligations are inside the circle before each payout.
Residual risks are enumerated in the doc, not wished away.

## Verification

- `npm run verify` — **568/568** checks (+11 AssuredCircle checks).
- `npm run verify:assurance` — **97/97**.
- `npm run verify:postgres` — **36/36**.
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

No 100% repayment guarantee on unsecured credit, no disbursement by
CoreGuard, no granted patent, no deployed Soroban contract, no ZK system,
no `VERIFIED = SAFE`.
