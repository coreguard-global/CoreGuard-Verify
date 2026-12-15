/**
 * CoreGuard BNPL plan — the one source of the displayed collar math.
 *
 * Imported by the server (`server/pi-bnpl.mjs`) and the embeddable widget
 * (`/sdk/cg-bnpl-widget.js`). A quote and a checkout preview cannot drift:
 * both call this function with the same inputs and get the same schedule.
 *
 * Money math: value in micro-USD integers (10^-6), Pi in stroops (10^-7),
 * prices in micro-USD per Pi. No floats touch a money amount.
 */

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
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(value ?? '').trim());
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
 * The obligation is value-denominated (micro-USD). Each tranche carries the
 * most Pi the buyer can ever owe (`maxPiAtFloor`) and the least
 * (`minPiAtCap`). The merchant discount (feeBps of value) splits into the
 * volatility reserve and platform net.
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
  if (total > 1000000n * MICRO) throw new TypeError('amountUsd exceeds the 1,000,000 USD plan ceiling');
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
