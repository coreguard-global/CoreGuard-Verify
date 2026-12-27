/* Trust contract maths — display only.
 *
 * Everything a buyer must see before committing to an installment plan:
 * the full Pi schedule with real dates, both volatility limits, the worst
 * case, and the USD reference formula. It mirrors the collar in
 * `server/pi-bnpl.mjs` (band, fee) and never prices a binding payment:
 * the system issues the binding plan.
 */

export const BAND_PCT = 20; // BNPL_DEFAULTS.bandPct
export const SELLER_FEE_BPS = 250; // BNPL_DEFAULTS.feeBps — paid by the seller
export const BUYER_FEE_PI = 0; // no fee is added to the buyer's installments
export const GRACE_DAYS = 7; // SHIELD_CONFIG.graceDays
export const DEPOSIT_ABOVE_PI = 100; // store plans above this carry a deposit
export const DEPOSIT_PCT = 20;
export const SHOCKS = [-80, -50, -20, 20, 100] as const;

const DAY = 86400000;
const r8 = (n: number): number => Math.round(n * 1e8) / 1e8;
const r2 = (n: number): number => Math.round(n * 100) / 100;

export interface TrustRow {
  seq: number;
  dueDate: string;
  /** Pi due at the scenario price (inside the limits). */
  pi: number;
  /** Pi due at the signing reference price. */
  piAtSigning: number;
  /** Most Pi this installment can ever require (price at or below the lower limit). */
  piMax: number;
  /** Least Pi this installment can require (price at or above the upper limit). */
  piMin: number;
  /** Reference value in USD: Pi due × scenario price. Display only. */
  usdRef: number;
}

export interface TrustPlan {
  kind: 'collar' | 'fixed';
  bandPct?: number;
  sellerFeeBps?: number;
  rows: TrustRow[];
  signingPrice: number;
  scenarioPrice: number;
  lowerLimitPrice: number;
  upperLimitPrice: number;
  totalPi: number;
  totalPiAtSigning: number;
  worstCaseTotalPi: number;
  bestCaseTotalPi: number;
  depositPi: number;
  buyerFeePi: number;
  sellerFeeUsd: number;
  zone: 'inside' | 'below' | 'above';
}

/** Pi due for one tranche of `valueUsd` at `price`, clamped to the band. */
export function collarPi(valueUsd: number, signingPrice: number, price: number, bandPct = BAND_PCT): number {
  const floor = signingPrice * (1 - bandPct / 100);
  const cap = signingPrice * (1 + bandPct / 100);
  const effective = Math.min(cap, Math.max(floor, price));
  return r8(valueUsd / effective);
}

export function dueDates(count: number, intervalDays: number, startMs: number): string[] {
  return Array.from({ length: count }, (_, i) => new Date(startMs + (i + 1) * intervalDays * DAY).toISOString());
}

/** Value-priced plan: Pi per installment moves with the price, inside two limits. */
export function collarPlan(input: {
  amountUsd: number;
  tranches: number;
  signingPrice: number;
  scenarioPrice?: number;
  bandPct?: number;
  intervalDays?: number;
  startMs?: number;
}): TrustPlan {
  const band = input.bandPct ?? BAND_PCT;
  const n = Math.max(1, Math.round(input.tranches));
  const p0 = input.signingPrice > 0 ? input.signingPrice : 1;
  const price = input.scenarioPrice && input.scenarioPrice > 0 ? input.scenarioPrice : p0;
  const value = input.amountUsd / n;
  const lower = p0 * (1 - band / 100);
  const upper = p0 * (1 + band / 100);
  const dates = dueDates(n, input.intervalDays ?? 30, input.startMs ?? Date.now());
  const rows: TrustRow[] = dates.map((dueDate, i) => {
    const pi = collarPi(value, p0, price, band);
    return {
      seq: i + 1,
      dueDate,
      pi,
      piAtSigning: r8(value / p0),
      piMax: r8(value / lower),
      piMin: r8(value / upper),
      usdRef: r2(pi * price),
    };
  });
  const sum = (pick: (r: TrustRow) => number) => r8(rows.reduce((s, r) => s + pick(r), 0));
  return {
    kind: 'collar',
    rows,
    signingPrice: p0,
    scenarioPrice: price,
    lowerLimitPrice: lower,
    upperLimitPrice: upper,
    totalPi: sum((r) => r.pi),
    totalPiAtSigning: sum((r) => r.piAtSigning),
    worstCaseTotalPi: sum((r) => r.piMax),
    bestCaseTotalPi: sum((r) => r.piMin),
    depositPi: 0,
    buyerFeePi: BUYER_FEE_PI,
    sellerFeeUsd: r2((input.amountUsd * SELLER_FEE_BPS) / 10000),
    zone: price < lower ? 'below' : price > upper ? 'above' : 'inside',
  };
}

/** Same split the store uses: equal parts, remainder on the last one. */
export function splitPi(total: number, count: number): number[] {
  const n = Math.max(1, Math.round(count));
  const per = r2(total / n);
  const parts = Array.from({ length: n }, () => per);
  parts[n - 1] = r2(total - per * (n - 1));
  return parts;
}

