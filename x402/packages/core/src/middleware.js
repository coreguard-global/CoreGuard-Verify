/**
 * x402 resource-server middleware.
 *
 * Transport-agnostic: the caller passes the request headers and a handler,
 * and gets back { status, headers, body } to write however it likes. The flow
 * is the one from the x402 spec:
 *
 *   no PAYMENT-SIGNATURE        -> 402 + PAYMENT-REQUIRED (the challenge)
 *   payload invalid             -> 402 + the refusal reason + a fresh challenge
 *   payload valid, handler ok   -> the handler result + PAYMENT-RESPONSE
 *   payload valid, handler err  -> the handler error, nothing is settled
 *
 * Settlement happens after the handler succeeded, so a failed resource never
 * consumes the payment. A replay is refused by the facilitator's replay store.
 */

import { createChallenge } from "./pi-scheme.js";
import {
  HEADER_PAYMENT_REQUIRED,
  HEADER_PAYMENT_RESPONSE,
  HEADER_PAYMENT_SIGNATURE,
  decodePaymentSignature,
  encodePaymentRequired,
  encodePaymentResponse,
} from "./headers.js";

function header(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  const needle = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === needle) return Array.isArray(value) ? value[0] : value;
  }
  return null;
}

/**
 * @param {object} args
 * @param {object} args.facilitator   createFacilitator(...)
 * @param {object|object[]} args.accepts  one or more paymentRequirements
 * @param {{url:string, description?:string, mimeType?:string}} args.resource
 * @param {Function} [args.handler]   async ({paymentPayload}) => {status?, headers?, body?}
 */
export function createX402Middleware({ facilitator, accepts, resource, handler } = {}) {
  if (!facilitator || typeof facilitator.verify !== "function" || typeof facilitator.settle !== "function") {
    throw new TypeError("a facilitator is required");
  }
  const accepted = (Array.isArray(accepts) ? accepts : [accepts]).filter(Boolean);
  if (!accepted.length) throw new TypeError("accepts must contain at least one paymentRequirements");
  const challenge = createChallenge({ resource, accepts: accepted });
  const challengeHeaders = { [HEADER_PAYMENT_REQUIRED]: encodePaymentRequired(challenge) };

  const refuse = (error, extra = {}) => ({
    status: 402,
    headers: { ...challengeHeaders },
    body: { ...challenge, error, ...extra },
  });

  /**
   * @param {object} args
   * @param {object} args.headers   request headers (object or Headers)
   * @param {Function} [args.handler]  overrides the middleware handler
   * @returns {Promise<{status:number, headers:object, body:object}>}
   */
  async function process({ headers, handler: perRequest } = {}) {
    const raw = header(headers, HEADER_PAYMENT_SIGNATURE);
    if (!raw) return refuse("PAYMENT-SIGNATURE header is required");

    const decoded = decodePaymentSignature(raw);
    if (!decoded.ok) return refuse("invalid PAYMENT-SIGNATURE header", { detail: decoded.error });
    const paymentPayload = decoded.value;

    // verify may be sync or async (a remote facilitator returns a Promise).
    let requirements = null;
    let firstReason = null;
    for (const candidate of accepted) {
      let verdict;
      try {
        verdict = await facilitator.verify({ paymentPayload, paymentRequirements: candidate });
      } catch {
        verdict = { isValid: false, invalidReason: "verify_failed" };
      }
      if (verdict?.isValid) {
        requirements = candidate;
        break;
      }
      if (firstReason === null) firstReason = verdict?.invalidReason ?? "invalid_payment";
    }
    if (!requirements) {
      return refuse(`payment refused: ${firstReason ?? "invalid_payment"}`, { invalidReason: firstReason ?? "invalid_payment" });
    }

    const run = perRequest ?? handler;
    if (typeof run !== "function") throw new TypeError("a handler is required");
    const result = (await run({ paymentPayload, paymentRequirements: requirements })) ?? {};
    // A failed handler delivered nothing, so nothing is charged.
    const status = result.status ?? 200;
    if (status >= 400) {
      return { status, headers: { ...(result.headers ?? {}) }, body: result.body ?? {} };
    }

    const settlement = await facilitator.settle({ paymentPayload, paymentRequirements: requirements });
    if (!settlement.success) {
      return refuse(`settlement failed: ${settlement.errorReason}`, { invalidReason: settlement.errorReason });
    }

    return {
      status,
      headers: {
        ...(result.headers ?? {}),
        [HEADER_PAYMENT_RESPONSE]: encodePaymentResponse(settlement),
      },
      body: result.body ?? {},
    };
  }

  return { challenge, process };
}

/**
 * Client for a remote facilitator: POST /verify and POST /settle with the JSON
 * shapes from the x402 specification. Works against any facilitator URL,
 * including this repository's createFacilitatorServer.
 */
export function createFacilitatorClient({ url, fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  if (typeof url !== "string" || !/^https?:\/\//.test(url)) throw new TypeError("url must be an http(s) facilitator URL");
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  const base = url.replace(/\/+$/, "");

  async function call(route, body) {
    const response = await fetchImpl(`${base}${route}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok || parsed === null) {
      const err = new Error(`facilitator ${route} answered HTTP ${response.status}`);
      err.status = response.status;
      err.payload = parsed;
      throw err;
    }
    return parsed;
  }

  return {
    url: base,
    verify: (args) => call("/verify", args),
    settle: (args) => call("/settle", args),
  };
}

/**
 * The facilitator's own HTTP surface: POST /verify and POST /settle with the
 * JSON shapes from the x402 specification.
 */
export function createFacilitatorServer({ facilitator } = {}) {
  if (!facilitator) throw new TypeError("a facilitator is required");

  return async function handle({ path, body } = {}) {
    const route = String(path || "").replace(/\/+$/, "");
    if (route !== "/verify" && route !== "/settle") {
      return { status: 404, body: { error: "not found" } };
    }
    if (!body || typeof body !== "object" || !body.paymentPayload || !body.paymentRequirements) {
      return { status: 400, body: { error: "paymentPayload and paymentRequirements are required" } };
    }
    if (route === "/verify") {
      const result = facilitator.verify(body);
      return { status: 200, body: result };
    }
    const result = await facilitator.settle(body);
    return { status: 200, body: result };
  };
}
