// RepaymentShield — seven-layer anti-evasion financing engine.
//
// Honest premise first: no system on Earth guarantees 100% repayment, and
// anyone who promises that is selling something. What a system *can* do is
// compress expected loss toward zero by stacking independent barriers, each
// tied to evidence rather than promises:
//
//   L1  Identity: a Pi session verified server-side (existing auth).
//   L2  Origination from evidence: limits derive from *settled receipts*
//       only — never from declared income.
//   L3  Progressive tranches: the next tranche opens only after the previous
//       one settles verified (existing facility lock).
//   L4  Revenue intercept waterfall (NEW): a deterministic share of every
//       verified sale is applied to outstanding debt before the remainder
//       is releasable. Evasion now requires hiding revenue from the very
//       ledger that proves your creditworthiness.
//   L5  Guarantor first-loss coverage (existing sanad stakes): the required
//       coverage is computed here (20% of the requested amount) and any
//       shortfall blocks eligibility until it is covered.
//   L6  Evidence-grade default determination (NEW): states are CURRENT /
//       GRACE / UNKNOWN_HOLD / DEFAULT_EVIDENCED. UNKNOWN or missing
//       evidence can never become a default declaration — only
//       contradictory evidence past deadline+grace can.
//   L7  Portable repayment passport (NEW): a signed cg-pi-receipt/2 over the
//       settlement history whose aggregates a verifier recomputes. The
//       borrower carries it between apps; any lender can check it offline
//       (and spot-audit sampled settlements via the root seal) with no
//       central registry and no phone-home.
//
// Money math is integer stroops (10^-7 Pi) end to end — no floats anywhere
// near a repayment decision. Pricing is a transparent formula (below), not
// a black-box score: same inputs, same outputs, in every jurisdiction.

import { canonical } from './canonical.mjs';
import { normalizePiAmount, piAmountToStroops } from '../piar1/packages/core/src/intent.js';
import { buildReceipt, sha256hex, verifyReceipt } from './receipts.mjs';

export const SHIELD_VERSION = 'cg-repayment-shield/1';

export const SHIELD_CONFIG = Object.freeze({
  starterLimitPi: '50',
  growthPerSettledPi: '25',
  tierCapsPi: Object.freeze({ starter: '300', settled: '2000', trusted: '10000' }),
  feeBaseBps: 800,
  feeFloorBps: 200,
  feeStepBpsPerOnTime: 50,
  interceptBaseBps: 1500,
  interceptMaxBps: 4000,
  interceptStandbyBps: 1000,
  graceDays: 7,
  firstLossPct: 20,
  guarantorThresholdPi: '500',
  coverageThresholdPi: '100',
});

const units = (amount) => piAmountToStroops(normalizePiAmount(String(amount)));

function fromUnits(value) {
  const negative = value < 0n;
  const v = negative ? -value : value;
  const whole = v / 10000000n;
  const fraction = (v % 10000000n).toString().padStart(7, '0').replace(/0+$/, '');
  const body = fraction ? `${whole}.${fraction}` : `${whole}`;
  return negative && v !== 0n ? `-${body}` : body;
}

/** Sum decimal Pi amounts exactly (integer stroops). */
export function sumPiAmounts(amounts) {
  let total = 0n;
  for (const amount of amounts || []) total += units(amount);
  return fromUnits(total);
}

