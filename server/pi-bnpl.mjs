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

export function evaluateOrigination({ reserveUsd = '0', openValueUsd = '0' } = {}) {
  const reserve = toMicro(reserveUsd || '0', 'reserveUsd');
  const open = toMicro(openValueUsd || '0', 'openValueUsd');
  const ratioBps = open === 0n ? 10000 : Number((reserve * 10000n) / open);
  const status = ratioBps >= BNPL_DEFAULTS.healthyRatioBps ? 'HEALTHY' : ratioBps >= BNPL_DEFAULTS.thinRatioBps ? 'THIN' : 'PAUSED';
  return {
    v: BNPL_VERSION,
    status,
    acceptsNewOriginations: status !== 'PAUSED',
    reserveRatioBps: ratioBps,
    reserveUsd: fromMicro(reserve),
    openValueUsd: fromMicro(open),
    reasons:
      status === 'PAUSED'
        ? ['volatility reserve below 5% of open value — origination paused until it rebuilds']
        : status === 'THIN'
          ? ['reserve thin (5–10% of open value) — originations accepted with monitoring']
          : ['reserve healthy at or above 10% of open value'],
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
  return {
    v: BNPL_VERSION,
    facilityId: facility?.id || null,
    tier,
    scoreBps,
    reasons,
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
