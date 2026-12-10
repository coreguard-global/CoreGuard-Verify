// AssuredCircle — collateral-complete rotating savings (جمعية) planning.
//
// The honest core of this module: an *unsecured* promise to guarantee 100%
// repayment is impossible — no protocol, court, or smart contract can
// extract funds from a counterparty who has none, under an identity they
// can abandon, in a jurisdiction that may not enforce the claim. What IS
// achievable, and what this engine computes, is a structure with **no
// unsecured position at all**: before a member's turn pays out, their
// remaining obligations for the rest of the cycle are already inside the
// circle — locked by their own deposit, by a guarantor's stake, or retained
// from the payout itself (the drip). If they then stop paying, the money
// for every remaining contribution is already there. Default becomes
// administratively boring instead of financially fatal.
//
// Position economics (the fairness insight): in a جمعية the early positions
// are borrowers (they receive before they finish paying) and the late
// positions are savers (they pay first, receive last). Required lock scales
// with *remaining obligations after this turn*, so position 1 locks the
// most and the final position locks zero — credit is priced in collateral,
// not in trust. The drip retention covers the first slice of any miss
// before guarantor or lock are touched.
//
// This module is pure planning/evaluation math over the existing circles
// feature (guarantee deposits, rounds, covers). It moves no funds; the
// settlement/cover routes and the licensed-partner gates remain the
// enforcement path. Amounts are integer stroops (10^-7 Pi) throughout.

import { normalizePiAmount, piAmountToStroops } from '../piar1/packages/core/src/intent.js';
import { evaluateShieldState } from './repayment-shield.mjs';

export { evaluateShieldState };
export const ASSURED_CIRCLE_VERSION = 'cg-assured-circle/1';
export const CIRCLE_DEFAULTS = Object.freeze({ lockPct: 100, releaseNowPct: 70 });

const units = (amount) => piAmountToStroops(normalizePiAmount(String(amount)));

function fromUnits(value) {
  const negative = value < 0n;
  const v = negative ? -value : value;
  const whole = v / 10000000n;
  const fraction = (v % 10000000n).toString().padStart(7, '0').replace(/0+$/, '');
  const body = fraction ? `${whole}.${fraction}` : `${whole}`;
  return negative && v !== 0n ? `-${body}` : body;
}

function pctOf(amountUnits, pct) {
  return (amountUnits * BigInt(pct) + 99n) / 100n;
}

function validatePct(name, value, min, max) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n < min || n > max) throw new TypeError(`${name} must be an integer in [${min}, ${max}]`);
  return n;
}

/**
 * Plan a collateral-complete circle.
 *
 * For position i (1-based) of N with installment c: pot = N·c,
 * remaining obligations after the turn = (N−i)·c,
 * requiredLock = ceil(remaining × lockPct/100),
 * retained = min(ceil(pot × (100−releaseNowPct)/100), remaining)
 * (the drip withheld from the payout; zero for the final position, which
 * owes nothing after its turn), releaseNow = pot − retained.
 */
export function planCircle({ memberCount, installmentPi, lockPct = CIRCLE_DEFAULTS.lockPct, releaseNowPct = CIRCLE_DEFAULTS.releaseNowPct } = {}) {
  const n = Math.trunc(Number(memberCount));
  if (!Number.isFinite(n) || n < 2 || n > 50) throw new TypeError('memberCount must be an integer in [2, 50]');
  const lock = validatePct('lockPct', lockPct, 0, 200);
  const releaseNow = validatePct('releaseNowPct', releaseNowPct, 0, 100);
  const c = units(installmentPi);
  if (c <= 0n) throw new TypeError('installmentPi must be greater than zero');
  const pot = c * BigInt(n);
  const turns = [];
  for (let i = 1; i <= n; i += 1) {
    const remaining = BigInt(n - i) * c;
    const requiredLock = pctOf(remaining, lock);
    const retainedRaw = pctOf(pot, 100 - releaseNow);
    const retained = retainedRaw < remaining ? retainedRaw : remaining;
    turns.push({
      position: i,
      payoutPi: fromUnits(pot),
      releaseNowPi: fromUnits(pot - retained),
      retainedPi: fromUnits(retained),
      remainingObligationsPi: fromUnits(remaining),
      requiredLockPi: fromUnits(requiredLock),
      totalSecurityPi: fromUnits(requiredLock + retained),
    });
  }
  return {
    v: ASSURED_CIRCLE_VERSION,
    memberCount: n,
    installmentPi: fromUnits(c),
    potPi: fromUnits(pot),
    lockPct: lock,
    releaseNowPct: releaseNow,
    turns,
    disclosures: [
      'Collateral-complete by construction: no position pays out against an unsecured promise.',
      'Residual risks remain — escrow custody, platform availability, and cross-border enforceability via a licensed partner.',
      'Indicative planning only; no funds are disbursed by CoreGuard.',
    ],
  };
}

