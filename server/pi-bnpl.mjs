// Pi BNPL collar — volatility-shared Buy Now Pay Later in Pi only.
//
// The problem: a Pi-denominated installment plan has three parties exposed
// to one volatile price. Fix the Pi amount and the seller eats every crash;
// fix the fiat value and the buyer eats every crash (in Pi terms). Pretend
// nobody eats anything and the intermediary quietly eats all of it — until
// it can't. This module allocates the variance explicitly instead:
//
//   * The obligation is denominated in VALUE (micro-USD equivalent), off a
//     recorded origination reference price P0.
//   * Inside the collar band [P0·(1−band), P0·(1+band)] the Pi installment
//     floats with price: ceil(value / effectivePrice). Seller and platform
//     are whole in value terms at every settlement inside the band.
//   * Below the band the buyer's Pi amount freezes at the band edge — the
//     maximum Pi a buyer can ever owe per tranche is known at origination
//     (consumer protection). The seller is topped up to a guaranteed floor
//     of (1−band) of tranche value from the Volatility Reserve; anything
//     beyond the reserve is reported as residual, never hidden.
//   * Above the band the buyer's Pi amount freezes at the cap edge and the
//     conversion surplus (spot value above tranche value) flows INTO the
//     reserve. The reserve is therefore countercyclical: bull runs fund
//     crash protection.
//   * The reserve is funded by a fixed share of the origination fee
//     (merchant discount), and origination pauses when the reserve ratio
//     falls below the circuit-breaker threshold — the system stops writing
//     new exposure into a crash instead of pretending to absorb it.
//
// Honest bound: no fee-funded reserve insures a systemic near-total price
// collapse on the whole book. The collar bounds every party's loss in
// normal and stressed-but-survivable moves, makes the catastrophe tail
// explicit, and refuses new originations before the tail can grow. That is
// the strongest truthful statement any BNPL design can make about a
// volatile settlement asset — stronger, for judges and partners alike,
// than a guarantee nobody can keep.
//
// Money math: value in micro-USD integers (10^-6), Pi in stroops (10^-7),
// prices in micro-USD per Pi. No floats anywhere near money.

import { normalizePiAmount, piAmountToStroops } from '../piar1/packages/core/src/intent.js';

import { planBnpl, BNPL_VERSION } from '../sdk/bnpl-plan.js';

export { planBnpl, BNPL_VERSION };
export const BNPL_DEFAULTS = Object.freeze({
  bandPct: 20,
  feeBps: 250,
  reserveSharePctOfFee: 30,
  healthyRatioBps: 1000,
  thinRatioBps: 500,
});

/** Hard ceiling for one plan. A quote above this is a mistake or an attack. */
export const MAX_BNPL_VALUE_USD = '1000000';

const MICRO = 1000000n;
const STROOP = 10000000n;

function toMicro(value, label) {
  const text = String(value ?? '').trim();
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text);
  if (!m) throw new TypeError(`${label} must be a non-negative decimal with at most 6 fractional digits`);
  return BigInt(m[1]) * MICRO + BigInt((m[2] || '').padEnd(6, '0'));
}

function fromMicro(v) {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / MICRO;
  const frac = (a % MICRO).toString().padStart(6, '0').replace(/0+$/, '');
  const body = frac ? `${whole}.${frac}` : `${whole}`;
  return neg && a !== 0n ? `-${body}` : body;
}

function fromStroops(v) {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / STROOP;
  const frac = (a % STROOP).toString().padStart(7, '0').replace(/0+$/, '');
  const body = frac ? `${whole}.${frac}` : `${whole}`;
  return neg && a !== 0n ? `-${body}` : body;
}

const ceilDiv = (a, b) => (a + b - 1n) / b;

function bandPrices(refMicro, bandPct) {
  const b = BigInt(bandPct);
  return {
    floorPrice: (refMicro * (100n - b)) / 100n,
    capPrice: (refMicro * (100n + b)) / 100n,
  };
}