/** Pi-priced plan (store): the Pi amounts are fixed, so both limits coincide. */
export function fixedPlan(input: {
  totalPi: number;
  installments: number;
  price?: number | null;
  intervalDays?: number;
  startMs?: number;
}): TrustPlan {
  const parts = splitPi(input.totalPi, input.installments);
  const price = input.price && input.price > 0 ? input.price : 0;
  const dates = dueDates(parts.length, input.intervalDays ?? 30, input.startMs ?? Date.now());
  const rows: TrustRow[] = parts.map((pi, i) => ({
    seq: i + 1,
    dueDate: dates[i],
    pi,
    piAtSigning: pi,
    piMax: pi,
    piMin: pi,
    usdRef: r2(pi * price),
  }));
  const total = r2(parts.reduce((s, p) => s + p, 0));
  const depositPi = input.totalPi > DEPOSIT_ABOVE_PI ? r2((input.totalPi * DEPOSIT_PCT) / 100) : 0;
  return {
    kind: 'fixed',
    rows,
    signingPrice: price,
    scenarioPrice: price,
    lowerLimitPrice: price,
    upperLimitPrice: price,
    totalPi: total,
    totalPiAtSigning: total,
    worstCaseTotalPi: r2(total + depositPi),
    bestCaseTotalPi: r2(total + depositPi),
    depositPi,
    buyerFeePi: BUYER_FEE_PI,
    sellerFeeUsd: 0,
    zone: 'inside',
  };
}

/** Price after a percentage shock from the signing reference. */
export function shockPrice(signingPrice: number, pct: number): number {
  return Math.max(0.000001, Math.round(signingPrice * (1 + pct / 100) * 1e6) / 1e6);
}

/** Refund worked example: the most that can come back is what was actually paid. */
export function refundExample(input: { totalPi: number; installments: number; paidCount: number; requestPi?: number }) {
  const parts = splitPi(input.totalPi, input.installments);
  const paidPi = r2(parts.slice(0, input.paidCount).reduce((s, p) => s + p, 0));
  const request = input.requestPi ?? paidPi;
  return {
    perInstallmentPi: parts[0],
    paidPi,
    unpaidPi: r2(input.totalPi - paidPi),
    refundablePi: paidPi,
    requestPi: request,
    accepted: request > 0 && request <= paidPi,
  };
}

/** Missed-installment timeline for one due date. */
export function missedTimeline(dueISO: string, graceDays = GRACE_DAYS) {
  const due = Date.parse(dueISO);
  return { due: new Date(due).toISOString(), graceEnds: new Date(due + graceDays * DAY).toISOString(), graceDays };
}

/** What the environment label must say for a deployment. Unknown is never guessed. */
export function environmentLabel(lane: string, mode: string): { text: string; known: boolean } {
  const l = String(lane || '').toLowerCase();
  if (l !== 'mainnet' && l !== 'testnet') return { text: 'NETWORK UNCONFIRMED', known: false };
  const m = String(mode || '').toLowerCase();
  if (m !== 'live' && m !== 'sandbox') return { text: `${l.toUpperCase()} · unconfirmed`, known: false };
  return { text: `${l.toUpperCase()} ${m}`, known: true };
}

/** A recorded payment is not an independent verification verdict. */
export function evidenceState(i: { status: string; receiptId?: string | null; invoiceId?: string | null; verificationStatus?: string; verificationVerdict?: string }): 'CONFIRMED' | 'RECORDED' | 'NOT_VERIFIED' | 'REQUESTED' | 'SCHEDULED' {
  const status = String(i.status).toLowerCase();
  const paid = ['paid', 'settled', 'repaid', 'covered'].includes(status);
  if (paid && i.receiptId && i.verificationStatus === 'VALID' && i.verificationVerdict === 'ALLOW') return 'CONFIRMED';
  if (paid && i.receiptId) return 'RECORDED';
  if (paid || ['unknown', 'not_verified', 'failed'].includes(status)) return 'NOT_VERIFIED';
  return i.invoiceId ? 'REQUESTED' : 'SCHEDULED';
}

/** Display an issued quote without changing its amounts, bounds or fees. */
export function issuedTrustPlan(issued: {valueUsd: string; referencePriceUsd: string; bandPct: number; feeBps: number; tranches: Array<{seq: number; valueUsd: string; maxPiAtFloor: string; minPiAtCap: string}>; totals: {feeUsd: string}}, depositPi = 0, startMs = Date.now()): TrustPlan {
  const base = collarPlan({amountUsd: Number(issued.valueUsd), signingPrice: Number(issued.referencePriceUsd), tranches: issued.tranches.length, bandPct: issued.bandPct, startMs});
  const rows = issued.tranches.map((r, i) => ({...base.rows[i], seq: r.seq, pi: Math.ceil(Number(r.valueUsd) * 1e7 / base.signingPrice) / 1e7, piAtSigning: Math.ceil(Number(r.valueUsd) * 1e7 / base.signingPrice) / 1e7, piMax: Number(r.maxPiAtFloor), piMin: Number(r.minPiAtCap), usdRef: Number(r.valueUsd)}));
  const sum = (field: 'pi'|'piMax'|'piMin') => Math.round(rows.reduce((a,r)=>a+r[field],0)*1e7)/1e7;
  return {...base, rows, bandPct: issued.bandPct, sellerFeeBps: issued.feeBps, sellerFeeUsd: Number(issued.totals.feeUsd), depositPi, totalPi: sum('pi'), totalPiAtSigning: sum('pi'), worstCaseTotalPi: sum('piMax')+depositPi, bestCaseTotalPi: sum('piMin')+depositPi};
}
