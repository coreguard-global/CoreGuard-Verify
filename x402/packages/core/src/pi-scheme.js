/**
 * x402/2 Pi payment scheme.
 *
 * x402 activates HTTP 402: a server states its price, a client attaches a
 * signed payment payload, the facilitator verifies and settles. The protocol
 * defines only the exchange; the scheme defines how value moves. This is the Pi
 * scheme (`PI` on `pinet:testnet` / `pinet:mainnet`), settling through the Pi
 * Platform API.
 *
 * Two schemes:
 *   exact  the payload amount must equal the price.
 *   upto   the payload amount may be anything from 0 up to the price (metered
 *          work, where the final cost is only known afterwards).
 *
 * Amounts are atomic units: 1 PI = 10^7 stroops, always a canonical decimal
 * string, never a JS Number. The Pi-specific payload is a PIAR/1 authorization:
 * the receipt proves the exact intent (payment id, amount, destination, memo)
 * was authorized by a pinned issuer key before payment.
 */

import { canonicalJson, digestHex, isPlainObject } from "../../../../piar1/packages/core/src/canonical.js";
import { isCanonicalUintString } from "../../../../piar1/packages/core/src/uint.js";
import { isPiAddress, piAmountToStroops, normalizePiAmount } from "../../../../piar1/packages/core/src/intent.js";
import { requireNetwork } from "../../../../piar1/packages/core/src/networks.js";

export const X402_VERSION = 2;
export const PI_ASSET = "PI";
export const PI_DECIMALS = 7;
export const SCHEME_EXACT = "exact";
export const SCHEME_UPTO = "upto";
export const PI_SCHEMES = Object.freeze([SCHEME_EXACT, SCHEME_UPTO]);
export const MAX_TIMEOUT_SECONDS = 3600;

export const REQUIREMENTS_FIELDS = Object.freeze([
  "scheme",
  "network",
  "amount",
  "asset",
  "payTo",
  "maxTimeoutSeconds",
  "extra",
]);

const CONTROL_RE = /[\u0000-\u001f\u007f]/;

/** Convert a PI amount ("1.5") to atomic stroops as a canonical string. */
export function piToStroops(amount) {
  return piAmountToStroops(normalizePiAmount(String(amount))).toString();
}

/** Convert stroops ("15000000") back to a PI amount ("1.5"). */
export function stroopsToPi(stroops) {
  if (!isCanonicalUintString(String(stroops))) throw new TypeError("stroops must be a canonical uint string");
  const value = BigInt(String(stroops));
  const whole = value / 10_000_000n;
  const fraction = value % 10_000_000n;
  if (fraction === 0n) return String(whole);
  return `${whole}.${String(fraction).padStart(7, "0").replace(/0+$/, "")}`;
}

/**
 * Normalize payment requirements. Unknown fields, an unsupported scheme or
 * network, a bad amount or a non-Pi payee FAIL CLOSED.
 */
export function normalizePaymentRequirements(requirements) {
  if (!isPlainObject(requirements)) throw new TypeError("paymentRequirements must be a plain object");
  const keys = Object.keys(requirements);
  for (const key of keys) {
    if (!REQUIREMENTS_FIELDS.includes(key)) throw new TypeError(`paymentRequirements: unknown field ${key}`);
  }
  for (const field of REQUIREMENTS_FIELDS) {
    if (field === "extra") continue;
    if (!(field in requirements)) throw new TypeError(`paymentRequirements: missing field ${field}`);
  }

  if (!PI_SCHEMES.includes(requirements.scheme)) {
    throw new TypeError(`unsupported scheme ${JSON.stringify(requirements.scheme)} (Pi supports ${PI_SCHEMES.join(", ")})`);
  }
  const net = requireNetwork(requirements.network);
  if (requirements.asset !== PI_ASSET) throw new TypeError(`asset must be ${PI_ASSET}`);
  if (!isCanonicalUintString(String(requirements.amount))) {
    throw new TypeError("amount must be a canonical uint string in stroops");
  }
  if (!isPiAddress(requirements.payTo)) throw new TypeError("payTo must be a Pi address (G...)");
  if (!Number.isSafeInteger(requirements.maxTimeoutSeconds) || requirements.maxTimeoutSeconds <= 0 || requirements.maxTimeoutSeconds > MAX_TIMEOUT_SECONDS) {
    throw new TypeError(`maxTimeoutSeconds must be an integer in (0, ${MAX_TIMEOUT_SECONDS}]`);
  }
  const extra = requirements.extra ?? {};
  if (!isPlainObject(extra)) throw new TypeError("extra must be a plain object");

  return {
    scheme: requirements.scheme,
    network: net.caip2,
    amount: String(requirements.amount),
    asset: PI_ASSET,
    payTo: requirements.payTo,
    maxTimeoutSeconds: requirements.maxTimeoutSeconds,
    extra,
  };
}