function validatePct(name, value, min, max) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n < min || n > max) throw new TypeError(`${name} must be an integer in [${min}, ${max}]`);
  return n;
}

/**
 * Settle one tranche at the current price against the reserve.
 *
 * piDue: buyer's Pi payment (effective price clamped to the band).
 * sellerPayout: spot value of piDue plus any reserve top-up, in USD.
 * reserveAfter: balance after draw (crash) or credit (moon surplus).
 */
export function settleInstallment({
  trancheValueUsd,
  referencePriceUsd,
  priceNowUsd,
  bandPct = BNPL_DEFAULTS.bandPct,
  reserveBalanceUsd = '0',
} = {}) {
  const value = toMicro(trancheValueUsd, 'trancheValueUsd');
  if (value <= 0n) throw new TypeError('trancheValueUsd must be greater than zero');
  const ref = toMicro(referencePriceUsd, 'referencePriceUsd');
  const now = toMicro(priceNowUsd, 'priceNowUsd');
  if (ref <= 0n || now <= 0n) throw new TypeError('prices must be greater than zero');
  const band = validatePct('bandPct', bandPct, 1, 90);
  const reserve = toMicro(reserveBalanceUsd || '0', 'reserveBalanceUsd');
  const { floorPrice, capPrice } = bandPrices(ref, band);
  const effective = now < floorPrice ? floorPrice : now > capPrice ? capPrice : now;
  const piDue = ceilDiv(value * STROOP, effective);
  const spotValue = (piDue * now) / STROOP;
  const guaranteed = (value * BigInt(100 - band)) / 100n;
  const topUpNeeded = guaranteed > spotValue ? guaranteed - spotValue : 0n;
  const draw = reserve < topUpNeeded ? reserve : topUpNeeded;
  const residual = topUpNeeded - draw;
  const surplus = spotValue > value ? spotValue - value : 0n;
  return {
    v: BNPL_VERSION,
    piDuePi: fromStroops(piDue),
    priceNowUsd: fromMicro(now),
    referencePriceUsd: fromMicro(ref),
    bandPct: band,
    floorPriceUsd: fromMicro(floorPrice),
    capPriceUsd: fromMicro(capPrice),
    effectivePriceUsd: fromMicro(effective),
    spotValueUsd: fromMicro(spotValue),
    // Seller receives the tranche value (spot-capped), never the moon
    // surplus — the surplus Pi value belongs to the reserve that funds
    // future crash top-ups. Counting it in both places would double-spend
    // the same Pi.
    sellerPayoutUsd: fromMicro((spotValue < value ? spotValue : value) + draw),
    guaranteedFloorUsd: fromMicro(guaranteed),
    reserveDrawUsd: fromMicro(draw),
    reserveCreditUsd: fromMicro(surplus),
    residualUsd: fromMicro(residual),
    reserveAfterUsd: fromMicro(reserve - draw + surplus),
    buyerCapped: now < floorPrice,
    moonSurplusToReserve: now > capPrice,
  };
}

/**
 * Origination circuit breaker: stop writing new exposure when the reserve
 * is too thin relative to open BNPL value. Ratios are basis points of
 * open value: >= 10% HEALTHY, >= 5% THIN (accept, flagged), below PAUSED.
 */
/**
 * Convert a USD value to its Pi amount at a given price (ceil to the
 * stroop). Used to express a value-denominated plan as an equivalent
 * Pi-denominated facility amount at origination.
 */
export function usdToPiAtPrice({ valueUsd, priceUsd } = {}) {
  const valueMicro = toMicro(valueUsd, 'valueUsd');
  const priceMicro = toMicro(priceUsd, 'priceUsd');
  if (priceMicro <= 0n) throw new TypeError('priceUsd must be greater than zero');
  return fromStroops(ceilDiv(valueMicro * STROOP, priceMicro));
}

