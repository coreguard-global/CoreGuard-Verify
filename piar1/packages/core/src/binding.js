/**
 * PIAR/1 receipt binding.
 *
 * A receipt binds one authorization decision to exactly one object:
 *
 *   - PAYMENT: the canonical payment intent hash (amount included), or
 *   - XDR:     sha256 over the EXACT UTF-8 envelope string.
 *
 * The XDR fingerprint follows CoreGuard's PSAR/1 rule (MIT, commit e3046b8):
 * hash the exact string the DApp will submit, not a parsed/normalized form.
 * One appended character, one changed stroop, one changed destination
 * invalidates the receipt.
 *
 * Important limitation, named everywhere: an XDR binding proves byte equality,
 * not that the bytes match a human-readable amount. PIAR/1 does not parse
 * XDR, so XDR receipts are BINDING_ONLY: the policy is declared and signed but
 * amount/destination enforcement is NOT_OBSERVABLE. Use PAYMENT binding for
 * Pi.createPayment flows to get policy enforcement.
 */

import { isPlainObject, canonicalJson, digestHex } from "./canonical.js";
import { sha256Hex } from "./sha256.js";
import {
  createPaymentIntent,
  normalizePaymentIntent,
  paymentIntentHash,
} from "./intent.js";
import { requireNetwork } from "./networks.js";

export const BINDING_PAYMENT = "PAYMENT";
export const BINDING_XDR = "XDR";
export const MAX_XDR_CHARS = 100_000;

const HEX64_RE = /^[0-9a-f]{64}$/;
const PAYMENT_BINDING_FIELDS = Object.freeze(["kind", "paymentId", "intentHash"]);
const XDR_BINDING_FIELDS = Object.freeze(["kind", "xdrFingerprint"]);

export function xdrFingerprint(xdr) {
  if (typeof xdr !== "string" || xdr.length === 0) {
    throw new TypeError("xdr must be the exact non-empty envelope string");
  }
  if (xdr.length > MAX_XDR_CHARS) throw new TypeError("xdr is unreasonably large");
  return sha256Hex(xdr);
}

export function createBinding({ network, intent, xdr } = {}) {
  const net = requireNetwork(network);
  const hasIntent = intent !== undefined && intent !== null;
  const hasXdr = xdr !== undefined && xdr !== null;
  if (hasIntent === hasXdr) {
    throw new TypeError("provide exactly one of intent or xdr");
  }

  if (hasIntent) {
    const intentNet = requireNetwork(intent.network);
    if (intentNet.caip2 !== net.caip2) throw new TypeError("intent network does not match binding network");
    const normalized = createPaymentIntent({
      network: net.caip2,
      paymentId: intent.paymentId,
      amount: intent.amount,
      asset: intent.asset,
      destination: intent.destination,
      memo: intent.memo,
    });
    if (net.caip2 !== normalized.network) throw new TypeError("intent network does not match binding network");
    return {
      kind: BINDING_PAYMENT,
      paymentId: normalized.paymentId,
      intentHash: paymentIntentHash(normalized),
    };
  }

  return { kind: BINDING_XDR, xdrFingerprint: xdrFingerprint(xdr) };
}

export function normalizeBinding(binding) {
  if (!isPlainObject(binding)) throw new TypeError("binding must be a plain object");
  if (binding.kind === BINDING_PAYMENT) {
    const keys = Object.keys(binding).sort();
    if (keys.length !== PAYMENT_BINDING_FIELDS.length || PAYMENT_BINDING_FIELDS.some((f) => !keys.includes(f))) {
      throw new TypeError("PAYMENT binding must contain exactly kind, paymentId, intentHash");
    }
    if (typeof binding.paymentId !== "string" || binding.paymentId.length === 0) {
      throw new TypeError("binding.paymentId must be a non-empty string");
    }
    if (typeof binding.intentHash !== "string" || !HEX64_RE.test(binding.intentHash)) {
      throw new TypeError("binding.intentHash must be 32 bytes of lowercase hex");
    }
    return { kind: BINDING_PAYMENT, paymentId: binding.paymentId, intentHash: binding.intentHash };
  }
  if (binding.kind === BINDING_XDR) {
    const keys = Object.keys(binding).sort();
    if (keys.length !== XDR_BINDING_FIELDS.length || XDR_BINDING_FIELDS.some((f) => !keys.includes(f))) {
      throw new TypeError("XDR binding must contain exactly kind, xdrFingerprint");
    }
    if (typeof binding.xdrFingerprint !== "string" || !HEX64_RE.test(binding.xdrFingerprint)) {
      throw new TypeError("binding.xdrFingerprint must be 32 bytes of lowercase hex");
    }
    return { kind: BINDING_XDR, xdrFingerprint: binding.xdrFingerprint };
  }
  throw new TypeError(`unknown binding kind: ${JSON.stringify(binding.kind)}`);
}

export function bindingEquals(a, b) {
  try {
    return canonicalJson(normalizeBinding(a)) === canonicalJson(normalizeBinding(b));
  } catch {
    return false;
  }
}

export function bindingCanonical(binding) {
  return canonicalJson(normalizeBinding(binding));
}

export function bindingDigest(binding) {
  return digestHex("PIAR/1:BINDING", normalizeBinding(binding));
}

/**
 * Derive the expected binding from verifier context.
 * Context is `{ network, intent }` or `{ network, xdr }`.
 */
export function expectedBinding(context) {
  if (!isPlainObject(context)) throw new TypeError("context must be a plain object");
  const net = requireNetwork(context.network);
  const hasIntent = context.intent !== undefined && context.intent !== null;
  const hasXdr = context.xdr !== undefined && context.xdr !== null;
  if (hasIntent === hasXdr) throw new TypeError("context must provide exactly one of intent or xdr");

  if (hasIntent) {
    const intent = normalizePaymentIntent(context.intent);
    if (intent.network !== net.caip2) throw new TypeError("context intent network does not match context network");
    return {
      network: net.caip2,
      intent,
      binding: {
        kind: BINDING_PAYMENT,
        paymentId: intent.paymentId,
        intentHash: paymentIntentHash(intent),
      },
    };
  }

  return {
    network: net.caip2,
    xdr: context.xdr,
    binding: { kind: BINDING_XDR, xdrFingerprint: xdrFingerprint(context.xdr) },
  };
}

export function bindingObservability(binding) {
  return normalizeBinding(binding).kind === BINDING_PAYMENT ? "OBSERVABLE" : "NOT_OBSERVABLE";
}
