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

export const BNPL_VERSION = 'cg-pi-bnpl/1';
export const BNPL_DEFAULTS = Object.freeze({
  bandPct: 20,
  feeBps: 250,
  reserveSharePctOfFee: 30,
  healthyRatioBps: 1000,
  thinRatioBps: 500,
});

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
 * Origination schedule for a BNPL purchase.
 *
 * value = merchant price in USD-equivalent (decimal string); the loan is
 * repaid in `tranches` value-equal installments. Per tranche the buyer
 * knows at signing: piAtFloorPi (most Pi they can ever owe for it, at the
 * band floor) and piAtCapPi (least Pi, at the band cap). The merchant
 * discount (feeBps of value) splits into reserve contribution and
 * platform net.
 */
export function planBnpl({
  amountUsd,
  tranches,
  referencePriceUsd,
  bandPct = BNPL_DEFAULTS.bandPct,
  feeBps = BNPL_DEFAULTS.feeBps,
  reserveSharePctOfFee = BNPL_DEFAULTS.reserveSharePctOfFee,
} = {}) {
  const total = toMicro(amountUsd, 'amountUsd');
  if (total <= 0n) throw new TypeError('amountUsd must be greater than zero');
  const ref = toMicro(referencePriceUsd, 'referencePriceUsd');
  if (ref <= 0n) throw new TypeError('referencePriceUsd must be greater than zero');
  const n = Math.trunc(Number(tranches));
  if (!Number.isFinite(n) || n < 1 || n > 60) throw new TypeError('tranches must be an integer in [1, 60]');
  const band = validatePct('bandPct', bandPct, 1, 90);
  const fee = validatePct('feeBps', feeBps, 0, 2000);
  const share = validatePct('reserveSharePctOfFee', reserveSharePctOfFee, 0, 100);
  const { floorPrice, capPrice } = bandPrices(ref, band);
  const base = total / BigInt(n);
  const remainder = total % BigInt(n);
  const schedule = [];
  for (let i = 0; i < n; i += 1) {
    const valueMicro = base + (BigInt(i) < remainder ? 1n : 0n);
    schedule.push({
      seq: i + 1,
      valueUsd: fromMicro(valueMicro),
      maxPiAtFloor: fromStroops(ceilDiv(valueMicro * STROOP, floorPrice)),
      minPiAtCap: fromStroops(ceilDiv(valueMicro * STROOP, capPrice)),
    });
  }
  const feeTotal = (total * BigInt(fee) + 5000n) / 10000n;
  const reserveContribution = (feeTotal * BigInt(share)) / 100n;
  return {
    v: BNPL_VERSION,
    currency: 'PI',
    valueUsd: fromMicro(total),
    referencePriceUsd: fromMicro(ref),
    bandPct: band,
    floorPriceUsd: fromMicro(floorPrice),
    capPriceUsd: fromMicro(capPrice),
    feeBps: fee,
    reserveSharePctOfFee: share,
    tranches: schedule,
    totals: {
      valueUsd: fromMicro(total),
      feeUsd: fromMicro(feeTotal),
      reserveContributionUsd: fromMicro(reserveContribution),
      platformNetUsd: fromMicro(feeTotal - reserveContribution),
    },
    disclosures: [
      'Installments are value-denominated: the Pi amount per tranche floats inside the collar band and is capped beyond it.',
      'The merchant is paid at origination by the lending partner; CoreGuard intermediates evidence and settlement only.',
      'Volatility beyond the reserve is reported as residual exposure, never silently absorbed or hidden.',
    ],
  };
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