/**
 * Is one member's turn collateral-complete?
 * Coverage order for the *requirement*: member lock first, then guarantor
 * stake. The drip retention is withheld from the payout itself, so it is
 * not part of the external coverage requirement.
 */
export function evaluateTurn({ plan, position, lockedPi = '0', guarantorStakePi = '0' } = {}) {
  if (!plan || !Array.isArray(plan.turns)) throw new TypeError('evaluateTurn requires a plan from planCircle');
  const pos = Math.trunc(Number(position));
  const turn = plan.turns[pos - 1];
  if (!turn || pos < 1) throw new TypeError(`position ${position} is outside the plan`);
  const required = units(turn.requiredLockPi);
  const locked = units(lockedPi || '0');
  const stake = units(guarantorStakePi || '0');
  const fromLock = locked < required ? locked : required;
  const afterLock = required - fromLock;
  const fromGuarantor = stake < afterLock ? stake : afterLock;
  const shortfall = afterLock - fromGuarantor;
  const eligible = shortfall === 0n;
  return {
    v: ASSURED_CIRCLE_VERSION,
    position: pos,
    eligible,
    payoutPi: turn.payoutPi,
    releaseNowPi: turn.releaseNowPi,
    retainedPi: turn.retainedPi,
    requiredLockPi: turn.requiredLockPi,
    lockedPi: fromUnits(locked),
    guarantorStakePi: fromUnits(stake),
    coveredByGuarantorPi: fromUnits(fromGuarantor),
    shortfallPi: fromUnits(shortfall),
    reasons: eligible
      ? [`position ${pos} is collateral-complete before payout`]
      : [`shortfall ${fromUnits(shortfall)} Pi: lock ${fromUnits(locked)} + guarantor ${fromUnits(stake)} < required ${turn.requiredLockPi}`],
  };
}

/**
 * Order in which a missed amount is covered: retained drip first (already
 * withheld), then guarantor stake (first-loss), then the member's lock;
 * whatever remains is the true residual exposure — reported, never hidden.
 */
export function slashingPlan({ missedPi, retainedPi = '0', guarantorStakePi = '0', lockedPi = '0' } = {}) {
  let remaining = units(missedPi);
  if (remaining < 0n) throw new TypeError('missedPi must not be negative');
  const take = (available) => {
    const from = available < remaining ? available : remaining;
    remaining -= from;
    return from;
  };
  const fromRetained = take(units(retainedPi || '0'));
  const fromGuarantor = take(units(guarantorStakePi || '0'));
  const fromLock = take(units(lockedPi || '0'));
  return {
    v: ASSURED_CIRCLE_VERSION,
    missedPi: fromUnits(units(missedPi)),
    fromRetainedPi: fromUnits(fromRetained),
    fromGuarantorPi: fromUnits(fromGuarantor),
    fromLockPi: fromUnits(fromLock),
    residualPi: fromUnits(remaining),
    covered: remaining === 0n,
  };
}

/** Member obligation state — same evidence doctrine as the shield (L6). */
export function evaluateMemberObligation(args) {
  return evaluateShieldState(args);
}
