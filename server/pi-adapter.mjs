// Pi Payment Adapter for cg-assurance/1.
//
// This is the one place Pi-specific execution lives. The assurance engine sees
// only an adapter with `execute` and `settle`; swapping network adapters does not
// change the guarantees above.
//
// Strict execution policy, enforced before the platform is touched:
//   * the destination must be the merchant wallet AND on the allowlist;
//   * the amount must be inside the adapter's ceiling;
//   * the operation and payment id must be well formed.
//
// Duplicate handling is explicit: completing the same payment with the same txid
// is idempotent; a second callback with a different txid is refused.

import { AssuranceError } from './assurance.mjs';
import { normalizePiAmount } from '../piar1/packages/core/src/intent.js';

const AMOUNT_MAX_DEFAULT = '100';

function amountUnits(amount) {
  const normalized = normalizePiAmount(String(amount));
  const [whole, fraction = ''] = normalized.split('.');
  return BigInt(whole) * 10000000n + BigInt((fraction + '0000000').slice(0, 7));
}

export function createPiPaymentAdapter({
  transport,
  appWallet,
  allowlist = [],
  maxAmountPi = AMOUNT_MAX_DEFAULT,
  name = 'pi',
} = {}) {
  if (!transport || typeof transport.approve !== 'function' || typeof transport.getPayment !== 'function') {
    throw new TypeError('transport with approve/getPayment is required');
  }
  if (typeof appWallet !== 'string' || !appWallet) throw new TypeError('appWallet is required');
  const allowed = new Set([appWallet, ...allowlist.filter(Boolean)]);
  const ceiling = normalizePiAmount(String(maxAmountPi));
  const attempts = new Map();

  function assertTarget(intent) {
    if (!intent || typeof intent !== 'object') throw new AssuranceError('TARGET_MISSING', 'intent is required');
    if (!allowed.has(intent.destination)) {
      throw new AssuranceError('TARGET_NOT_ALLOWED', 'destination is not the merchant wallet or an allowlisted target', {
        destination: intent.destination,
        appWallet,
      });
    }
    if (amountUnits(intent.amount) > amountUnits(ceiling)) {
      throw new AssuranceError('AMOUNT_CEILING_EXCEEDED', `amount exceeds the adapter ceiling of ${ceiling} Pi`, {
        amount: intent.amount,
        ceiling,
      });
    }
    if (typeof intent.paymentId !== 'string' || !intent.paymentId) {
      throw new AssuranceError('PAYMENT_ID_MISSING', 'paymentId is required');
    }
  }

  return {
    name,
    transport: transport.mode || 'unknown',
    appWallet,
    allowlist: [...allowed],
    maxAmountPi: ceiling,

    /** Approve one authorized intent and read back the platform's view. */
    async execute({ caseId, intent }) {
      assertTarget(intent);
      if (attempts.has(caseId)) return { ...attempts.get(caseId), duplicate: true };

      // Sandbox only: the live transport exposes simulatePayment() as a thrower,
      // so calling it after a mode check is the difference between a demo and a
      // refused live payment.
      if (transport.mode === 'sandbox' && typeof transport.simulatePayment === 'function') {
        transport.simulatePayment({
          paymentId: intent.paymentId,
          amount: Number(intent.amount),
          payee: intent.destination,
          invoiceId: intent.memo || null,
        });
      }
      // Live idempotency across processes: re-read the platform state before
      // approving. If the payment is already approved or completed (e.g. an
      // earlier attempt on another instance got there first), approving again
      // would repeat a money mutation — return the observed state as a
      // duplicate instead. Gated to live mode: the sandbox transport reports
      // 'approved' from its simulated ledger entry before approve() runs, so
      // its state cannot gate this. A failed re-read propagates, so approval
      // is never attempted blind on an unknown state.
      if (transport.mode === 'live') {
        const before = await transport.getPayment(intent.paymentId);
        if (before?.status === 'approved' || before?.status === 'completed') {
          const result = {
            approved: true,
            duplicate: true,
            paymentId: intent.paymentId,
            observation: canonicalObservation(before),
          };
          attempts.set(caseId, result);
          return result;
        }
      }
      await transport.approve(intent.paymentId);
      const observation = await transport.getPayment(intent.paymentId);
      const result = {
        approved: true,
        paymentId: intent.paymentId,
        observation: canonicalObservation(observation),
      };
      attempts.set(caseId, result);
      return result;
    },

    /**
     * Complete and verify settlement. The txid supplied by the client is never
     * trusted over the platform's own observation: a mismatch is refused.
     */
    async settle({ caseId, intent, txid }) {
      assertTarget(intent);
      const current = await transport.getPayment(intent.paymentId);
      if (current?.status === 'completed') {
        if (txid && current.txid && txid !== current.txid) {
          throw new AssuranceError('TXID_MISMATCH', 'the callback txid does not match the settled transaction', {
            supplied: txid,
            observed: current.txid,
          });
        }
        return { duplicate: true, observation: canonicalObservation(current) };
      }
      if (txid && current?.txid && txid !== current.txid) {
        throw new AssuranceError('TXID_MISMATCH', 'the callback txid does not match the platform transaction', {
          supplied: txid,
          observed: current.txid,
        });
      }
      const settleTxid = current?.txid || txid;
      if (!settleTxid) {
        throw new AssuranceError('TXID_MISSING', 'the platform has not reported a transaction id yet');
      }
      await transport.complete(intent.paymentId, settleTxid);
      const after = await transport.getPayment(intent.paymentId);
      attempts.set(caseId, { ...(attempts.get(caseId) || {}), settled: true, observation: canonicalObservation(after) });
      return { duplicate: false, observation: canonicalObservation(after) };
    },

    async observe(intent) {
      return canonicalObservation(await transport.getPayment(intent.paymentId));
    },
  };
}

function canonicalObservation(observation) {
  if (!observation || typeof observation !== 'object') return {};
  return JSON.parse(
    JSON.stringify({
      identifier: observation.identifier || null,
      amount: observation.amount ?? null,
      payee: observation.payee || null,
      invoiceId: observation.invoiceId || null,
      txid: observation.txid || null,
      verified: observation.verified === true,
      status: observation.status || null,
    })
  );
}