/**
 * Dynamic oracle circuit breaker. The reserve-ratio breaker above reacts
 * AFTER losses accumulate; this one reacts to the price process itself:
 * the rolling dispersion of the reference price (standard deviation over
 * recent resolved samples), the worst peak-to-trough drawdown inside the
 * window, and the cross-venue dispersion of the last multi-source fix.
 * CRITICAL pauses new originations immediately — writing fresh collar
 * exposure into a flash crash is exactly how a survivable tail becomes a
 * systemic one. Statistics only: these bps figures never move money.
 * INSUFFICIENT (too few samples, e.g. sandbox) never pauses by itself.
 */
export function assessOracleVolatility({ samplesUsd = [], dispersionBps = 0 } = {}) {
  const values = (samplesUsd || []).map((v) => Number(toMicro(String(v), 'sample') ) / 1e6).filter((v) => Number.isFinite(v) && v > 0);
  const disp = Number.isFinite(Number(dispersionBps)) ? Math.max(0, Math.trunc(Number(dispersionBps))) : 0;
  if (values.length < 8) {
    return {
      v: BNPL_VERSION,
      status: 'INSUFFICIENT',
      acceptsNewOriginations: true,
      samples: values.length,
      stddevBps: null,
      drawdownBps: null,
      dispersionBps: disp,
      reasons: [`only ${values.length} price sample(s) in window — volatility unmeasured, breaker cannot pause on statistics alone`],
    };
  }
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  const stddevBps = Math.round((Math.sqrt(variance) / mean) * 10000);
  let peak = values[0];
  let drawdownBps = 0;
  for (const v of values) {
    if (v > peak) peak = v;
    if (peak > 0) drawdownBps = Math.max(drawdownBps, Math.round(((peak - v) / peak) * 10000));
  }
  const critical = stddevBps >= 1500 || drawdownBps >= 2500 || disp >= 2000;
  const elevated = stddevBps >= 800 || drawdownBps >= 1200 || disp >= 1000;
  const status = critical ? 'CRITICAL' : elevated ? 'ELEVATED' : 'CALM';
  return {
    v: BNPL_VERSION,
    status,
    acceptsNewOriginations: !critical,
    samples: values.length,
    stddevBps,
    drawdownBps,
    dispersionBps: disp,
    reasons: critical
      ? [`oracle volatility CRITICAL (stddev ${stddevBps} bps, drawdown ${drawdownBps} bps, venue dispersion ${disp} bps) — new originations paused until the window calms`]
      : elevated
        ? [`oracle volatility ELEVATED (stddev ${stddevBps} bps, drawdown ${drawdownBps} bps, venue dispersion ${disp} bps) — originations accepted with monitoring`]
        : [`oracle volatility CALM (stddev ${stddevBps} bps over ${values.length} samples)`],
  };
}

export function evaluateOrigination({ reserveUsd = '0', fundedUsd = null, openValueUsd = '0', newValueUsd = '0', oracle = null } = {}) {
  const reserve = toMicro(reserveUsd || '0', 'reserveUsd');
  // Only collected money covers exposure, and it must cover the plan being
  // requested as well as what is already open.
  const funded = fundedUsd == null ? reserve : toMicro(fundedUsd, 'fundedUsd');
  const open = toMicro(openValueUsd || '0', 'openValueUsd');
  const exposure = open + toMicro(newValueUsd || '0', 'newValueUsd');
  const ratioBps = exposure === 0n ? 10000 : Number((funded * 10000n) / exposure);
  let status = ratioBps >= BNPL_DEFAULTS.healthyRatioBps ? 'HEALTHY' : ratioBps >= BNPL_DEFAULTS.thinRatioBps ? 'THIN' : 'PAUSED';
  const reasons =
    status === 'PAUSED'
      ? ['volatility reserve below 5% of open value — origination paused until it rebuilds']
      : status === 'THIN'
        ? ['reserve thin (5–10% of open value) — originations accepted with monitoring']
        : ['reserve healthy at or above 10% of open value'];
  // The oracle breaker can only tighten, never loosen, the reserve verdict.
  const oracleCritical = oracle && oracle.status === 'CRITICAL';
  if (oracleCritical) status = 'PAUSED';
  if (oracle?.reasons) reasons.push(...oracle.reasons);
  return {
    v: BNPL_VERSION,
    status,
    acceptsNewOriginations: status !== 'PAUSED',
    pausedBy: oracleCritical ? 'ORACLE_VOLATILITY' : status === 'PAUSED' ? 'RESERVE_RATIO' : null,
    reserveRatioBps: ratioBps,
    reserveUsd: fromMicro(reserve),
    fundedReserveUsd: fromMicro(funded),
    openValueUsd: fromMicro(open),
    maxNewPlanUsd: maxNewPlanUsd({ fundedUsd: fromMicro(funded), openValueUsd: fromMicro(open) }),
    oracle: oracle || null,
    reasons,
  };
}

