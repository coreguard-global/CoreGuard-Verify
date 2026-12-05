/**
 * Pi Platform API client — SERVER ONLY.
 *
 * The Pi Platform API authenticates with the app's server API key
 * (`Authorization: Key ...`). That key must never reach a browser, a receipt,
 * a log line or a bundle. This module refuses to load in a browser-like
 * runtime and never echoes the key in an error.
 *
 * Flow (U2A payments):
 *   1. DApp creates the payment with Pi.createPayment inside Pi Browser.
 *   2. Server calls approvePayment(paymentId) BEFORE the Pioneer signs.
 *   3. Pioneer submits; the DApp receives the txid.
 *   4. Server calls completePayment(paymentId, txid) and then verifies the
 *      execution against Horizon (see verify-onchain.js).
 *   Cancel is the failure path; it must be called if completion cannot happen.
 */

export const PI_PLATFORM_BASE = "https://api.minepi.com/v2";

export class PiPlatformError extends Error {
  constructor(message, { status = null, body = null } = {}) {
    super(message);
    this.name = "PiPlatformError";
    this.status = status;
    this.body = body;
  }
}

function assertServerOnly() {
  if (typeof window !== "undefined" || typeof document !== "undefined") {
    throw new Error("Pi Platform API keys are server-side only; do not bundle this module in a browser");
  }
}

async function defaultFetch(url, init) {
  if (typeof globalThis.fetch !== "function") throw new PiPlatformError("fetch is not available");
  return globalThis.fetch(url, init);
}

function sanitizeBody(text) {
  if (typeof text !== "string") return null;
  return text.slice(0, 500);
}

/**
 * @param {object} options
 * @param {string} options.apiKey
 * @param {string} [options.baseUrl]
 * @param {Function} [options.fetchImpl]
 * @param {number} [options.timeoutMs=15000]
 */
export function createPiPlatformClient({
  apiKey,
  baseUrl = PI_PLATFORM_BASE,
  fetchImpl = defaultFetch,
  timeoutMs = 15_000,
} = {}) {
  assertServerOnly();
  if (typeof apiKey !== "string" || apiKey.length < 8) {
    throw new TypeError("createPiPlatformClient: apiKey is required (server-side only)");
  }
  const base = baseUrl.replace(/\/+$/, "");

  async function call(method, path, body) {
    const headers = {
      Accept: "application/json",
      Authorization: `Key ${apiKey}`,
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const init = {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
    };

    let response;
    try {
      response = await fetchImpl(`${base}${path}`, init);
    } catch (e) {
      throw new PiPlatformError(`Pi Platform request failed: ${e?.message ?? e}`);
    }

    const text = await response.text().catch(() => "");
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      const detail = data?.error ?? data?.message ?? sanitizeBody(text) ?? response.statusText;
      throw new PiPlatformError(`Pi Platform ${method} ${path} failed with ${response.status}: ${detail}`, {
        status: response.status,
        body: sanitizeBody(text),
      });
    }
    return data;
  }

  function paymentPath(paymentId, suffix = "") {
    if (typeof paymentId !== "string" || paymentId.length === 0) {
      throw new TypeError("paymentId must be a non-empty string");
    }
    return `/payments/${encodeURIComponent(paymentId)}${suffix}`;
  }

  return {
    baseUrl: base,

    getPayment(paymentId) {
      return call("GET", paymentPath(paymentId));
    },

    /** Must happen BEFORE the Pioneer signs. */
    approvePayment(paymentId) {
      return call("POST", paymentPath(paymentId, "/approve"));
    },

    /** Must happen after the DApp has a txid for the payment. */
    completePayment(paymentId, txid) {
      if (typeof txid !== "string" || !/^[0-9a-fA-F]{64}$/.test(txid)) {
        throw new TypeError("completePayment: txid must be a 64-character transaction hash");
      }
      return call("POST", paymentPath(paymentId, "/complete"), { txid });
    },

    cancelPayment(paymentId) {
      return call("POST", paymentPath(paymentId, "/cancel"));
    },

    listIncompleteServerPayments() {
      return call("GET", "/payments/incomplete_server_payments");
    },
  };
}
