// Agent mandates — a payer's standing permission for an agent to pay, bounded.
//
// A mandate is the answer to "may this agent spend my money without me being
// present, and how much?". It is deliberately narrow:
//
//   - it names one tenant (the merchant that may be paid) and one payer;
//   - it caps a total amount, a per-day amount and an expiry;
//   - it may allow only specific invoices;
//   - it can be revoked at any time, and a revoked mandate is refused before the
//     wallet is opened, not after.
//
// Every charge is still a normal payment: the mandate only replaces "the payer is
// here to authorize" with "the payer authorized this class of payment earlier".
// The receipt chain is unchanged, so a charge made under a mandate is exactly as
// provable as one made by hand.

import { db, save, event, newId } from './store.mjs';
import { normalizePiAmount, piAmountToStroops } from '../piar1/packages/core/src/intent.js';

export const MANDATE_ACTIVE = 'ACTIVE';
export const MANDATE_REVOKED = 'REVOKED';
export const MANDATE_EXPIRED = 'EXPIRED';
export const MANDATE_EXHAUSTED = 'EXHAUSTED';

const STROOPS = 10n ** 7n;

/** "1.5" -> 15000000n. Throws on a non-amount, so money never becomes a float. */
export function toStroops(amount) {
  return piAmountToStroops(normalizePiAmount(String(amount)));
}