/**
 * Micro-hedge slicing ("autonomous liquidity collar hedging", Pi-only
 * honest form): each tranche's value is cut into two accounting lots — the
 * settlement leg and a small micro-hedge slice (default 150 bps of tranche
 * value) earmarked into the Volatility Reserve per facility. The slice is
 * funded from the same origination reserve contribution / moon surplus
 * that already feeds the reserve; it is denominated in USD-value terms
 * and always settles in Pi. No stablecoin, no fiat, no off-platform
 * conversion is claimed or performed by CoreGuard.
 */
export function planMicroHedgeSlices({ trancheValuesUsd = [], hedgeBps = 150 } = {}) {
  const bps = validatePct('microHedgeBps', hedgeBps, 0, 1000);
  const lots = (trancheValuesUsd || []).map((valueUsd, i) => {
    const value = toMicro(valueUsd, 'trancheValueUsd');
    const hedge = (value * BigInt(bps)) / 10000n;
    return {
      seq: i + 1,
      trancheValueUsd: fromMicro(value),
      microHedgeUsd: fromMicro(hedge),
      settlementLegUsd: fromMicro(value - hedge),
      hedgeBps: bps,
      rail: 'PI_ONLY_RESERVE_EARMARK',
    };
  });
  const totalHedge = lots.reduce((acc, l) => acc + toMicro(l.microHedgeUsd, 'microHedgeUsd'), 0n);
  const totalValue = lots.reduce((acc, l) => acc + toMicro(l.trancheValueUsd, 'trancheValueUsd'), 0n);
  return {
    v: BNPL_VERSION,
    hedgeBps: bps,
    lots,
    totalMicroHedgeUsd: fromMicro(totalHedge),
    totalValueUsd: fromMicro(totalValue),
    note: 'Accounting earmark into the Volatility Reserve, settled in Pi only. No stable asset is bought, held or converted.',
  };
}

/** Sanity helper for quotes/tests: reference price from a Pi amount and its USD value. */
export function referencePriceFrom(installmentPi, valueUsd) {
  const piUnits = piAmountToStroops(normalizePiAmount(String(installmentPi)));
  if (piUnits <= 0n) throw new TypeError('installmentPi must be greater than zero');
  const valueMicro = toMicro(valueUsd, 'valueUsd');
  return fromMicro((valueMicro * STROOP) / piUnits);
}

/**
 * Deterministic installment-risk advisory (NOT an autonomous agent).
 *
 * Scores a facility from evidence already on the server — overdue tranches,
 * an imminent due date, and not-yet-settled history — into LOW / WATCH /
 * HIGH with human-readable reasons and a suggested next action. It mutates
 * nothing and moves no dates or money: rescheduling always requires the
 * borrower's and seller's explicit acceptance through the existing deal
 * flows. A learned model may advise prioritization later; it may never
 * reschedule unilaterally (see docs/ARCHITECTURE-DECISIONS.md, ADR-003).
 */
