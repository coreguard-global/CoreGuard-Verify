// PIAR/1 ↔ server bridge.
//
// The PIAR/1 module in `piar1/` is self-contained and independent. This bridge is the
// one place the live server is allowed to touch it, and only when PI_PIAR1=1:
//
//   authorize()  -> a PIAR/1 receipt is issued from the exact server-side intent
//                   (payment id, amount, destination) BEFORE the Pi platform is
//                   asked to approve the payment. If issuance fails, the server
//                   does not approve: fail closed, never "approve anyway".
//   verify()     -> the same receipt can be re-checked offline with the pinned
//                   server key. No network, no CoreGuard internals.
//
// The server's Ed25519 key is reused as the PIAR/1 issuer: its node:crypto key is
// DER/SPKI, while PIAR/1 speaks raw 32-byte hex. The raw public key is the last 32
// bytes of the SPKI DER for Ed25519, and `sign()` emits raw 64-byte hex.

import { keypair } from './store.mjs';
import { signatureVerifier } from './native-verify.mjs';
import { issuerKeyHistory } from './kms.mjs';
import { issueReceipt, verifyReceipt } from '../piar1/packages/core/src/receipt.js';
import { createPaymentIntent, isPiAddress, normalizePiAmount } from '../piar1/packages/core/src/intent.js';
import { createPaymentPolicy } from '../piar1/packages/core/src/policy.js';

// The product is testnet-only (docs/MAINNET-GATE.md). PIAR/1 itself knows both
// networks, but the live bridge refuses to issue a mainnet receipt.
export const PIAR1_NETWORK = 'pinet:testnet';
export const PIAR1_SHORT_NETWORK = 'testnet';
export const PIAR1_ENABLED = String(process.env.PI_PIAR1 || '').trim() === '1';
export const PIAR1_SCHEMA = 'PIAR/1';

const rawPublicKeyHex = (pair) => {
  const der = Buffer.from(pair.publicKey, 'base64');
  return der.subarray(der.length - 32).toString('hex');
};

/** The pinned issuer, in the shape PIAR/1 expects. */
export function piar1Issuer() {
  const pair = keypair('issuer');
  return {
    publicKeyHex: pair.publicKeyHex || rawPublicKeyHex(pair),
    sign: (bytes) => pair.sign(bytes).toString('hex'),
  };
}

/** Current key plus rotated-out keys that must still verify old receipts. */
export function piar1PinnedKeys() {
  return [...new Set([piar1Issuer().publicKeyHex, ...issuerKeyHistory().map((key) => key.hex)])];
}

export function piar1Info() {
  const info = {
    enabled: PIAR1_ENABLED,
    schema: PIAR1_SCHEMA,
    network: PIAR1_NETWORK,
    executionProof: 'NOT_INCLUDED',
    binding: 'PAYMENT',
    policyEnforcement: 'OBSERVABLE',
    note: 'A PIAR/1 receipt proves authorization, not execution. Execution stays with Horizon/Platform evidence.',
  };
  if (PIAR1_ENABLED) info.issuerPublicKey = piar1Issuer().publicKeyHex;
  return info;
}

/**
 * Issue the pre-payment authorization receipt.
 *
 * @param {object} args
 * @param {string} args.paymentId  the Pi payment id the Pioneer is approving
 * @param {number|string} args.amountPi
 * @param {string} args.destination  the payee the intent binds
 * @param {string} [args.memo]      <= 28 UTF-8 bytes
 * @param {number} [args.ttlSeconds]
 * @param {number} [args.nowSeconds]
 */
export function issueAuthorizationReceipt({
  paymentId,
  amountPi,
  destination,
  memo = '',
  ttlSeconds = 600,
  nowSeconds = Math.floor(Date.now() / 1000),
} = {}) {
  if (!PIAR1_ENABLED) {
    return { ok: false, code: 'PIAR1_DISABLED', error: 'PIAR/1 integration is disabled (set PI_PIAR1=1)', receipt: null };
  }
  if (!isPiAddress(destination)) {
    return {
      ok: false,
      code: 'PIAR1_DESTINATION_INVALID',
      error: 'the app wallet is not a Pi address (G... 56 chars); set PI_APP_WALLET to the wallet that receives the payment',
      receipt: null,
    };
  }

  let amount;
  try {
    amount = normalizePiAmount(String(amountPi));
  } catch (err) {
    return { ok: false, code: 'MALFORMED_INPUT', error: String(err?.message || err), receipt: null };
  }

  let intent;
  let policy;
  try {
    intent = createPaymentIntent({
      network: PIAR1_SHORT_NETWORK,
      paymentId,
      amount,
      destination,
      memo,
    });
    policy = createPaymentPolicy({ amountMax: amount, destination, maxTtlSeconds: String(ttlSeconds) });
  } catch (err) {
    return { ok: false, code: 'MALFORMED_INPUT', error: String(err?.message || err), receipt: null };
  }

  const issued = issueReceipt({
    network: PIAR1_SHORT_NETWORK,
    intent,
    policy,
    issuer: piar1Issuer(),
    nowSeconds,
    ttlSeconds,
    signatureVerifier: signatureVerifier(),
  });
  if (!issued.ok) {
    return { ok: false, code: issued.code, error: issued.error, receipt: null, intent, policy };
  }

  return {
    ok: true,
    code: null,
    error: null,
    receipt: issued.receipt,
    intent,
    policy,
    network: PIAR1_NETWORK,
    bindingKind: issued.binding?.kind || 'PAYMENT',
    policyEnforcement: issued.policyEnforcement,
    executionProof: 'NOT_INCLUDED',
    issuerPublicKey: issued.receipt.issuer,
  };
}

/**
 * Verify a PIAR/1 receipt against the pinned server key.
 * The intent must be the exact one bound into the receipt.
 */
export function verifyAuthorizationReceipt({
  receipt,
  intent,
  nowSeconds = Math.floor(Date.now() / 1000),
  expectedPolicy,
  issuerPublicKeys,
} = {}) {
  const pinned = issuerPublicKeys || (PIAR1_ENABLED ? piar1PinnedKeys() : []);
  return verifyReceipt({
    receipt,
    context: { network: PIAR1_SHORT_NETWORK, intent },
    issuerPublicKeys: pinned,
    nowSeconds,
    expectedPolicy,
    signatureVerifier: signatureVerifier(),
  });
}
