/**
 * Read-only Horizon adapter for Pi.
 *
 * There is NO submit function here on purpose. Horizon writes are a wallet
 * action, and a verifier that can submit is a verifier that can be turned into
 * a signer by accident. Reads are enough to answer "did this transaction
 * execute, and what did it contain?".
 */

import { requireNetwork } from "../../core/src/networks.js";

const HEX64_RE = /^[0-9a-f]{64}$/;
const ADDRESS_RE = /^G[A-Z2-7]{55}$/;

export class HorizonError extends Error {
  constructor(message, { status = null, body = null } = {}) {
    super(message);
    this.name = "HorizonError";
    this.status = status;
    this.body = body;
  }
}

async function defaultFetch(url, init) {
  if (typeof globalThis.fetch !== "function") throw new HorizonError("fetch is not available in this runtime");
  return globalThis.fetch(url, init);
}

/**
 * @param {object} options
 * @param {string} [options.network="testnet"]
 * @param {string} [options.baseUrl]            override (tests)
 * @param {Function} [options.fetchImpl]
 * @param {number} [options.timeoutMs=10000]
 */
export function createHorizon({
  network = "testnet",
  baseUrl,
  fetchImpl = defaultFetch,
  timeoutMs = 10_000,
} = {}) {
  const net = requireNetwork(network);
  const base = (baseUrl ?? net.horizon).replace(/\/+$/, "");

  async function request(path, { allow404 = false } = {}) {
    const url = `${base}${path}`;
    const init = {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
    };
    let response;
    try {
      response = await fetchImpl(url, init);
    } catch (e) {
      throw new HorizonError(`Horizon request failed: ${e?.message ?? e}`);
    }
    if (allow404 && response.status === 404) {
      return { status: 404, data: null, url };
    }
    if (!response.ok) {
      let body = null;
      try {
        body = await response.text();
      } catch {
        body = null;
      }
      throw new HorizonError(`Horizon returned ${response.status} for ${path}`, {
        status: response.status,
        body: body ? body.slice(0, 500) : null,
      });
    }
    let data;
    try {
      data = await response.json();
    } catch (e) {
      throw new HorizonError(`Horizon returned invalid JSON for ${path}: ${e?.message ?? e}`);
    }
    return { status: response.status, data, url };
  }

  function assertHash(hash) {
    if (typeof hash !== "string" || !HEX64_RE.test(hash)) {
      throw new TypeError("transaction hash must be 64 lowercase hex characters");
    }
    return hash;
  }

  return {
    network: net.caip2,
    baseUrl: base,

    /** @returns {Promise<{found:boolean, tx:object|null, status:number}>} */
    async getTransaction(hash) {
      const result = await request(`/transactions/${assertHash(hash)}`, { allow404: true });
      return { found: result.status !== 404, tx: result.data, status: result.status };
    },

    async getTransactionPayments(hash) {
      const result = await request(`/transactions/${assertHash(hash)}/payments?limit=200`);
      return Array.isArray(result.data?._embedded?.records) ? result.data._embedded.records : [];
    },

    async getAccount(address) {
      if (typeof address !== "string" || !ADDRESS_RE.test(address)) {
        throw new TypeError("account must be a Pi public address (G...)");
      }
      const result = await request(`/accounts/${address}`, { allow404: true });
      return { found: result.status !== 404, account: result.data, status: result.status };
    },

    async getLatestLedger() {
      const result = await request("/ledgers?order=desc&limit=1");
      return result.data?._embedded?.records?.[0] ?? null;
    },
  };
}