/** 15000000n -> "1.5". */
export function fromStroops(stroops) {
  const whole = stroops / STROOPS;
  const fraction = (stroops % STROOPS).toString().padStart(7, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
}

export const sumPi = (amounts) => fromStroops(amounts.reduce((total, amount) => total + toStroops(amount), 0n));

export function mandates() {
  const state = db();
  if (!Array.isArray(state.mandates)) state.mandates = [];
  return state.mandates;
}

export const mandateById = (id) => mandates().find((m) => m.id === id) || null;
export const mandatesForTenant = (tenantId) => mandates().filter((m) => m.tenantId === tenantId);
export const mandatesForPayer = (uid) => mandates().filter((m) => m.payerUid === uid);

/**
 * Create a mandate. The caller must be the payer: a merchant cannot grant itself
 * permission to spend someone else's balance.
 */
export function createMandate({ tenant, payer, capPi, dailyCapPi = capPi, expiresAt, invoiceIds = [], label = '', nowMs = Date.now() }) {
  if (!tenant) throw new Error('mandate needs a tenant');
  if (!payer || !payer.uid) throw new Error('mandate needs a payer');
  const cap = normalizePiAmount(String(capPi));
  if (toStroops(cap) <= 0n) throw new Error('capPi must be greater than zero');
  const daily = normalizePiAmount(String(dailyCapPi));
  if (toStroops(daily) <= 0n) throw new Error('dailyCapPi must be greater than zero');
  const expiry = Number(expiresAt);
  if (!Number.isFinite(expiry) || expiry <= nowMs) throw new Error('expiresAt must be in the future');
  if (expiry - nowMs > 90 * 24 * 60 * 60 * 1000) throw new Error('a mandate may last at most 90 days');

  const mandate = {
    id: newId('mnd'),
    tenantId: tenant.id,
    payerUid: payer.uid,
    payerName: payer.username || null,
    wallet: tenant.wallet,
    capPi: cap,
    dailyCapPi: daily,
    spentPi: '0',
    dailyKey: dayKey(nowMs),
    dailySpentPi: '0',
    invoiceIds: Array.isArray(invoiceIds) ? invoiceIds.filter((id) => typeof id === 'string').slice(0, 50) : [],
    label: String(label || '').slice(0, 80),
    status: MANDATE_ACTIVE,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(expiry).toISOString(),
    lastChargedAt: null,
    uses: [],
  };
  mandates().unshift(mandate);
  if (mandates().length > 500) mandates().length = 500;
  save();
  event('mandate.created', {
    mandateId: mandate.id,
    tenantId: mandate.tenantId,
    capPi: mandate.capPi,
    expiresAt: mandate.expiresAt,
    actor: payer.username,
  });
  return mandate;
}

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

export function mandateSpentToday(mandate, nowMs = Date.now()) {
  const day = dayKey(nowMs);
  // The stored daily counter survives the 200-use history trim; older
  // mandates without it fall back to summing their uses.
  if (mandate.dailyKey === day && mandate.dailySpentPi != null) return normalizePiAmount(String(mandate.dailySpentPi));
  return sumPi(mandate.uses.filter((use) => dayKey(new Date(use.at).getTime()) === day).map((use) => use.amountPi));
}

/** Effective status: the stored one, or EXPIRED once the clock passes. */
export function mandateStatus(mandate, nowMs = Date.now()) {
  if (mandate.status === MANDATE_REVOKED) return MANDATE_REVOKED;
  if (new Date(mandate.expiresAt).getTime() <= nowMs) return MANDATE_EXPIRED;
  if (toStroops(mandate.spentPi) >= toStroops(mandate.capPi)) return MANDATE_EXHAUSTED;
  return MANDATE_ACTIVE;
}

/**
 * The single place a charge is judged. Returns a reason code, never a boolean, so
 * a refusal can be explained to the agent and stored in the evidence.
 */
export function checkMandate({ mandate, tenantId, invoiceId, amountPi, nowMs = Date.now() }) {
  if (!mandate) return { ok: false, code: 'MANDATE_NOT_FOUND', reason: 'no such mandate' };
  const status = mandateStatus(mandate, nowMs);
  if (status === MANDATE_REVOKED) return { ok: false, code: 'MANDATE_REVOKED', reason: 'this mandate was revoked' };
  if (status === MANDATE_EXPIRED) return { ok: false, code: 'MANDATE_EXPIRED', reason: 'this mandate expired' };
  if (status === MANDATE_EXHAUSTED) return { ok: false, code: 'MANDATE_EXHAUSTED', reason: 'this mandate is fully spent' };
  if (mandate.tenantId !== tenantId) {
    return { ok: false, code: 'MANDATE_TENANT_MISMATCH', reason: 'this mandate is for another merchant' };
  }
  if (mandate.invoiceIds.length && !mandate.invoiceIds.includes(invoiceId)) {
    return { ok: false, code: 'MANDATE_INVOICE_NOT_ALLOWED', reason: 'this invoice is not in the mandate' };
  }

  let amount;
  try {
    amount = toStroops(String(amountPi));
  } catch {
    return { ok: false, code: 'MANDATE_AMOUNT_INVALID', reason: 'amount is not a Pi amount' };
  }
  if (amount <= 0n) return { ok: false, code: 'MANDATE_AMOUNT_INVALID', reason: 'amount must be positive' };

  const remaining = toStroops(mandate.capPi) - toStroops(mandate.spentPi);
  if (amount > remaining) {
    return {
      ok: false,
      code: 'MANDATE_CAP_EXCEEDED',
      reason: `charge of ${fromStroops(amount)} Pi exceeds the ${fromStroops(remaining)} Pi left on this mandate`,
    };
  }
  const today = toStroops(mandateSpentToday(mandate, nowMs));
  const dailyLeft = toStroops(mandate.dailyCapPi) - today;
  if (amount > dailyLeft) {
    return {
      ok: false,
      code: 'MANDATE_DAILY_CAP_EXCEEDED',
      reason: `charge of ${fromStroops(amount)} Pi exceeds the ${fromStroops(dailyLeft)} Pi left today`,
    };
  }
  return { ok: true, code: null, reason: null };
}

/** Record a successful charge. Idempotent per payment id. */
export function recordMandateUse({ mandate, paymentId, amountPi, at = new Date().toISOString() }) {
  if (mandate.uses.some((use) => use.paymentId === paymentId)) return mandate;
  const amount = normalizePiAmount(String(amountPi));
  mandate.uses.unshift({ paymentId, amountPi: amount, at });
  if (mandate.uses.length > 200) mandate.uses.length = 200;
  mandate.spentPi = fromStroops(toStroops(mandate.spentPi) + toStroops(amount));
  const day = dayKey(new Date(at).getTime());
  mandate.dailySpentPi =
    mandate.dailyKey === day ? fromStroops(toStroops(mandate.dailySpentPi || '0') + toStroops(amount)) : amount;
  mandate.dailyKey = day;
  mandate.lastChargedAt = at;
  if (toStroops(mandate.spentPi) >= toStroops(mandate.capPi)) mandate.status = MANDATE_EXHAUSTED;
  save();
  return mandate;
}

/**
 * Undo a reservation when the payment it was made for was refused. The cap,
 * the daily counter and the history stay consistent.
 */
export function releaseMandateUse({ mandate, paymentId } = {}) {
  if (!mandate || !Array.isArray(mandate.uses)) return mandate;
  const index = mandate.uses.findIndex((use) => use.paymentId === paymentId);
  if (index < 0) return mandate;
  const [use] = mandate.uses.splice(index, 1);
  const amount = toStroops(String(use.amountPi));
  const left = toStroops(mandate.spentPi) - amount;
  mandate.spentPi = fromStroops(left > 0n ? left : 0n);
  const day = dayKey(new Date(use.at).getTime());
  if (mandate.dailyKey === day) {
    const dailyLeft = toStroops(mandate.dailySpentPi || '0') - amount;
    mandate.dailySpentPi = fromStroops(dailyLeft > 0n ? dailyLeft : 0n);
  }
  if (mandate.status === MANDATE_EXHAUSTED && toStroops(mandate.spentPi) < toStroops(mandate.capPi)) {
    mandate.status = MANDATE_ACTIVE;
  }
  save();
  return mandate;
}

export function revokeMandate({ mandate, actor = null, reason = 'revoked by the payer' }) {
  if (mandate.status === MANDATE_REVOKED) return mandate;
  mandate.status = MANDATE_REVOKED;
  mandate.revokedAt = new Date().toISOString();
  mandate.revokedBy = actor;
  mandate.revokeReason = String(reason).slice(0, 200);
  save();
  event('mandate.revoked', { mandateId: mandate.id, tenantId: mandate.tenantId, actor });
  return mandate;
}

/** Public view: no payer uid, no internal counters beyond what the payer sees. */
export function publicMandate(mandate, nowMs = Date.now()) {
  return {
    id: mandate.id,
    tenantId: mandate.tenantId,
    label: mandate.label,
    capPi: mandate.capPi,
    dailyCapPi: mandate.dailyCapPi,
    spentPi: mandate.spentPi,
    remainingPi: fromStroops(toStroops(mandate.capPi) - toStroops(mandate.spentPi)),
    spentTodayPi: mandateSpentToday(mandate, nowMs),
    invoiceIds: mandate.invoiceIds,
    status: mandateStatus(mandate, nowMs),
    createdAt: mandate.createdAt,
    expiresAt: mandate.expiresAt,
    lastChargedAt: mandate.lastChargedAt,
    uses: mandate.uses.slice(0, 20),
  };
}
