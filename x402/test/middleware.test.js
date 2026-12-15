import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

import { createFacilitator, sandboxSettler, createMemoryReplayStore } from "../packages/core/src/facilitator.js";
import { createX402Middleware, createFacilitatorServer, createFacilitatorClient } from "../packages/core/src/middleware.js";
import { createPayingFetch, settlementOf } from "../packages/core/src/client.js";
import { encodePaymentSignature, encodePaymentRequired } from "../packages/core/src/headers.js";
import { setup, NOW } from "./fixtures.js";

function stack(overrides = {}) {
  const fixture = setup({ amount: "1.5", price: "1.5", ...overrides });
  const facilitator = createFacilitator({
    issuerPublicKeys: fixture.issuerPublicKeys,
    settler: sandboxSettler(),
    replayStore: createMemoryReplayStore(),
    nowSeconds: NOW + 30,
  });
  const middleware = createX402Middleware({
    facilitator,
    accepts: [fixture.requirements],
    resource: { url: "https://api.example.com/robot-action" },
    handler: async () => ({ status: 200, body: { delivered: true } }),
  });
  return { fixture, facilitator, middleware };
}

test("no payment header gets a 402 with PAYMENT-REQUIRED", async () => {
  const { middleware } = stack();
  const result = await middleware.process({ headers: {} });
  assert.equal(result.status, 402);
  assert.ok(result.headers["PAYMENT-REQUIRED"]);
  assert.equal(result.body.x402Version, 2);
  assert.equal(result.body.accepts.length, 1);
});

test("a valid payload runs the handler and carries PAYMENT-RESPONSE", async () => {
  const { fixture, middleware } = stack();
  const result = await middleware.process({ headers: { "PAYMENT-SIGNATURE": encodePaymentSignature(fixture.paymentPayload) } });
  assert.equal(result.status, 200);
  assert.equal(result.body.delivered, true);
  const settlement = JSON.parse(Buffer.from(result.headers["PAYMENT-RESPONSE"], "base64").toString("utf8"));
  assert.equal(settlement.success, true);
  assert.match(settlement.transaction, /^sandbox:/);
});

test("a replay is refused by the middleware", async () => {
  const { fixture, middleware } = stack();
  const headers = { "PAYMENT-SIGNATURE": encodePaymentSignature(fixture.paymentPayload) };
  assert.equal((await middleware.process({ headers })).status, 200);
  const replay = await middleware.process({ headers });
  assert.equal(replay.status, 402);
  assert.match(replay.body.error, /duplicate_settlement/);
});

test("a malformed or invalid payload stays a 402", async () => {
  const { fixture, middleware } = stack();
  const badHeader = await middleware.process({ headers: { "PAYMENT-SIGNATURE": "not-base64!!" } });
  assert.equal(badHeader.status, 402);
  const tampered = structuredClone(fixture.paymentPayload);
  tampered.accepted.amount = "1";
  const invalid = await middleware.process({ headers: { "PAYMENT-SIGNATURE": encodePaymentSignature(tampered) } });
  assert.equal(invalid.status, 402);
  assert.match(invalid.body.error, /amount_mismatch|invalid_pi_receipt|invalid_payment_requirements/);
});

test("a failing handler does not settle the payment", async () => {
  const { fixture, facilitator, middleware } = stack();
  await assert.rejects(
    middleware.process({
      headers: { "PAYMENT-SIGNATURE": encodePaymentSignature(fixture.paymentPayload) },
      handler: async () => {
        throw new Error("boom");
      },
    }),
    /boom/
  );
  assert.equal(facilitator.replayStore.size(), 0);
});

test("the facilitator HTTP surface speaks /verify and /settle", async () => {
  const { fixture, facilitator } = stack();
  const server = createFacilitatorServer({ facilitator });
  const missing = await server({ path: "/verify", body: {} });
  assert.equal(missing.status, 400);
  const verified = await server({
    path: "/verify",
    body: { paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements },
  });
  assert.equal(verified.status, 200);
  assert.equal(verified.body.isValid, true);
  const settled = await server({
    path: "/settle",
    body: { paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements },
  });
  assert.equal(settled.body.success, true);
  assert.equal((await server({ path: "/nope", body: {} })).status, 404);
});