export function createPaymentRequirements(input) {
  return normalizePaymentRequirements({
    scheme: input.scheme ?? SCHEME_EXACT,
    network: input.network ?? "testnet",
    amount: input.amount,
    asset: PI_ASSET,
    payTo: input.payTo,
    maxTimeoutSeconds: input.maxTimeoutSeconds ?? 60,
    ...(input.extra ? { extra: input.extra } : {}),
  });
}

export function requirementsCanonical(requirements) {
  return canonicalJson(normalizePaymentRequirements(requirements));
}

export function requirementsHash(requirements) {
  return digestHex("x402/2:REQUIREMENTS", normalizePaymentRequirements(requirements));
}

/** The 402 response body that carries one or more accepted requirements. */
export function createChallenge({ resource, accepts, error = "PAYMENT-SIGNATURE header is required" }) {
  if (!isPlainObject(resource) || typeof resource.url !== "string" || !resource.url) {
    throw new TypeError("resource.url is required");
  }
  if (!Array.isArray(accepts) || accepts.length === 0) throw new TypeError("accepts must be a non-empty array");
  return {
    x402Version: X402_VERSION,
    error,
    resource,
    accepts: accepts.map(normalizePaymentRequirements),
  };
}

export const PAYLOAD_FIELDS = Object.freeze(["receipt", "intent"]);

/**
 * Build a Pi payment payload from a PIAR/1 receipt and the exact intent it binds.
 */
export function createPiPaymentPayload({ resource, accepted, receipt, intent }) {
  if (!isPlainObject(resource) || typeof resource.url !== "string" || !resource.url) {
    throw new TypeError("resource.url is required");
  }
  if (!isPlainObject(receipt) || !isPlainObject(intent)) throw new TypeError("receipt and intent are required");
  return {
    x402Version: X402_VERSION,
    resource,
    accepted: normalizePaymentRequirements(accepted),
    payload: { receipt, intent },
  };
}

/** Shape check only; cryptographic checks live in the facilitator. */
export function assertPaymentPayloadShape(paymentPayload) {
  if (!isPlainObject(paymentPayload)) throw new TypeError("paymentPayload must be a plain object");
  if (paymentPayload.x402Version !== X402_VERSION) throw new TypeError(`x402Version must be ${X402_VERSION}`);
  if (!isPlainObject(paymentPayload.resource) || typeof paymentPayload.resource.url !== "string") {
    throw new TypeError("paymentPayload.resource.url is required");
  }
  normalizePaymentRequirements(paymentPayload.accepted);
  const payload = paymentPayload.payload;
  if (!isPlainObject(payload)) throw new TypeError("paymentPayload.payload must be a plain object");
  const keys = Object.keys(payload).sort();
  if (keys.join(",") !== [...PAYLOAD_FIELDS].sort().join(",")) {
    throw new TypeError(`payload must contain exactly ${PAYLOAD_FIELDS.join(", ")}`);
  }
  if (!isPlainObject(payload.receipt) || !isPlainObject(payload.intent)) {
    throw new TypeError("payload.receipt and payload.intent must be plain objects");
  }
  return paymentPayload;
}

export { CONTROL_RE, requireNetwork };
