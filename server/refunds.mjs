// Refunds and disputes — two state machines on a settled payment.
//
// Refund:  REQUESTED -> SETTLED | REFUSED
//   - only against a PAID payment, only by the tenant that was paid;
//   - cumulative refunds may never exceed the amount actually paid;
//   - a settlement is sealed into its own receipt, linked to the payment;
//   - in the sandbox lane the money does not move: the record says
//     `settlement: "SANDBOX_RECORDED"` so nobody can mistake it for a transfer.
//
// Dispute: OPEN -> RESOLVED (UPHELD | REFUSED)
//   - opened against a PAID payment with a reason and optional evidence;
//   - one open dispute per payment;
//   - resolution is sealed and names who resolved it.
//
// Neither state machine touches the original payment receipt: evidence is
// append-only, so a refund adds a record, it never edits history.

import { db, save, event, newId } from './store.mjs';
import { normalizePiAmount } from '../piar1/packages/core/src/intent.js';
import { fromStroops, sumPi, toStroops } from './mandates.mjs';

export const REFUND_REQUESTED = 'REQUESTED';
export const REFUND_SETTLED = 'SETTLED';
export const REFUND_REFUSED = 'REFUSED';
/** Live mode: approved, but no Pi has moved until the operator's transfer is confirmed. */
export const REFUND_AWAITING_TRANSFER = 'AWAITING_TRANSFER';

export const DISPUTE_OPEN = 'OPEN';
export const DISPUTE_RESOLVED = 'RESOLVED';

function ensureList(name) {
  const state = db();
  if (!Array.isArray(state[name])) state[name] = [];
  return state[name];
}

export const refunds = () => ensureList('refunds');
export const disputes = () => ensureList('disputes');
export const refundsForPayment = (paymentId) => refunds().filter((r) => r.paymentId === paymentId);
export const refundsForTenant = (tenantId) => refunds().filter((r) => r.tenantId === tenantId);
export const disputesForTenant = (tenantId) => disputes().filter((d) => d.tenantId === tenantId);
export const disputeById = (id) => disputes().find((d) => d.id === id) || null;

/** How much of a payment can still be refunded. */
export function refundablePi(payment) {
  const paid = toStroops(String(payment.amountPi ?? '0'));
  // Pending requests reserve their amount too: two open refunds can never
  // together exceed what was paid. Only a refused request frees the amount.
  const already = refundsForPayment(payment.id)
    .filter((refund) => refund.status !== REFUND_REFUSED)
    .reduce((total, refund) => total + toStroops(refund.amountPi), 0n);
  return fromStroops(paid > already ? paid - already : 0n);
}

/**
 * Request a refund. `requestKey` makes a retried request idempotent: the same key
 * returns the same refund instead of refunding twice.
 */
export function requestRefund({ payment, tenant, amountPi, reason, actor = null, requestKey = null, nowMs = Date.now() }) {
  if (!payment) return { ok: false, code: 'PAYMENT_NOT_FOUND', error: 'no such payment' };
  if (payment.tenantId !== tenant.id) {
    return { ok: false, code: 'PAYMENT_NOT_IN_TENANT', error: 'this payment belongs to another merchant' };
  }
  if (payment.status !== 'PAID') {
    return { ok: false, code: 'PAYMENT_NOT_PAID', error: 'only a settled payment can be refunded' };
  }
  const trimmedReason = String(reason || '').trim();
  if (!trimmedReason) return { ok: false, code: 'REFUND_REASON_REQUIRED', error: 'a refund needs a reason' };

  if (requestKey) {
    // Idempotency is scoped to this merchant and this payment: a key chosen
    // by another tenant must never return (or reveal) someone else's refund.
    const prior = refunds().find(
      (refund) => refund.requestKey === requestKey && refund.tenantId === tenant.id && refund.paymentId === payment.id,
    );
    if (prior) return { ok: true, idempotent: true, refund: prior };
  }

  let amount;
  try {
    amount = normalizePiAmount(String(amountPi ?? payment.amountPi));
  } catch (err) {
    return { ok: false, code: 'REFUND_AMOUNT_INVALID', error: String(err.message || err) };
  }
  if (toStroops(amount) <= 0n) return { ok: false, code: 'REFUND_AMOUNT_INVALID', error: 'amount must be greater than zero' };
  const remaining = refundablePi(payment);
  if (toStroops(amount) > toStroops(remaining)) {
    return {
      ok: false,
      code: 'REFUND_EXCEEDS_PAYMENT',
      error: `refund of ${amount} Pi exceeds the ${remaining} Pi still refundable on this payment`,
    };
  }

  const refund = {
    id: newId('rfd'),
    requestKey: requestKey || null,
    paymentId: payment.id,
    invoiceId: payment.invoiceId,
    tenantId: tenant.id,
    amountPi: amount,
    reason: trimmedReason.slice(0, 300),
    status: REFUND_REQUESTED,
    requestedAt: new Date(nowMs).toISOString(),
    requestedBy: actor,
    receiptId: null,
  };
  // Append-only: dropping old records would make a refunded payment refundable again.
  refunds().unshift(refund);
  save();
  event('refund.requested', { refundId: refund.id, paymentId: payment.id, amountPi: amount, tenantId: tenant.id, actor });
  return { ok: true, refund };
}

