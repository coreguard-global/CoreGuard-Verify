/**
 * CoreGuard Verify Pro — subscription entitlement (server-side gate).
 *
 * The service is registered on Pi Testnet (Developer Portal service ID 588,
 * 5 Test-Pi/month, 14-day free trial). This module is the off-chain half:
 * given a tenant's entitlement record, decide whether paid features (today:
 * attestation issuance) may proceed. Everything fails closed — a malformed
 * record, an expired trial, or an unverifiable payment is a refusal, never
 * a pass.
 *
 * Entitlement sources, in order:
 *   1. a verified subscription payment (Horizon read-back: exact amount to
 *      the merchant wallet, recent, single-use txid) extends `paidUntil`;
 *   2. a 14-day trial starting at first use.
 *
 * The gate is opt-in via PI_SUBSCRIPTION_GATE=1. With it off, behaviour is
 * unchanged (the status endpoint still reports the record).
 */

export const SUBSCRIPTION_SERVICE = Object.freeze({
  id: 588,
  name: 'CoreGuard Verify Pro',
  pricePi: '5',
  cadence: 'monthly',
  periodSeconds: 30 * 86_400,
  trialSeconds: 14 * 86_400,
  network: 'pinet:testnet',
});

// Second registered tier (portal cadence is Weekly; there is no biweekly
// option in the Developer Portal as of 2026-12-07): 2.5 Test-Pi per week.
export const SUBSCRIPTION_TIERS = Object.freeze([
  SUBSCRIPTION_SERVICE,
  Object.freeze({
    id: 590,
    name: 'CoreGuard Verify Sprint',
    pricePi: '2.5',
    cadence: 'weekly',
    periodSeconds: 7 * 86_400,
    trialSeconds: 7 * 86_400,
    network: 'pinet:testnet',
  }),
]);

// A subscription payment older than this is not accepted as a claim, even
// if it is otherwise valid: entitlement is bought in the present, not
// harvested from history.
export const CLAIM_MAX_AGE_SECONDS = 7 * 86_400;

export function subscriptionGateEnabled(env = process.env) {
  return env.PI_SUBSCRIPTION_GATE === '1';
}