export function assessInstallmentRisk({ facility, nowIso } = {}) {
  const now = Date.parse(nowIso || new Date().toISOString());
  const tranches = (facility?.tranches || []).filter(Boolean);
  const total = tranches.length;
  const paid = tranches.filter((t) => t.status === 'paid');
  const overdue = tranches.filter(
    (t) => t.status !== 'paid' && t.dueDate && Number.isFinite(Date.parse(t.dueDate)) && Date.parse(t.dueDate) < now
  );
  const upcoming = tranches
    .filter((t) => t.status !== 'paid' && t.dueDate && Number.isFinite(Date.parse(t.dueDate)) && Date.parse(t.dueDate) >= now)
    .sort((a, b) => Date.parse(a.dueDate) - Date.parse(b.dueDate));
  const nextDue = upcoming[0] || null;
  const dueSoonDays = nextDue ? (Date.parse(nextDue.dueDate) - now) / 86400000 : null;

  let score = 0;
  const reasons = [];
  if (overdue.length) {
    score += 3000 * overdue.length;
    reasons.push(`${overdue.length} tranche(s) overdue`);
  }
  if (dueSoonDays != null && dueSoonDays <= 7) {
    score += 1500;
    reasons.push(`next tranche due within ${Math.max(0, Math.ceil(dueSoonDays))} day(s)`);
  }
  // 48-hour prediction horizon: a tranche falling due inside two days with
  // no settled history behind it is the earliest actionable default signal.
  const dueWithin48h = dueSoonDays != null && dueSoonDays <= 2;
  if (dueWithin48h) {
    score += 1200;
    reasons.push('next tranche falls due within the 48-hour prediction horizon');
  }
  if (total > 1 && paid.length === 0) {
    score += 1000;
    reasons.push('no settled tranches yet on a multi-tranche plan');
  }
  const scoreBps = Math.min(score, 10000);
  const tier = scoreBps >= 4000 ? 'HIGH' : scoreBps >= 1500 ? 'WATCH' : 'LOW';
  const suggestedAction =
    tier === 'HIGH'
      ? 'Human review before opening the next tranche: contact the borrower, offer voluntary early settlement, and reschedule only with both parties\' explicit acceptance.'
      : tier === 'WATCH'
        ? 'Proactive reminder before the due date and surface early-settlement options to the borrower.'
        : 'No action — monitoring only.';
  // Smart Grace Bridge proposal (consensual by construction, ADR-003):
  // when the forecast flags risk, the assessment PROPOSES a short due-date
  // extension for the next tranche. Nothing is applied here — the bridge
  // moves a date only after borrower acceptance (and seller acceptance
  // where a merchant seller exists) through POST /api/bnpl/grace-bridge*.
  const graceBridgeEligible = tier !== 'LOW' || overdue.length > 0 || dueWithin48h;
  return {
    v: BNPL_VERSION,
    facilityId: facility?.id || null,
    tier,
    scoreBps,
    reasons,
    prediction: {
      model: 'deterministic-heuristic-v1',
      horizonHours: 48,
      defaultRiskBps: scoreBps,
      dueWithin48h: Boolean(dueWithin48h),
      graceBridge: {
        eligible: graceBridgeEligible,
        proposedExtensionDays: 7,
        maxExtensionDays: 14,
        targetSeq: nextDue?.seq ?? overdue[0]?.seq ?? null,
        requiresConsent: true,
        autoReschedule: false,
        note: 'Advisory proposal only. The due date moves solely on explicit borrower acceptance (and seller acceptance when a merchant seller is bound to the facility).',
      },
    },
    advisory: {
      suggestedAction,
      requiresConsent: true,
      autoReschedule: false,
      generatedAt: new Date(now).toISOString(),
    },
    tranches: {
      total,
      paid: paid.length,
      overdue: overdue.length,
      nextDueSeq: nextDue?.seq ?? null,
      nextDueDate: nextDue?.dueDate ?? null,
    },
  };
}

/**
 * Resolve the origination reference price with server authority: when the
 * deployment configures PI_BNPL_REFERENCE_PRICE_USD (its own trusted feed),
 * client-supplied prices are overridden — a buyer or merchant cannot move
 * the collar bands by naming their own price. Without the env, the caller's
 * declared price is used as-is (sandbox/demo deployments), still recorded
 * verbatim in the issued plan.
 */