/** Seal the settlement. The caller supplies the receipt builder (index.mjs owns keys). */
export function settleRefund({ refund, receiptId, mode }) {
  // A record is not a transfer. Outside the sandbox the refund waits for the
  // operator's confirmed Pi transfer; it is never shown as settled before that.
  refund.status = mode === 'sandbox' ? REFUND_SETTLED : REFUND_AWAITING_TRANSFER;
  refund.settledAt = mode === 'sandbox' ? new Date().toISOString() : null;
  refund.approvedAt = new Date().toISOString();
  refund.receiptId = receiptId;
  refund.settlement = mode === 'sandbox' ? 'SANDBOX_RECORDED' : 'TRANSFER_PENDING';
  save();
  event('refund.settled', {
    refundId: refund.id,
    paymentId: refund.paymentId,
    amountPi: refund.amountPi,
    tenantId: refund.tenantId,
    settlement: refund.settlement,
  });
  return refund;
}

export function refuseRefund({ refund, code, error }) {
  refund.status = REFUND_REFUSED;
  refund.refusedAt = new Date().toISOString();
  refund.refusal = { code, error };
  save();
  event('refund.refused', { refundId: refund.id, tenantId: refund.tenantId, code });
  return refund;
}

export function openDispute({ payment, tenant, reason, evidence = [], actor = null }) {
  if (!payment) return { ok: false, code: 'PAYMENT_NOT_FOUND', error: 'no such payment' };
  if (payment.tenantId !== tenant.id) {
    return { ok: false, code: 'PAYMENT_NOT_IN_TENANT', error: 'this payment belongs to another merchant' };
  }
  if (payment.status !== 'PAID') {
    return { ok: false, code: 'PAYMENT_NOT_PAID', error: 'only a settled payment can be disputed' };
  }
  const trimmed = String(reason || '').trim();
  if (!trimmed) return { ok: false, code: 'DISPUTE_REASON_REQUIRED', error: 'a dispute needs a reason' };
  const existing = disputes().find((d) => d.paymentId === payment.id && d.status === DISPUTE_OPEN);
  if (existing) return { ok: false, code: 'DISPUTE_ALREADY_OPEN', error: 'this payment already has an open dispute', dispute: existing };

  const dispute = {
    id: newId('dsp'),
    paymentId: payment.id,
    invoiceId: payment.invoiceId,
    tenantId: tenant.id,
    amountPi: normalizePiAmount(String(payment.amountPi)),
    reason: trimmed.slice(0, 300),
    evidence: Array.isArray(evidence) ? evidence.filter((e) => typeof e === 'string').slice(0, 20) : [],
    status: DISPUTE_OPEN,
    openedAt: new Date().toISOString(),
    openedBy: actor,
    resolution: null,
    receiptId: null,
  };
  disputes().unshift(dispute);
  // Preserve dispute history: deleting records could allow duplicate open disputes.
  save();
  event('dispute.opened', { disputeId: dispute.id, paymentId: payment.id, tenantId: tenant.id, actor });
  return { ok: true, dispute };
}

export function resolveDispute({ dispute, outcome, note, actor = null, receiptId = null }) {
  if (dispute.status !== DISPUTE_OPEN) {
    return { ok: false, code: 'DISPUTE_ALREADY_RESOLVED', error: 'this dispute is already closed' };
  }
  const verdict = String(outcome || '').toUpperCase();
  if (verdict !== 'UPHELD' && verdict !== 'REFUSED') {
    return { ok: false, code: 'DISPUTE_OUTCOME_INVALID', error: 'outcome must be UPHELD or REFUSED' };
  }
  dispute.status = DISPUTE_RESOLVED;
  dispute.resolution = { outcome: verdict, note: String(note || '').slice(0, 300), at: new Date().toISOString(), by: actor };
  dispute.receiptId = receiptId;
  save();
  event('dispute.resolved', { disputeId: dispute.id, paymentId: dispute.paymentId, tenantId: dispute.tenantId, outcome: verdict, actor });
  return { ok: true, dispute };
}

/** Tenant KPIs: counts and rates that a merchant can defend from its own records. */
export function tenantKpis({ tenantId, payments }) {
  const paid = payments.filter((p) => p.status === 'PAID');
  const grossPi = paid.reduce((total, payment) => total + toStroops(String(payment.amountPi)), 0n);
  const settledRefunds = refundsForTenant(tenantId).filter((r) => r.status === REFUND_SETTLED);
  const refundedPi = settledRefunds.reduce((total, refund) => total + toStroops(refund.amountPi), 0n);
  const tenantDisputes = disputesForTenant(tenantId);
  const openDisputes = tenantDisputes.filter((d) => d.status === DISPUTE_OPEN).length;
  const upheld = tenantDisputes.filter((d) => d.resolution?.outcome === 'UPHELD').length;
  const rate = (part, whole) => (whole === 0 ? 0 : Math.round((part / whole) * 10000) / 10000);

  return {
    payments: {
      total: payments.length,
      paid: paid.length,
      blocked: payments.filter((p) => p.verdict === 'BLOCK').length,
      unknown: payments.filter((p) => p.verdict === 'UNKNOWN').length,
    },
    money: {
      grossPi: fromStroops(grossPi),
      refundedPi: fromStroops(refundedPi),
      netPi: fromStroops(grossPi - refundedPi),
    },
    refunds: {
      count: settledRefunds.length,
      rate: rate(settledRefunds.length, paid.length),
      refundedPi: fromStroops(refundedPi),
    },
    disputes: { total: tenantDisputes.length, open: openDisputes, upheld, rate: rate(tenantDisputes.length, paid.length) },
    averagedPaidPi: paid.length ? fromStroops(grossPi / BigInt(paid.length)) : '0',
  };
}

export { sumPi };