function nonNegativeInt(value) {
  const n = Math.trunc(Number(value || 0));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Deterministic shield terms for a borrower.
 *
 * feeBps falls with the on-time streak (bounded, transparent), the limit
 * grows with settled tranches up to the tier cap, the intercept share rises
 * with utilization, and first-loss coverage (20% of the request) must be
 * covered by guarantor stake once the request passes the coverage
 * threshold — the same thresholds the sanad/facility routes already use.
 */
export function computeShieldTerms({
  settledTranches = 0,
  onTimeStreak = 0,
  overdue = false,
  outstandingPi = '0',
  requestedPi = null,
  guarantorStakePi = '0',
} = {}) {
  const settled = nonNegativeInt(settledTranches);
  const streak = nonNegativeInt(onTimeStreak);
  const tier = settled >= 8 ? 'trusted' : settled >= 3 ? 'settled' : 'starter';
  const grown = units(SHIELD_CONFIG.starterLimitPi) + BigInt(settled) * units(SHIELD_CONFIG.growthPerSettledPi);
  const cap = units(SHIELD_CONFIG.tierCapsPi[tier]);
  const limitUnits = grown < cap ? grown : cap;

  const feeBps = overdue
    ? SHIELD_CONFIG.feeBaseBps
    : Math.max(SHIELD_CONFIG.feeFloorBps, SHIELD_CONFIG.feeBaseBps - streak * SHIELD_CONFIG.feeStepBpsPerOnTime);

  const outstandingUnits = units(outstandingPi || '0');
  let interceptBps;
  if (outstandingUnits === 0n) {
    interceptBps = SHIELD_CONFIG.interceptStandbyBps;
  } else if (limitUnits === 0n) {
    interceptBps = SHIELD_CONFIG.interceptMaxBps;
  } else {
    const utilBps = (outstandingUnits * 10000n) / limitUnits;
    const computed = SHIELD_CONFIG.interceptBaseBps + Number(utilBps / 4n);
    interceptBps = Math.min(SHIELD_CONFIG.interceptMaxBps, computed);
  }

  const requestedUnits = requestedPi == null ? null : units(requestedPi);
  const requiredCoverage =
    requestedUnits == null ? 0n : (requestedUnits * BigInt(SHIELD_CONFIG.firstLossPct) + 99n) / 100n;
  const stakeUnits = units(guarantorStakePi || '0');
  const shortfall = requiredCoverage > stakeUnits ? requiredCoverage - stakeUnits : 0n;
  const guarantorRequired = requestedUnits != null && requestedUnits > units(SHIELD_CONFIG.guarantorThresholdPi);

  const reasons = [];
  if (overdue) reasons.push('an existing obligation is overdue — the shield is frozen until it settles');
  if (requestedUnits != null && requestedUnits > limitUnits) {
    reasons.push(`requested amount exceeds the evidence-based limit (${fromUnits(limitUnits)} Pi at ${tier} tier)`);
  }
  if (guarantorRequired && shortfall > 0n) {
    reasons.push(`first-loss coverage shortfall: ${fromUnits(shortfall)} Pi of guarantor stake still required`);
  }

  return {
    v: SHIELD_VERSION,
    eligible: reasons.length === 0,
    frozen: !!overdue,
    tier,
    limitPi: fromUnits(limitUnits),
    feeBps,
    interceptBps,
    guarantorRequired,
    requiredCoveragePi: fromUnits(requiredCoverage),
    guarantorStakePi: fromUnits(stakeUnits),
    shortfallPi: fromUnits(shortfall),
    reasons,
    disclosures: [
      'Indicative shield terms only — not a credit approval; no funds are disbursed by CoreGuard.',
      'Financing, where offered, is provided by a licensed partner in the borrower\'s jurisdiction.',
      'No system guarantees repayment; the shield reduces expected loss, it does not eliminate it.',
    ],
  };
}

/**
 * Revenue-intercept waterfall for one verified sale.
 *
 * debtService = min(outstanding, ceil(sale * interceptBps / 10000)) — the
 * ceiling division means even tiny sales contribute at least one stroop of
 * debt service while a balance is open. The split always sums exactly to
 * the sale amount; amounts are decimal strings, math is integer stroops.
 */
export function allocateWaterfall({ saleAmountPi, outstandingPi, interceptBps } = {}) {
  const sale = units(saleAmountPi);
  const outstanding = units(outstandingPi || '0');
  const bps = Math.trunc(Number(interceptBps));
  if (!Number.isFinite(bps) || bps < 0 || bps > 10000) throw new TypeError('interceptBps must be an integer in [0, 10000]');
  const raw = (sale * BigInt(bps) + 9999n) / 10000n;
  const service = raw < outstanding ? raw : outstanding;
  return {
    v: SHIELD_VERSION,
    salePi: fromUnits(sale),
    debtServicePi: fromUnits(service),
    releasablePi: fromUnits(sale - service),
    outstandingAfterPi: fromUnits(outstanding - service),
  };
}

/**
 * Evidence-grade facility state. UNKNOWN (or missing) evidence past the
 * grace window yields UNKNOWN_HOLD — the obligation is frozen and followed
 * up, never declared defaulted on absence of proof. Only contradictory
 * evidence (verdict BLOCK) past deadline+grace yields DEFAULT_EVIDENCED.
 */
export function evaluateShieldState({ dueDate, graceDays = SHIELD_CONFIG.graceDays, settled = false, lastEvidenceVerdict = null, now = new Date() } = {}) {
  if (settled) return { v: SHIELD_VERSION, state: 'CURRENT', settled: true, reasons: ['settlement verified'] };
  const due = Date.parse(dueDate || '');
  if (!Number.isFinite(due)) throw new TypeError('evaluateShieldState requires a valid dueDate');
  const t = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(t)) throw new TypeError('evaluateShieldState requires a valid now');
  const graceEnd = due + nonNegativeInt(graceDays) * 86400000;
  if (t <= due) return { v: SHIELD_VERSION, state: 'CURRENT', settled: false, reasons: ['before the settlement deadline'] };
  if (t <= graceEnd) {
    return { v: SHIELD_VERSION, state: 'GRACE', settled: false, reasons: ['past deadline, inside the grace window — follow up, do not penalize yet'] };
  }
  if (lastEvidenceVerdict === 'BLOCK') {
    return {
      v: SHIELD_VERSION,
      state: 'DEFAULT_EVIDENCED',
      settled: false,
      reasons: ['deadline and grace passed with contradictory settlement evidence'],
    };
  }
  return {
    v: SHIELD_VERSION,
    state: 'UNKNOWN_HOLD',
    settled: false,
    reasons: ['deadline and grace passed but truth cannot be established — reconciliation required, default NOT declared'],
  };
}

