import test from "node:test";
import assert from "node:assert/strict";

import { createPiPlatformClient, PiPlatformError } from "../packages/pi/src/platform.js";

function recorder() {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      async text() {
        return JSON.stringify({ ok: true });
      },
    };
  };
  return { calls, fetchImpl };
}

const API_KEY = "test-server-key-123456";

test("the Pi Platform client refuses to load in a browser-like runtime", () => {
  globalThis.window = {};
  try {
    assert.throws(() => createPiPlatformClient({ apiKey: API_KEY }), /server-side only/);
  } finally {
    delete globalThis.window;
  }
});

test("the Pi Platform client requires an API key", () => {
  assert.throws(() => createPiPlatformClient({ apiKey: "" }), /apiKey is required/);
  assert.throws(() => createPiPlatformClient({ apiKey: "short" }), /apiKey is required/);
  assert.throws(() => createPiPlatformClient(), /apiKey is required/);
});

test("approve, complete, cancel and reads use the documented endpoints", async () => {
  const { calls, fetchImpl } = recorder();
  const client = createPiPlatformClient({ apiKey: API_KEY, fetchImpl, baseUrl: "https://api.example/v2/" });
  assert.equal(client.baseUrl, "https://api.example/v2");

  await client.getPayment("pay_1");
  assert.equal(calls[0].url, "https://api.example/v2/payments/pay_1");
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.headers.Authorization, `Key ${API_KEY}`);

  await client.approvePayment("pay_1");
  assert.equal(calls[1].url, "https://api.example/v2/payments/pay_1/approve");
  assert.equal(calls[1].init.method, "POST");
  assert.equal(calls[1].init.body, undefined);
  assert.equal(calls[1].init.headers.Authorization, `Key ${API_KEY}`);

  const txid = "f".repeat(64);
  await client.completePayment("pay_1", txid);
  assert.equal(calls[2].url, "https://api.example/v2/payments/pay_1/complete");
  assert.equal(calls[2].init.method, "POST");
  assert.deepEqual(JSON.parse(calls[2].init.body), { txid });
  assert.equal(calls[2].init.headers["Content-Type"], "application/json");

  await client.cancelPayment("pay_1");
  assert.equal(calls[3].url, "https://api.example/v2/payments/pay_1/cancel");
  assert.equal(calls[3].init.method, "POST");

  await client.listIncompleteServerPayments();
  assert.equal(calls[4].url, "https://api.example/v2/payments/incomplete_server_payments");
});

test("completePayment validates the transaction hash before any request", () => {
  const { calls, fetchImpl } = recorder();
  const client = createPiPlatformClient({ apiKey: API_KEY, fetchImpl });
  assert.throws(() => client.completePayment("pay_1", "abc"), /txid/);
  assert.throws(() => client.completePayment("pay_1", "z".repeat(64)), /txid/);
  assert.equal(calls.length, 0);
  assert.throws(() => client.getPayment(""), /paymentId/);
});

test("platform errors carry status and never echo the API key", async () => {
  const fetchImpl = async () => ({
    ok: false,
    status: 401,
    statusText: "Unauthorized",
    async text() {
      return JSON.stringify({ error: "bad credentials" });
    },
  });
  const client = createPiPlatformClient({ apiKey: API_KEY, fetchImpl });
  await assert.rejects(
    () => client.getPayment("pay_1"),
    (error) => {
      assert.ok(error instanceof PiPlatformError);
      assert.equal(error.status, 401);
      assert.match(error.message, /bad credentials/);
      assert.equal(error.message.includes(API_KEY), false);
      assert.equal(String(error.body).includes(API_KEY), false);
      return true;
    }
  );

  const offline = createPiPlatformClient({
    apiKey: API_KEY,
    fetchImpl: async () => {
      throw new Error("connection refused");
    },
  });
  await assert.rejects(() => offline.getPayment("pay_1"), /request failed/);

  const invalidJson = createPiPlatformClient({
    apiKey: API_KEY,
    fetchImpl: async () => ({ ok: true, status: 200, statusText: "OK", async text() { return "not json"; } }),
  });
  assert.deepEqual(await invalidJson.getPayment("pay_1"), null);
});