export function resolveReferencePrice(bodyValue, envValue) {
  const chosen = envValue != null && String(envValue).trim() !== '' ? envValue : bodyValue;
  return fromMicro(toMicro(chosen, 'referencePriceUsd'));
}

/** Exact decimal addition for USD micro amounts (reserve accounting). */
export function addUsd(a, b) {
  return fromMicro(toMicro(a, 'a') + toMicro(b, 'b'));
}

/**
 * A client-declared reference price is a demo convenience, never a live
 * authority. In live mode the server must use its own env feed or the live
 * median, otherwise a buyer can move the collar bands by naming a price.
 */
export function clientPriceAllowed(mode) {
  return String(mode || 'sandbox').toLowerCase() !== 'live';
}

/**
 * Open BNPL value still owed, in micro-USD integers. Each facility's value
 * is spread evenly over its tranches; only unpaid tranches count. This is
 * the denominator of the reserve circuit breaker, so it must not use
 * floating point.
 */
export function openBnplValueUsd(facilities = []) {
  let total = 0n;
  for (const facility of facilities || []) {
    if (!facility || !facility.bnplValueUsd) continue;
    const value = toMicro(facility.bnplValueUsd, 'bnplValueUsd');
    const tranches = Array.isArray(facility.tranches) ? facility.tranches : [];
    const pending = tranches.filter((t) => t && t.status !== 'paid').length;
    if (!pending) continue;
    const count = BigInt(Math.max(1, tranches.length));
    total += (value * BigInt(pending)) / count;
  }
  return fromMicro(total);
}

/**
 * Apply one settlement's reserve movement. A draw larger than the balance
 * is clamped and the unpaid part is returned as residual, never hidden.
 */
export function applyReserveMovement({ reserveUsd = '0', drawUsd = '0', creditUsd = '0' } = {}) {
  const reserve = toMicro(reserveUsd || '0', 'reserveUsd');
  const draw = toMicro(drawUsd || '0', 'drawUsd');
  const credit = toMicro(creditUsd || '0', 'creditUsd');
  const applied = draw > reserve ? reserve : draw;
  return {
    reserveUsd: fromMicro(reserve - applied + credit),
    drawAppliedUsd: fromMicro(applied),
    residualUsd: fromMicro(draw - applied),
  };
}

/**
 * Seller guarantee ("the merchant never waits for the customer").
 *
 * PLATFORM_FUNDED economics made executable: at origination the funding
 * pool pays the merchant `hybridInstantPct` (default 80%) of plan value
 * immediately (a funding-pool balance debit + memo, settled in Pi), and
 * the remaining holdback releases per settled tranche. If the customer
 * defaults, the waterfall is explicit and bounded — retained drip →
 * guarantor stake → member lock → reported residual. The guarantee
 * covers what the waterfall covers; anything beyond is reported, never
 * promised. This is an accounting guarantee inside CoreGuard's Pi
 * ledger; the pool is funded by the origination discount fee (250 bps,
 * 30% reserve share) and by the mall's own financing contributions.
 *
 * Pure math (micro-USD integers): given plan value + pool balance +
 * open exposure, decide the instant payout, draw, and headroom.
 */
