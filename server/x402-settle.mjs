/**
 * Live x402 settlement verification for the Pi scheme.
 *
 * The facilitator's settler is injected by the host (see
 * x402/packages/core/src/facilitator.js). On Pi there is no transfer a
 * facilitator can execute on the payer's behalf: the payer signs a Pi
 * payment in Pi Browser and the Platform completes it. So live
 * settlement here means: the payer presents the resulting transaction
 * id, and this module verifies via Horizon read-back that the ledger
 * payment matches the x402 requirements (payee + exact amount).
 *
 * Nothing is claimed without that read-back: any mismatch, missing
 * transaction, or unavailable Horizon is a refusal.
 */

import { stroopsToPi } from '../x402/packages/core/src/pi-scheme.js';

const TXID_RE = /^[0-9a-fA-F]{64}$/;

/**
 * Verify a live settlement transaction against x402 requirements.
 *
 * @param {object} args
 * @param {string} args.txid  Pi transaction hash presented by the payer
 * @param {object} args.requirements  x402 payment requirements ({payTo, amount stroops, ...})
 * @param {object} args.horizonVerifier  createHorizonVerifier() result
 * @returns {Promise<{ok:boolean, code:string|null, detail:string, payer:string|null, amountPi:string|null}>}
 */
export async function verifyLiveSettlement({ txid, requirements, horizonVerifier }) {
  const payTo = requirements?.payTo;
  if (typeof payTo !== 'string' || !payTo) {
    return { ok: false, code: 'MALFORMED_REQUIREMENTS', detail: 'requirements.payTo is required', payer: null, amountPi: null };
  }
  let amountPi;
  try {
    amountPi = stroopsToPi(String(requirements.amount));
  } catch {
    return { ok: false, code: 'MALFORMED_REQUIREMENTS', detail: 'requirements.amount must be canonical stroops', payer: null, amountPi: null };
  }
  if (typeof txid !== 'string' || !TXID_RE.test(txid)) {
    return { ok: false, code: 'TXID_FORMAT', detail: 'txid is not a plausible Horizon transaction id', payer: null, amountPi };
  }
  if (!horizonVerifier || typeof horizonVerifier.verifyPayment !== 'function') {
    return { ok: false, code: 'HORIZON_UNAVAILABLE', detail: 'no Horizon verifier configured', payer: null, amountPi };
  }
  const result = await horizonVerifier.verifyPayment({ txid, payee: payTo, amountPi });
  if (!result.ok) {
    return { ok: false, code: result.code || 'SETTLEMENT_PAYMENT_NOT_FOUND', detail: result.detail, payer: null, amountPi };
  }
  return { ok: true, code: null, detail: result.detail, payer: result.record?.from ?? null, amountPi };
}