test("the paying client retries once with a signed payload", async () => {
  const { fixture } = stack();
  let paidHeader = null;
  const fakeFetch = async (input, init = {}) => {
    const headers = new Headers(init.headers);
    paidHeader = headers.get("PAYMENT-SIGNATURE");
    if (!paidHeader) {
      return new Response(JSON.stringify({ x402Version: 2, accepts: [fixture.requirements], resource: { url: String(input) } }), {
        status: 402,
        headers: { "Content-Type": "application/json", "PAYMENT-REQUIRED": encodePaymentRequired({ x402Version: 2, accepts: [fixture.requirements], resource: { url: String(input) } }) },
      });
    }
    return new Response(JSON.stringify({ delivered: true }), {
      status: 200,
      headers: { "PAYMENT-RESPONSE": Buffer.from(JSON.stringify({ success: true, transaction: "sandbox:1", network: "pinet:testnet" })).toString("base64") },
    });
  };
  const payingFetch = createPayingFetch({ signer: async ({ requirements }) => ({ ...fixture.paymentPayload, accepted: requirements }), fetchImpl: fakeFetch });
  const response = await payingFetch("https://api.example.com/robot-action");
  assert.equal(response.status, 200);
  assert.ok(paidHeader);
  assert.equal(settlementOf(response)?.transaction, "sandbox:1");
});

test("the paying client refuses when the signer declines", async () => {
  const { fixture } = stack();
  const fakeFetch = async () =>
    new Response(JSON.stringify({ x402Version: 2, accepts: [fixture.requirements], resource: { url: "u" } }), { status: 402 });
  const payingFetch = createPayingFetch({ signer: () => null, fetchImpl: fakeFetch });
  assert.equal((await payingFetch("https://api.example.com/robot-action")).status, 402);
});

test("an end-to-end HTTP exchange over a real socket", async () => {  const { fixture, facilitator } = stack();
  const middleware = createX402Middleware({
    facilitator,
    accepts: [fixture.requirements],
    resource: { url: "http://127.0.0.1/resource" },
    handler: async () => ({ status: 200, body: { ok: true } }),
  });
  const server = createServer(async (req, res) => {
    const result = await middleware.process({ headers: req.headers });
    res.writeHead(result.status, { "Content-Type": "application/json", ...result.headers });
    res.end(JSON.stringify(result.body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/resource`;
  try {
    const first = await fetch(url);
    assert.equal(first.status, 402);
    assert.ok(first.headers.get("payment-required"));
    const second = await fetch(url, { headers: { "PAYMENT-SIGNATURE": encodePaymentSignature(fixture.paymentPayload) } });
    assert.equal(second.status, 200);
    assert.equal((await second.json()).ok, true);
    assert.ok(second.headers.get("payment-response"));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the facilitator client talks to a facilitator server over HTTP", async () => {
  const { fixture, facilitator } = stack();
  const surface = createFacilitatorServer({ facilitator });
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const result = await surface({ path: req.url, body: raw ? JSON.parse(raw) : null });
    res.writeHead(result.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(result.body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const client = createFacilitatorClient({ url });
    const verified = await client.verify({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
    assert.equal(verified.isValid, true, verified.invalidReason);
    const settled = await client.settle({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
    assert.equal(settled.success, true, settled.errorReason);
    const replay = await client.settle({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
    assert.equal(replay.success, false);
    assert.equal(replay.errorReason, "duplicate_settlement");
    await assert.rejects(createFacilitatorClient({ url: "http://127.0.0.1:1" }).verify({}), /facilitator|fetch|ECONNREFUSED/);
    assert.throws(() => createFacilitatorClient({ url: "not-a-url" }), /http/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a failed handler is not charged", async () => {
  const { fixture, facilitator } = stack();
  let settled = 0;
  const middleware = createX402Middleware({
    facilitator: { verify: (a) => facilitator.verify(a), settle: async (a) => { settled += 1; return facilitator.settle(a); } },
    accepts: [fixture.requirements],
    resource: { url: "https://api.example.com/robot-action" },
    handler: async () => ({ status: 500, body: { error: "boom" } }),
  });
  const result = await middleware.process({ headers: { "PAYMENT-SIGNATURE": encodePaymentSignature(fixture.paymentPayload) } });
  assert.equal(result.status, 500);
  assert.equal(settled, 0);
  assert.equal(result.headers["PAYMENT-RESPONSE"], undefined);
});

test("a facilitator whose verify returns a Promise is accepted", async () => {
  const { fixture, facilitator } = stack();
  const middleware = createX402Middleware({
    facilitator: { verify: async (a) => facilitator.verify(a), settle: (a) => facilitator.settle(a) },
    accepts: [fixture.requirements],
    resource: { url: "https://api.example.com/robot-action" },
    handler: async () => ({ status: 200, body: { delivered: true } }),
  });
  const result = await middleware.process({ headers: { "PAYMENT-SIGNATURE": encodePaymentSignature(fixture.paymentPayload) } });
  assert.equal(result.status, 200);
  assert.equal(result.body.delivered, true);
});
