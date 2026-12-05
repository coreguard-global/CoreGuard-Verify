import test from "node:test";
import assert from "node:assert/strict";

import { createHorizon, HorizonError } from "../packages/pi/src/horizon.js";
import { publicKeyToStrKey } from "../packages/core/src/keys.js";
import { createIssuer } from "../packages/core/src/issuer.js";
import { seed } from "./fixtures.js";

const HASH = "c".repeat(64);
const ADDRESS = publicKeyToStrKey(createIssuer({ seedHex: seed("horizon-address") }).publicKeyHex);

function fetchReturning(status, body) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    async json() {
      if (typeof body === "string") throw new Error("not json");
      return body;
    },
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    },
  });
}

test("Horizon adapter reads transactions, payments and accounts", async () => {
  const requests = [];
  const horizon = createHorizon({
    network: "testnet",
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      if (url.endsWith(`/transactions/${HASH}`)) return fetchReturning(200, { hash: HASH, successful: true })();
      if (url.endsWith(`/transactions/${HASH}/payments?limit=200`)) {
        return fetchReturning(200, { _embedded: { records: [{ id: "op-1", type: "payment" }] } })();
      }
      if (url.endsWith(`/accounts/${ADDRESS}`)) return fetchReturning(200, { id: ADDRESS })();
      return fetchReturning(200, { _embedded: { records: [{ sequence: 9 }] } })();
    },
  });

  assert.equal(horizon.network, "pinet:testnet");
  assert.equal(horizon.baseUrl, "https://api.testnet.minepi.com");
  assert.deepEqual((await horizon.getTransaction(HASH)).tx, { hash: HASH, successful: true });
  assert.deepEqual(await horizon.getTransactionPayments(HASH), [{ id: "op-1", type: "payment" }]);
  assert.deepEqual((await horizon.getAccount(ADDRESS)).account, { id: ADDRESS });
  assert.deepEqual(await horizon.getLatestLedger(), { sequence: 9 });
  assert.equal(requests[0].init.method, "GET");
  assert.equal(requests[0].init.headers.Accept, "application/json");
});

test("a 404 is a normal absence for transaction and account reads", async () => {
  const horizon = createHorizon({
    network: "testnet",
    baseUrl: "https://example.invalid",
    fetchImpl: fetchReturning(404, { status: 404 }),
  });
  assert.deepEqual(await horizon.getTransaction(HASH), { found: false, tx: null, status: 404 });
  assert.deepEqual(await horizon.getAccount(ADDRESS), { found: false, account: null, status: 404 });
});

test("a 404 on payment operations is an error, not an empty list", async () => {
  const horizon = createHorizon({ network: "testnet", fetchImpl: fetchReturning(404, "missing") });
  await assert.rejects(() => horizon.getTransactionPayments(HASH), (error) => {
    assert.ok(error instanceof HorizonError);
    assert.equal(error.status, 404);
    return true;
  });
});

test("Horizon validates inputs before any request", async () => {
  let requested = false;
  const horizon = createHorizon({
    network: "testnet",
    fetchImpl: async () => {
      requested = true;
      return fetchReturning(200, {})();
    },
  });
  await assert.rejects(() => horizon.getTransaction("short"), /64 lowercase hex/);
  await assert.rejects(() => horizon.getTransaction("G".repeat(64)), /64 lowercase hex/);
  await assert.rejects(() => horizon.getAccount("Gshort"), /public address/);
  assert.equal(requested, false);
});

test("Horizon surfaces server and transport failures as HorizonError", async () => {
  const serverError = createHorizon({
    network: "testnet",
    fetchImpl: fetchReturning(503, "try later"),
  });
  await assert.rejects(() => serverError.getTransaction(HASH), (error) => {
    assert.ok(error instanceof HorizonError);
    assert.equal(error.status, 503);
    assert.match(error.body, /try later/);
    return true;
  });

  const transport = createHorizon({
    network: "testnet",
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  await assert.rejects(() => transport.getTransaction(HASH), /request failed/);

  const invalidJson = createHorizon({ network: "testnet", fetchImpl: fetchReturning(200, "not json") });
  await assert.rejects(() => invalidJson.getTransaction(HASH), /invalid JSON/);

  assert.throws(() => createHorizon({ network: "nope" }), /unknown network/);
});

test("mainnet is reachable only through its explicit constant", () => {
  const horizon = createHorizon({ network: "mainnet", fetchImpl: async () => fetchReturning(200, {})() });
  assert.equal(horizon.network, "pinet:mainnet");
  assert.equal(horizon.baseUrl, "https://api.mainnet.minepi.com");
});
