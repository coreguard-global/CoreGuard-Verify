/**
 * PIAR/1 payment intent.
 *
 * A payment intent is the exact thing a Pioneer is asked to approve: network,
 * Pi payment id, amount, asset, destination and memo. It is hashed into the
 * receipt binding, so changing one stroop, one character of the destination,
 * or one digit of the payment id invalidates the receipt.
 *
 * Money is a decimal string with at most 7 fractional digits (Pi, like
 * Stellar, settles in 10^-7 units). JS Numbers are rejected for amounts.
 */

import { isPlainObject, canonicalJson, digestHex } from "./canonical.js";
import { requireNetwork } from "./networks.js";

export const PIAR_VERSION = "PIAR/1";
export const INTENT_VERSION = "PIAR/1";
export const PI_ASSET = "PI";
export const PI_DECIMALS = 7;
export const PI_STROOPS = 10n ** BigInt(PI_DECIMALS);

export const INTENT_FIELDS = Object.freeze([
  "v",
  "network",
  "paymentId",
  "amount",
  "asset",
  "destination",
  "memo",
]);

const AMOUNT_RE = /^(0|[1-9]\d*)(\.\d{1,7})?$/;
const PAYMENT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const PI_ADDRESS_RE = /^G[A-Z2-7]{55}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

export function isPiAddress(value) {
  return typeof value === "string" && PI_ADDRESS_RE.test(value);
}

/**
 * Normalize a Pi amount to its unique minimal decimal spelling.
 * "1.5000000" -> "1.5", "0.0000001" -> "0.0000001", "01" -> throws.
 */
export function normalizePiAmount(value) {
  if (typeof value !== "string") {
    throw new TypeError("amount must be a decimal string (JS Numbers are not accepted for money)");
  }
  if (!AMOUNT_RE.test(value)) {
    throw new TypeError(
      `invalid Pi amount ${JSON.stringify(value)}: expected a positive decimal with at most 7 fractional digits`
    );
  }
  const [whole, fraction = ""] = value.split(".");
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export function piAmountToStroops(amount) {
  const normalized = normalizePiAmount(amount);
  const [whole, fraction = ""] = normalized.split(".");
  return BigInt(whole) * PI_STROOPS + BigInt((fraction + "0000000").slice(0, PI_DECIMALS));
}

export function comparePiAmounts(a, b) {
  const x = piAmountToStroops(a);
  const y = piAmountToStroops(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

export function isPositivePiAmount(amount) {
  try {
    return piAmountToStroops(amount) > 0n;
  } catch {
    return false;
  }
}

function normalizePaymentId(paymentId) {
  if (typeof paymentId !== "string" || !PAYMENT_ID_RE.test(paymentId)) {
    throw new TypeError(
      'paymentId must be 1-128 characters of [A-Za-z0-9._:-] (the id returned by Pi.createPayment or your server)'
    );
  }
  return paymentId;
}

function normalizeMemo(memo) {
  if (memo === undefined || memo === null) return "";
  if (typeof memo !== "string") throw new TypeError("memo must be a string");
  if (CONTROL_RE.test(memo)) throw new TypeError("memo must not contain control characters");
  if (new TextEncoder().encode(memo).length > 28) {
    throw new TypeError("memo must be at most 28 UTF-8 bytes (Stellar memo text limit)");
  }
  return memo;
}

/**
 * Build a normalized payment intent.
 */
export function createPaymentIntent({
  network,
  paymentId,
  amount,
  asset = PI_ASSET,
  destination,
  memo = "",
} = {}) {
  const net = requireNetwork(network);
  if (asset !== PI_ASSET) throw new TypeError(`asset must be ${PI_ASSET}`);
  if (!isPiAddress(destination)) {
    throw new TypeError("destination must be a Pi/Stellar public address (G... 56 characters)");
  }
  const normalizedAmount = normalizePiAmount(amount);
  if (!isPositivePiAmount(normalizedAmount)) throw new TypeError("amount must be greater than zero");

  return {
    v: INTENT_VERSION,
    network: net.caip2,
    paymentId: normalizePaymentId(paymentId),
    amount: normalizedAmount,
    asset: PI_ASSET,
    destination,
    memo: normalizeMemo(memo),
  };
}

/**
 * Validate an intent from an untrusted source. Exact field set only: an
 * unknown field is a defect, not decoration.
 */
export function normalizePaymentIntent(intent) {
  if (!isPlainObject(intent)) throw new TypeError("intent must be a plain object");
  const keys = Object.keys(intent).sort();
  if (keys.length !== INTENT_FIELDS.length || INTENT_FIELDS.some((f) => !keys.includes(f))) {
    const unknown = keys.filter((k) => !INTENT_FIELDS.includes(k));
    throw new TypeError(
      unknown.length
        ? `unknown intent fields: ${unknown.join(", ")}`
        : `missing intent fields: ${INTENT_FIELDS.filter((f) => !keys.includes(f)).join(", ")}`
    );
  }
  if (intent.v !== INTENT_VERSION) throw new TypeError(`unsupported intent version: ${JSON.stringify(intent.v)}`);
  return createPaymentIntent({
    network: intent.network,
    paymentId: intent.paymentId,
    amount: intent.amount,
    asset: intent.asset,
    destination: intent.destination,
    memo: intent.memo,
  });
}

export function paymentIntentCanonical(intent) {
  return canonicalJson(normalizePaymentIntent(intent));
}

/** Stable hash of the authorization intent, domain separated. */
export function paymentIntentHash(intent) {
  return digestHex("PIAR/1:PAYMENT-INTENT", normalizePaymentIntent(intent));
}