function aggregatesFor(steps) {
  const settlements = steps.filter((s) => s.kind === 'settlement');
  let total = 0n;
  for (const step of settlements) total += units(step.payload.amountPi);
  let streak = 0;
  for (let i = settlements.length - 1; i >= 0; i -= 1) {
    if (settlements[i].payload.onTime === true) streak += 1;
    else break;
  }
  return { settledCount: settlements.length, onTimeStreak: streak, totalSettledPi: fromUnits(total) };
}

/**
 * Build a portable repayment passport: a signed v2 receipt whose steps are
 * the verified settlements and whose subject carries the aggregates a
 * verifier recomputes. Offline-verifiable and spot-auditable (root seal)
 * with no central registry. At least one verified settlement is required —
 * a passport with no history would be a claim without evidence.
 */
export function buildRepaymentPassport({
  borrowerUid,
  borrowerUsername,
  settlements,
  outstandingPi = '0',
  key,
  signer,
  network = 'testnet',
  mode = 'sandbox',
} = {}) {
  if (typeof borrowerUid !== 'string' || !borrowerUid) throw new TypeError('borrowerUid is required');
  if (!Array.isArray(settlements) || !settlements.length) {
    throw new TypeError('a repayment passport requires at least one verified settlement');
  }
  const sorted = [...settlements].sort((a, b) => Date.parse(a.settledAt) - Date.parse(b.settledAt));
  const steps = sorted.map((entry, index) => {
    if (!Number.isFinite(Date.parse(entry.settledAt || ''))) throw new TypeError(`settlement ${index + 1} has no valid settledAt`);
    return {
      kind: 'settlement',
      at: entry.settledAt,
      payload: {
        receiptId: String(entry.receiptId || `settlement-${index + 1}`),
        amountPi: normalizePiAmount(String(entry.amountPi)),
        onTime: entry.onTime === true,
      },
    };
  });
  const aggregates = aggregatesFor(steps);
  const outstanding = normalizePiAmount(String(outstandingPi || '0'));
  const subject = {
    receiptId:
      'passport_' +
      sha256hex(canonical({ borrowerUid, ids: steps.map((s) => s.payload.receiptId), outstandingPi: outstanding })).slice(0, 24),
    kind: 'repayment-passport',
    borrowerUid,
    borrowerUsername: String(borrowerUsername || ''),
    settledCount: aggregates.settledCount,
    onTimeStreak: aggregates.onTimeStreak,
    totalSettledPi: aggregates.totalSettledPi,
    outstandingPi: outstanding,
  };
  const checks = [
    { id: 'settled-count', label: 'Settled obligations counted from sealed steps', pass: true, detail: `${aggregates.settledCount}` },
    { id: 'on-time-streak', label: 'Trailing on-time settlement streak', pass: true, detail: `${aggregates.onTimeStreak}` },
    { id: 'total-settled', label: 'Total settled amount summed in stroops', pass: true, detail: `${aggregates.totalSettledPi} Pi` },
  ];
  const receipt = buildReceipt({
    key,
    signer,
    subject,
    steps,
    checks,
    verdict: 'ALLOW',
    reason: 'passport aggregates recomputed from sealed settlement steps',
    network,
    mode,
  });
  return {
    ...receipt,
    passport: {
      v: SHIELD_VERSION,
      borrowerUid,
      borrowerUsername: subject.borrowerUsername,
      settledCount: aggregates.settledCount,
      onTimeStreak: aggregates.onTimeStreak,
      totalSettledPi: aggregates.totalSettledPi,
      outstandingPi: outstanding,
    },
  };
}

/**
 * Verify a passport: the underlying receipt must be VALID *and* every
 * aggregate on the subject must equal the recomputation from the sealed
 * steps. Editing the claimed history breaks one or the other.
 */
export function verifyRepaymentPassport(passport, opts = {}) {
  const base = verifyReceipt(passport, opts);
  if (base.status !== 'VALID') return { ...base, passportOk: false, aggregates: null };
  let aggregates;
  try {
    aggregates = aggregatesFor(passport.steps || []);
  } catch {
    return { ...base, passportOk: false, aggregates: null };
  }
  const subject = passport.subject || {};
  const coherent =
    subject.kind === 'repayment-passport' &&
    subject.settledCount === aggregates.settledCount &&
    subject.onTimeStreak === aggregates.onTimeStreak &&
    subject.totalSettledPi === aggregates.totalSettledPi &&
    passport.passport?.settledCount === aggregates.settledCount &&
    passport.passport?.onTimeStreak === aggregates.onTimeStreak &&
    passport.passport?.totalSettledPi === aggregates.totalSettledPi;
  return { ...base, passportOk: coherent, aggregates };
}