function finiteSeconds(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Decide entitlement from a stored record. Pure and fail-closed.
 *
 * @param {object|null} record  { trialStartedAt?, paidUntil? } in seconds
 * @param {number} nowSec
 * @returns {{entitled:boolean, basis:'paid'|'trial'|null, paidUntil:number, trialEndsAt:number}}
 */
export function evaluateEntitlement(record, nowSec) {
  const now = finiteSeconds(nowSec);
  const paidUntil = finiteSeconds(record?.paidUntil);
  const trialStartedAt = finiteSeconds(record?.trialStartedAt);
  const trialEndsAt = trialStartedAt ? trialStartedAt + SUBSCRIPTION_SERVICE.trialSeconds : 0;
  if (paidUntil > now) return { entitled: true, basis: 'paid', paidUntil, trialEndsAt };
  if (trialEndsAt > now) return { entitled: true, basis: 'trial', paidUntil, trialEndsAt };
  return { entitled: false, basis: null, paidUntil, trialEndsAt };
}

/**
 * Return the record, starting the free trial on first use. Mutates the
 * passed record object when one exists (the caller persists it).
 */
export function ensureTrial(record, nowSec) {
  if (!record || typeof record !== 'object') {
    return { trialStartedAt: finiteSeconds(nowSec), paidUntil: 0, usedTxids: [] };
  }
  if (!finiteSeconds(record.trialStartedAt)) record.trialStartedAt = finiteSeconds(nowSec);
  if (!Array.isArray(record.usedTxids)) record.usedTxids = [];
  return record;
}

/**
 * Verify a subscription payment claim through the Horizon verifier:
 * exact price to the merchant wallet and recent. The caller owns the
 * single-use txid bookkeeping (a txid must never grant twice).
 *
 * @returns {Promise<{ok:boolean, code:string|null, detail:string}>}
 */
export async function verifySubscriptionClaim({ txid, payee, horizonVerifier, nowSec, amountPi = SUBSCRIPTION_SERVICE.pricePi }) {
  if (!horizonVerifier || typeof horizonVerifier.verifyPayment !== 'function') {
    return { ok: false, code: 'HORIZON_UNAVAILABLE', detail: 'no Horizon verifier configured' };
  }
  const result = await horizonVerifier.verifyPayment({
    txid,
    payee,
    amountPi,
  });
  if (!result.ok) return { ok: false, code: result.code || 'SUBSCRIPTION_PAYMENT_INVALID', detail: result.detail };

  const createdAt = result.record?.createdAt ? Date.parse(result.record.createdAt) : NaN;
  if (Number.isFinite(createdAt)) {
    const ageSeconds = finiteSeconds(nowSec) - Math.floor(createdAt / 1000);
    if (ageSeconds > CLAIM_MAX_AGE_SECONDS) {
      return { ok: false, code: 'SUBSCRIPTION_TX_TOO_OLD', detail: 'subscription payment is older than 7 days' };
    }
  }
  return { ok: true, code: null, detail: result.detail };
}

/* ------------------------------------------------------------------ */
/* BNPL interim subscription rail                                      */
/*                                                                      */
/* Until the dedicated Soroban escrow is deployed (core-team review),   */
/* BNPL plans can ride Pi's on-chain Subscription service: the buyer     */
/* pre-approves a token allowance once (official SDK subscription        */
/* service), and each tranche is pulled against it at its due time.      */
/* This module is the planning half: given a plan, it maps the plan to   */
/* a registered subscription service tier and an explicit approval       */
/* envelope (amount bound, period count, cadence), then schedules one    */
/* pull per remaining tranche. It moves no funds by itself; the pull     */
/* is executed by the existing Pi payment paths under the assurance      */
/* layer, and every outcome is receipt-sealed. Cancellation/revocation   */
/* is possible in this model — which is exactly why it is interim: the   */
/* evidence layer records settled/grace/defaulted, the shield freezes    */
/* further credit on overdue balances, and the passport carries the      */
/* record to every partner.                                              */

export const BNPL_SUBSCRIPTION_RAIL = Object.freeze({
  version: 'cg-bnpl-subscription/1',
  status: 'INTERIM_UNTIL_ESCROW_DEPLOYMENT',
  // The plan's registered service is set at origination from the
  // merchant-funded tranche cadence; the portal services below are
  // the platform's own named tiers (see SUBSCRIPTION_TIERS) and exist
  // today with no BNPL registration yet — see docs/PI-BNPL.md.
  cadenceByIntervalDays: Object.freeze({ 30: 'monthly', 7: 'weekly' }),
  disclosures: [
    'Interim rail: tranche pulls run against the buyer\'s pre-approved subscription allowance until the dedicated Soroban escrow deploys.',
    'The subscription can be revoked by the buyer in the Pi Subscription model; revocation after origination is recorded as evidenced default past grace, freezes the shield, and is carried in the passport.',
    'CoreGuard never holds the pre-approved funds; the allowance is between the buyer wallet and the subscription service.',
  ],
});

const ceilDivB = (a, b) => (a + b - 1n) / b;

/**
 * Plan a subscription-rail envelope for one facility. `pendingTranches`
 * are the unpaid tranches (seq/amountPi strings simplified to numbers
 * at the boundary; money math stays integer Pi units via cents).
 */
export function planBnplSubscriptionRail({ facilityId, tranches = [], intervalDays = 30, serviceId = null, serviceName = null } = {}) {
  if (!facilityId) throw new TypeError('facilityId is required');
  const cadence = BNPL_SUBSCRIPTION_RAIL.cadenceByIntervalDays[Number(intervalDays)] || 'monthly';
  const pending = tranches.filter((t) => t.status !== 'paid').sort((a, b) => a.seq - b.seq);
  // Exact integer Pi-cents arithmetic (amountPi has at most 2dp here).
  let approvalCents = 0n;
  const schedule = pending.map((t) => {
    const cents = BigInt(Math.round(Number(t.amountPi || 0) * 100));
    approvalCents += cents;
    return {
      seq: t.seq,
      amountPi: String(Number(t.amountPi || 0)),
      dueDate: t.dueDate || null,
      pull: 'SUBSCRIPTION_ALLOWANCE_PULL',
    };
  });
  return {
    v: BNPL_SUBSCRIPTION_RAIL.version,
    rail: 'PI_SUBSCRIPTION_SERVICE_INTERIM',
    facilityId: String(facilityId),
    serviceId: serviceId == null ? null : Number(serviceId),
    serviceName: serviceName ? String(serviceName) : null,
    cadence,
    periods: schedule.length,
    approvalAmountPi: `${approvalCents / 100n}.${(approvalCents % 100n).toString().padStart(2, '0')}`.replace(/\.00$/, ''),
    approvalBoundNote: 'Buyer pre-approves exactly this amount (sum of remaining tranches) — the subscription service can never pull beyond the envelope.',
    schedule,
    disclosures: [...BNPL_SUBSCRIPTION_RAIL.disclosures],
  };
}