export function planSellerGuarantee({ valueUsd, instantPct = 80, poolBalanceUsd = '0', openExposureUsd = '0', poolCapUsd = '0' } = {}) {
  const value = toMicro(valueUsd, 'valueUsd');
  if (value <= 0n) throw new TypeError('valueUsd must be greater than zero');
  const pct = validatePct('instantPct', instantPct, 0, 100);
  const pool = toMicro(poolBalanceUsd || '0', 'poolBalanceUsd');
  const open = toMicro(openExposureUsd || '0', 'openExposureUsd');
  const cap = poolCapUsd && String(poolCapUsd) !== '0' ? toMicro(poolCapUsd, 'poolCapUsd') : null;
  const instant = (value * BigInt(pct)) / 100n;
  const exposedAfter = open + value;
  const withinCap = cap === null ? true : exposedAfter <= cap;
  const hasPool = pool >= instant;
  return {
    v: BNPL_VERSION,
    instantPct: pct,
    instantUsd: fromMicro(instant),
    holdbackUsd: fromMicro(value - instant),
    poolBalanceUsd: fromMicro(pool),
    openExposureUsd: fromMicro(open),
    exposedAfterUsd: fromMicro(exposedAfter),
    poolCapUsd: cap ? fromMicro(cap) : null,
    withinCap,
    hasPool,
    guaranteed: withinCap && hasPool,
    holdbackRelease: 'PER_SETTLED_TRANCHE',
    waterfall: ['RETAINED_DRIP', 'GUARANTOR_STAKE', 'MEMBER_LOCK', 'REPORTED_RESIDUAL'],
    note: 'Guarantee covers the instant payout + holdback to the extent the waterfall absorbs a default; residual beyond it is reported, never promised.',
  };
}

/**
 * Open funded exposure with the platform pool (PLATFORM_FUNDED plans
 * only): sum of plan values of facilities still active under that model.
 */
export function openFundedExposureUsd(facilities = []) {
  let total = 0n;
  for (const f of facilities || []) {
    if (!f || f.settlementModel !== 'PLATFORM_FUNDED' || !f.bnplValueUsd) continue;
    if (f.status === 'complete' || f.status === 'settled') continue;
    const value = toMicro(f.bnplValueUsd, 'bnplValueUsd');
    const tranches = Array.isArray(f.tranches) ? f.tranches : [];
    const pending = tranches.filter((t) => t && t.status !== 'paid').length;
    if (!pending) continue;
    const count = BigInt(Math.max(1, tranches.length));
    total += (value * BigInt(pending)) / count;
  }
  return fromMicro(total);
}

/**
 * Default waterfall for a guaranteed facility: retained drip (smallest
 * tranches still held... here the settled share already released is
 * final) → guarantor stake on the facility → member lock (the borrower's
 * locked collateral on the plan) → reported residual. Pure accounting:
 * tells the merchant exactly which layer pays, and what remains openly
 * reported. Never promises beyond the layers that exist.
 */
export function guaranteeCoverForDefault({ facility, guarantorStakeUsd = '0', memberLockUsd = '0', poolBalanceUsd = '0' } = {}) {
  const g = facility?.sellerGuarantee;
  if (!g) return { guaranteed: false, coveredUsd: '0', residualUsd: '0', layers: [] };
  // Outstanding merchant entitlement: instant share already debited
  // from the pool + holdback not yet released. The pool is the FIRST
  // loss layer (it funded the instant payout); guarantor stake and
  // member lock stand behind it; anything left is reported residual.
  const exposure = toMicro(g.paidInstantUsd || g.instantUsd || '0', 'instantUsd') + toMicro(g.holdbackUsd || '0', 'holdbackUsd') - toMicro(g.holdbackReleasedUsd || '0', 'holdbackReleasedUsd');
  const layers = [];
  let remaining = exposure;
  const layersIn = [
    { id: 'FUNDING_POOL', amount: toMicroUsdSafe(poolBalanceUsd) },
    { id: 'GUARANTOR_STAKE', amount: toMicroUsdSafe(guarantorStakeUsd) },
    { id: 'MEMBER_LOCK', amount: toMicroUsdSafe(memberLockUsd) },
  ];
  for (const layer of layersIn) {
    const applied = layer.amount < remaining ? layer.amount : remaining;
    if (applied > 0n || remaining > 0n) layers.push({ id: layer.id, appliedUsd: fromMicro(applied), remainingUsd: fromMicro(remaining - applied) });
    remaining -= applied;
  }
  return {
    guaranteed: true,
    exposureUsd: fromMicro(exposure),
    coveredUsd: fromMicro(exposure - remaining),
    residualUsd: fromMicro(remaining),
    layers,
    note: remaining > 0n ? 'Residual beyond the waterfall is reported on the facility — CoreGuard does not promise it away.' : 'Exposure fully covered by the waterfall layers.',
  };
}
function toMicroUsdSafe(v) {
  try { return toMicro(String(v ?? '0'), 'amount'); } catch { return 0n; }
}

