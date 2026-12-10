// Partner Pi settlement — the bridge that makes merchants *want* Pi.
//
// Doctrine, stated once and enforced in code:
//   * The platform settles partners in Pi only. There is no fiat rail here,
//     at any tier, for any partner.
//   * What a partner does with Pi afterwards (convert, hold, spend) is
//     their private, off-platform choice. The settlement instruction
//     records their payout *preference* as a label only — CoreGuard never
//     holds, converts, or promises any other currency.
//   * Demand is pulled, not pushed: the more Pi volume a partner settles
//     through the platform, the lower their fee, the higher the consumer
//     cashback their sales generate, and the faster their settlement
//     cadence. Partners end up asking for Pi because Pi is where their
//     customers, their discount, and their reputation already are.
//
// This is a quote/instruction engine. It moves no funds by itself; actual
// disbursement happens through the existing server-side Pi payment paths
// (A2U/complete) under the assurance layer.

import { normalizePiAmount, piAmountToStroops } from '../piar1/packages/core/src/intent.js';
import { canonical } from './canonical.mjs';
import { sha256hex } from './receipts.mjs';

export const SETTLEMENT_VERSION = 'cg-partner-settlement/1';
export const PLATFORM_CURRENCY = 'PI';

export const PARTNER_TIERS = Object.freeze({
  community: Object.freeze({ minVolumePi: '0', feeBps: 250, rebateBps: 50, cadence: 'scheduled' }),
  growth: Object.freeze({ minVolumePi: '1000', feeBps: 180, rebateBps: 100, cadence: 'scheduled' }),
  anchor: Object.freeze({ minVolumePi: '10000', feeBps: 120, rebateBps: 200, cadence: 'priority' }),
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

function tierFor(volumeUnits) {
  if (volumeUnits >= units(PARTNER_TIERS.anchor.minVolumePi)) return 'anchor';
  if (volumeUnits >= units(PARTNER_TIERS.growth.minVolumePi)) return 'growth';
  return 'community';
}

/**
 * Deterministic partner terms from settled Pi volume (server-derived, never
 * client-declared) and settled-payment count. Loyalty: each settled payment
 * shaves the fee by 5 bps (floor +80 bps over the tier rate, i.e. never
 * below 80 bps absolute) and adds 5 bps of consumer rebate (capped +50).
 */
export function computePartnerTerms({ acceptedPiVolumePi = '0', settledPayments = 0 } = {}) {
  const volume = units(acceptedPiVolumePi || '0');
  const settled = Number.isFinite(Math.trunc(Number(settledPayments || 0))) ? Math.max(0, Math.trunc(Number(settledPayments || 0))) : 0;
  const tier = tierFor(volume);
  const base = PARTNER_TIERS[tier];
  const feeBps = Math.max(80, base.feeBps - Math.min(60, settled * 5));
  const rebateBps = base.rebateBps + Math.min(50, settled * 5);
  const next = tier === 'community' ? 'growth' : tier === 'growth' ? 'anchor' : null;
  return {
    v: SETTLEMENT_VERSION,
    tier,
    badge: tier === 'anchor' ? 'Pi Anchor Partner' : tier === 'growth' ? 'Pi Growth Partner' : 'Pi Community Partner',
    acceptedPiVolumePi: fromUnits(volume),
    settledPayments: settled,
    feeBps,
    rebateBps,
    cadence: base.cadence,
    nextTier: next,
    nextTierAtPi: next ? PARTNER_TIERS[next].minVolumePi : null,
    currency: PLATFORM_CURRENCY,
  };
}

/**
 * Build a settlement instruction quote. The platform leg is always Pi;
 * `payoutPreference` is the partner's own off-platform instruction label
 * (e.g. 'EGP', 'USD', or 'PI' to simply hold) and changes nothing about
 * what leaves the platform: Pi, minus the tier fee, plus consumer rebate
 * funded as a share of that fee pool.
 */
export function buildSettlementInstruction({ partnerId, amountPi, terms, payoutPreference = 'PI', issuedAt = new Date().toISOString() } = {}) {
  if (typeof partnerId !== 'string' || !partnerId) throw new TypeError('partnerId is required');
  if (!terms || typeof terms !== 'object') throw new TypeError('terms from computePartnerTerms are required');
  const preference = String(payoutPreference || 'PI').trim().toUpperCase();
  if (!/^[A-Z]{2,3}$/.test(preference)) throw new TypeError('payoutPreference must be a 2–3 letter currency code (a label only — settlement is always Pi)');
  const gross = units(amountPi);
  if (gross <= 0n) throw new TypeError('amountPi must be greater than zero');
  const feeBps = Math.trunc(Number(terms.feeBps));
  const rebateBps = Math.trunc(Number(terms.rebateBps));
  if (!Number.isFinite(feeBps) || feeBps < 0 || feeBps > 10000) throw new TypeError('terms.feeBps out of range');
  if (!Number.isFinite(rebateBps) || rebateBps < 0 || rebateBps > 10000) throw new TypeError('terms.rebateBps out of range');
  const fee = (gross * BigInt(feeBps) + 5000n) / 10000n; // round half up, in stroops
  const rebate = (gross * BigInt(rebateBps)) / 10000n; // floor: never promise more than the math allows
  const net = gross - fee;
  const core = {
    v: SETTLEMENT_VERSION,
    partnerId,
    grossPi: fromUnits(gross),
    feeBps,
    rebateBps,
    tier: terms.tier,
    cadence: terms.cadence,
    payoutPreference: preference,
    issuedAt,
  };
  return {
    ...core,
    instructionId: 'settle_' + sha256hex(canonical(core)).slice(0, 24),
    currency: PLATFORM_CURRENCY,
    feePi: fromUnits(fee),
    rebatePi: fromUnits(rebate),
    netPi: fromUnits(net),
    disclosures: [
      'Settled in Pi only. Any conversion afterwards is the partner\'s own off-platform arrangement.',
      'Quote/instruction only — disbursement runs through the existing server-side Pi payment paths.',
      'Rebate is funded from the platform fee pool at the quoted tier rate.',
    ],
  };
}

/** One-call quote: terms from settled volume + a settlement instruction. */
export function quotePartnerSettlement({ partnerId, amountPi, acceptedPiVolumePi = '0', settledPayments = 0, payoutPreference = 'PI' } = {}) {
  const terms = computePartnerTerms({ acceptedPiVolumePi, settledPayments });
  const instruction = buildSettlementInstruction({ partnerId, amountPi, terms, payoutPreference });
  return { terms, instruction };
}
