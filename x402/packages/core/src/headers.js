/**
 * x402/2 HTTP headers.
 *
 * The protocol moves three base64-encoded JSON objects:
 *
 *   PAYMENT-REQUIRED   server -> client   PaymentRequired  (the 402 challenge)
 *   PAYMENT-SIGNATURE  client -> server   PaymentPayload   (the signed payment)
 *   PAYMENT-RESPONSE   server -> client   SettlementResponse
 *
 * Decoding is strict: base64, UTF-8, JSON, a plain object, and a size cap. A
 * malformed header is a refusal, never an empty default.
 */

import { isPlainObject } from "../../../../piar1/packages/core/src/canonical.js";

export const HEADER_PAYMENT_REQUIRED = "PAYMENT-REQUIRED";
export const HEADER_PAYMENT_SIGNATURE = "PAYMENT-SIGNATURE";
export const HEADER_PAYMENT_RESPONSE = "PAYMENT-RESPONSE";
export const MAX_HEADER_BYTES = 64 * 1024;

export function encodeHeaderValue(value) {
  const json = JSON.stringify(value);
  const bytes = Buffer.byteLength(json, "utf8");
  if (bytes > MAX_HEADER_BYTES) throw new TypeError(`header payload is ${bytes} bytes (max ${MAX_HEADER_BYTES})`);
  return Buffer.from(json, "utf8").toString("base64");
}

/**
 * @returns {{ok:true, value:object}|{ok:false, error:string}}
 */
export function decodeHeaderValue(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return { ok: false, error: "empty header" };
  let text;
  try {
    text = Buffer.from(raw.trim(), "base64").toString("utf8");
  } catch {
    return { ok: false, error: "header is not valid base64" };
  }
  if (Buffer.byteLength(text, "utf8") > MAX_HEADER_BYTES) return { ok: false, error: "header payload is too large" };
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, error: "header is not valid JSON" };
  }
  if (!isPlainObject(value)) return { ok: false, error: "header must decode to a JSON object" };
  return { ok: true, value };
}

export const encodePaymentRequired = encodeHeaderValue;
export const encodePaymentSignature = encodeHeaderValue;
export const encodePaymentResponse = encodeHeaderValue;
export const decodePaymentRequired = decodeHeaderValue;
export const decodePaymentSignature = decodeHeaderValue;
export const decodePaymentResponse = decodeHeaderValue;