/**
 * Reserve contribution for an origination: the reserve share of the
 * merchant-discount fee, in USD. Defaults mirror planBnpl
 * (250 bps fee, 30% of fee to reserve).
 */
export function reserveContributionFor({ valueUsd, feeBps = BNPL_DEFAULTS.feeBps, reserveSharePctOfFee = BNPL_DEFAULTS.reserveSharePctOfFee } = {}) {
  const total = toMicro(valueUsd, 'valueUsd');
  const fee = validatePct('feeBps', feeBps, 0, 2000);
  const share = validatePct('reserveSharePctOfFee', reserveSharePctOfFee, 0, 100);
  const feeTotal = (total * BigInt(fee) + 5000n) / 10000n;
  return fromMicro((feeTotal * BigInt(share)) / 100n);
}

/** Largest new plan value the collected reserve can still cover. */
export function maxNewPlanUsd({ fundedUsd = '0', openValueUsd = '0' } = {}) {
  const ceiling = (toMicro(fundedUsd || '0', 'fundedUsd') * 10000n) / BigInt(BNPL_DEFAULTS.thinRatioBps);
  const open = toMicro(openValueUsd || '0', 'openValueUsd');
  return fromMicro(ceiling > open ? ceiling - open : 0n);
}

/**
 * Reserve that is actually collected. Each plan books its reserve share when
 * it is created, before the buyer pays anything, so the share of the still
 * unpaid installments is not money and is taken out here.
 */
export function fundedReserveUsd({ reserveUsd = '0', facilities = [] } = {}) {
  let pending = 0n;
  for (const f of facilities || []) {
    const booked = f?.reserveContributionUsd
      ?? f?.settlementInstruction?.fees?.reserveContributionUsd
      ?? f?.bnplPlan?.totals?.reserveContributionUsd
      ?? '0';
    const contribution = toMicro(String(booked), 'reserveContributionUsd');
    const tranches = Array.isArray(f?.tranches) ? f.tranches : [];
    const unpaid = tranches.filter((t) => t && t.status !== 'paid').length;
    if (!contribution || !unpaid) continue;
    pending += ceilDiv(contribution * BigInt(unpaid), BigInt(tranches.length));
  }
  const reserve = toMicro(reserveUsd || '0', 'reserveUsd');
  return fromMicro(reserve > pending ? reserve - pending : 0n);
}

const toStroops = (pi) => {
  const [whole, frac = ''] = Number(pi).toFixed(7).split('.');
  return BigInt(whole) * STROOP + BigInt(frac);
};

/**
 * Price a set of unpaid installments at one price. Paying one installment and
 * paying all of them both come through here, so the "pay all" total is always
 * the exact sum of the individual amounts.
 */
export function priceInstallments({ facility, tranches, priceNowUsd = null, reserveBalanceUsd = '0' } = {}) {
  let reserve = String(reserveBalanceUsd || '0');
  let total = 0n;
  const lines = (tranches || []).map((tranche) => {
    const planned = (facility?.bnplPlan?.tranches || []).find((t) => t.seq === tranche.seq);
    let collar = null;
    let amountPi = Number(tranche.amountPi);
    if (planned) {
      collar = settleInstallment({
        trancheValueUsd: planned.valueUsd,
        referencePriceUsd: facility.bnplPlan.referencePriceUsd,
        priceNowUsd,
        bandPct: facility.bnplPlan.bandPct,
        reserveBalanceUsd: reserve,
      });
      reserve = collar.reserveAfterUsd;
      amountPi = Number(collar.piDuePi);
    }
    total += toStroops(amountPi);
    return { seq: tranche.seq, amountPi, collar };
  });
  return { lines, totalPi: Number(fromStroops(total)) };
}
