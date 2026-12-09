/**
 * @coreguard/pi-verify — client for CoreGuard Verify.
 *
 * The whole point of this file is that a Pi app should need three lines:
 *
 *   import { createPiVerify } from './sdk/pi-verify.mjs';
 *   const guard = createPiVerify({ endpoint: 'https://your-coreguard-host' });
 *   await guard.authorize({ invoiceId, paymentId });   // throws unless ALLOW
 *
 * Fail-closed: authorize() and complete() throw on BLOCK and on UNKNOWN. An app
 * that does not handle the throw cannot accidentally mark an order paid.
 */

export class GuardRefusal extends Error {
  constructor(verdict, reason, extra = {}) {
    super(reason || verdict);
    this.name = 'GuardRefusal';
    this.verdict = verdict; // 'BLOCK' | 'UNKNOWN'
    this.reason = reason;
    this.receipt = extra.receipt || null;
    this.checks = extra.checks || [];
  }
}

async function post(endpoint, path, body, credentials) {
  const res = await fetch(endpoint.replace(/\/$/, '') + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: credentials || 'same-origin',
    body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `CoreGuard request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function createPiVerify({ endpoint = '', credentials = 'same-origin' } = {}) {
  return {
    /** Create a server-side authorization intent for a published invoice. */
    async intent(invoiceId) {
      const { intent } = await post(endpoint, '/api/intents', { invoiceId }, credentials);
      return intent;
    },

    /** Approve. Resolves only when the server says ALLOW. */
    async authorize({ intentId, paymentId }) {
      const r = await post(endpoint, '/api/payments/authorize', { intentId, paymentId }, credentials);
      if (r.verdict !== 'ALLOW') throw new GuardRefusal(r.verdict, r.reason, r);
      return r;
    },

    /** Complete. Resolves only when the executed payment matches the intent. */
    async complete({ intentId, paymentId, txid }) {
      const r = await post(endpoint, '/api/payments/complete', { intentId, paymentId, txid }, credentials);
      if (r.verdict !== 'ALLOW') throw new GuardRefusal(r.verdict, r.reason, r);
      return r;
    },

    /** Verify any receipt without trusting the issuer's server state. */
    async verify(receipt) {
      return post(endpoint, '/api/verify/receipt', { receipt }, credentials);
    },
  };
}

/**
 * Reference wiring for a Pi app's backend. Copy this into your server:
 *
 *   app.post('/api/payments/approve', async (req, res) => {
 *     const paymentId = req.body.paymentId;
 *     const intent = req.session.intentId;
 *     try {
 *       const { receipt } = await guard.authorize({ intentId: intent, paymentId });
 *       res.json({ ok: true, receiptId: receipt.receiptId });
 *     } catch (e) {
 *       res.status(402).json({ ok: false, verdict: e.verdict, reason: e.reason });
 *     }
 *   });
 */
export const WIRING_NOTE = 'Fail closed. BLOCK and UNKNOWN both refuse settlement.';
