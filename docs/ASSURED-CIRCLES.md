# AssuredCircle — collateral-complete جمعيات (rotating savings)

**Status:** engine built and exercised (`server/assured-circle.mjs`,
`POST /api/circles/shield/plan`, plan attached to every new circle).
Planning/evaluation layer over the existing circles feature; no funds are
disbursed by CoreGuard.

## The honest boundary first

An **unsecured** 100% repayment guarantee is impossible — for anyone, on
any chain, in any jurisdiction. A counterparty can die, disappear behind a
fresh identity, or sit outside every court that matters. Promising
otherwise would be exactly the kind of claim Pi judges rightly discount.

What *is* achievable — and what this design relies on — is removing the
unsecured position entirely. In a collateral-complete circle, a member's
remaining obligations are already inside the circle before their turn pays
out. If they stop paying, the money for every remaining contribution is
already there. That is not a promise that people behave; it is a structure
in which misbehavior has no unsecured surface to act on.

## The math (position economics)

For N members paying installment `c` per round, pot = N·c. After position
`i` receives its turn, its remaining obligations are `(N−i)·c`. Required
lock at that turn:

```
requiredLock(i) = ceil((N−i)·c × lockPct/100)        (default lockPct = 100)
retained(i)     = min(ceil(pot × (100−releaseNowPct)/100), (N−i)·c)
releaseNow(i)   = pot − retained(i)
```

Early positions are *borrowers* (receive first, owe longest) and lock the
most; late positions are *savers* (paid longest) and lock nothing — the
final position has no remaining obligations, so it needs no lock and its
drip retention is zero. Credit is priced in collateral, scaled exactly to
exposure. The existing per-member guarantee deposit (one full share) stays
as the shared first-loss fund; the assured plan adds the per-position lock
and the drip on top.

## Coverage waterfall when a contribution is missed

`slashingPlan` absorbs a miss in a fixed, disclosed order:

1. **Retained drip** — already withheld from the member's own payout.
2. **Guarantor stake** — first-loss, as in the sanad layer.
3. **Member lock** — their remaining-obligations deposit.
4. **Residual** — reported to the stroop, never hidden. With
   `lockPct = 100` and the drip, residual is structurally zero for any
   single-position exposure the plan contemplated; insolvency beyond the
   plan (colluding organizer, escrow compromise) is listed below, not
   wished away.

## Evidence-grade member states

Member obligations reuse the shield doctrine: `CURRENT → GRACE →
UNKNOWN_HOLD / DEFAULT_EVIDENCED`. A/OFFLINE member with missing evidence
is held and followed up; only contradictory evidence past deadline+grace
is treated as evidenced default — and even then the response is coverage
execution (step 1–3 above), not punishment theatre.

## Global by construction

- Amounts are Pi stroops end-to-end (10⁻⁷ units): no FX conversion, no
  float money math, identical formulas in every jurisdiction.
- Late positions require **zero** lock — the members with the least spare
  cash (who typically take late turns in real جمعيات) are not priced out
  by collateral they cannot post; early-turn credit is what costs security.
- Identity is the Pi uid, verified server-side; a fresh identity restarts
  at the back of the queue with its own lock schedule, and settlements
  feed the portable RepaymentShield passport, so reputation — good or
  bad — becomes evidence a borrower carries across apps.

## Residual risks (stated, not hidden)

- **Escrow custody**: locks and stakes settle as Pi payments to the
  platform/treasury wallets; whoever controls those keys controls the
  vault. This is an operational/security responsibility, mitigated by the
  existing key management, not eliminated by math.
- **Platform availability**: Pi Platform/A2U permissions gate real
  disbursement; sandbox behavior is per-process (documented in the shield).
- **Enforceability**: collateral application against a named legal person
  varies by country; the existing country gates and licensed-partner model
  apply unchanged (`docs/FINANCING-LAUNCH-GATES.md`).
- **Collusion / organizer fraud**: multi-member quorums and the existing
  organizer-only round controls bound, but do not abolish, this.

## Novelty note (invention-disclosure style — not a granted patent)

Claimed as novel here: position-scaled lock requirements that make every
turn collateral-complete *at payout time*, combined with drip retention
capped by remaining obligations and an evidence-typed member-state machine
in which absence of evidence can never manufacture a default. No patent
has been filed or granted by this release.

## Verification

- `npm run verify` — **568/568** checks, including the AssuredCircle section
  (plan math per position, lock+guarantor completion, exact shortfall
  refusal, slashing order and honest residual, `UNKNOWN_HOLD`, plan
  validation, HTTP 401 + preview evaluation).
- `npm run verify:assurance` — **97/97** · `npm run verify:postgres` — **36/36**.
