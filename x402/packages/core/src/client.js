/**
 * x402 paying client.
 *
 * Wraps fetch: on a 402 it reads the challenge (PAYMENT-REQUIRED header or the
 * JSON body's `accepts`), asks the injected signer for a payment payload, and
 * retries once with PAYMENT-SIGNATURE. It never guesses a price and never
 * retries a settled request twice: one challenge, one signed retry.
 *
 * The signer is the wallet-side policy, not this module:
 *   signer({ requirements, resource }) -> paymentPayload | null
 * Returning null refuses the payment (the 402 is passed through).
 */

import { decodePaymentRequired, HEADER_PAYMENT_REQUIRED, HEADER_PAYMENT_SIGNATURE, encodeHeaderValue } from "./headers.js";

function readHeader(response, name) {
  return response.headers?.get ? response.headers.get(name) : null;
}

/**
 * @param {object} args
 * @param {(args:{requirements:object, resource:object}) => (object|null|Promise<object|null>)} args.signer
 * @param {typeof fetch} [args.fetchImpl]
 */
export function createPayingFetch({ signer, fetchImpl = fetch } = {}) {
  if (typeof signer !== "function") throw new TypeError("a signer is required");
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");

  return async function payingFetch(input, init = {}) {
    const first = await fetchImpl(input, init);
    if (first.status !== 402) return first;

    const raw = readHeader(first, HEADER_PAYMENT_REQUIRED);
    let challenge = null;
    if (raw) {
      const decoded = decodePaymentRequired(raw);
      if (decoded.ok) challenge = decoded.value;
    }
    if (!challenge) {
      try {
        const body = await first.clone().json();
        if (body && Array.isArray(body.accepts)) challenge = body;
      } catch {
        /* no JSON body: keep the original 402 */
      }
    }
    if (!challenge || !Array.isArray(challenge.accepts) || challenge.accepts.length === 0) return first;

    const requirements = challenge.accepts[0];
    const paymentPayload = await signer({ requirements, resource: challenge.resource });
    if (!paymentPayload) return first;

    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set(HEADER_PAYMENT_SIGNATURE, encodeHeaderValue(paymentPayload));
    return fetchImpl(input, { ...init, headers });
  };
}

/** Read a PAYMENT-RESPONSE settlement from a response, if present. */
export function settlementOf(response) {
  const raw = readHeader(response, "PAYMENT-RESPONSE");
  if (!raw) return null;
  try {
    return JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
  } catch {
    return null;
  }
}
