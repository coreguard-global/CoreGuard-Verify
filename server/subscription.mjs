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
