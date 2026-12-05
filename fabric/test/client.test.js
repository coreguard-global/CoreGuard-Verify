import { test } from "node:test";
import assert from "node:assert/strict";

import { authHeader, fabricHeaders, parseErrorEnvelope, assertFabricResponse, FabricError } from "../packages/core/src/client.js";
import { jsonRpcRequest, toolCallRequest, initializeRequest, validateJsonRpcResponse, toolText } from "../packages/core/src/mcp.js";
import { robotTaskFromOffer } from "../packages/core/src/offer-task.js";

test("auth uses the FABRIC schemes, never Bearer", () => {
  assert.equal(authHeader({ apiKey: "k" }), "ApiKey k");
  assert.equal(authHeader({ sessionToken: "s" }), "Session s");
  assert.equal(authHeader({ apiKey: "k", sessionToken: "s" }), "ApiKey k");
  assert.throws(() => authHeader({}), /apiKey or sessionToken/);
});

test("mutating calls get an idempotency key, GETs do not", () => {
  const post = fabricHeaders({ apiKey: "k", method: "POST" });
  assert.match(post["Idempotency-Key"], /^[0-9a-f-]{36}$/);
  const fixed = fabricHeaders({ method: "POST", idempotencyKey: "retry-1" });
  assert.equal(fixed["Idempotency-Key"], "retry-1");
  assert.equal(fabricHeaders({ method: "GET" })["Idempotency-Key"], undefined);
  assert.equal(post.Authorization, "ApiKey k");
});

test("the canonical error envelope becomes a typed error", () => {
  const body = { error: { code: "insufficient_credits", message: "not enough credits", details: { needed: 5 } } };
  const parsed = parseErrorEnvelope(body, 402);
  assert.ok(parsed instanceof FabricError);
  assert.equal(parsed.code, "insufficient_credits");
  assert.equal(parsed.status, 402);
  assert.deepEqual(parsed.details, { needed: 5 });
  assert.equal(parseErrorEnvelope({ message: "plain" }, 500), null);
  assert.throws(() => assertFabricResponse({ status: 402, body }), (err) => err.code === "insufficient_credits");
  assert.throws(() => assertFabricResponse({ status: 500, body: null }), (err) => err.code === "http_500");
  assert.equal(assertFabricResponse({ status: 200, body: { ok: true } }).ok, true);
});

test("JSON-RPC envelopes are well formed", () => {
  const init = initializeRequest();
  assert.equal(init.jsonrpc, "2.0");
  assert.equal(init.method, "initialize");
  const call = toolCallRequest({ id: 7, name: "fabric_get_offers", args: { view: "list" } });
  assert.deepEqual(call, { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "fabric_get_offers", arguments: { view: "list" } } });
  assert.throws(() => jsonRpcRequest({ method: "" }), /method/);
  assert.throws(() => toolCallRequest({ name: "" }), /tool name/);
});

test("JSON-RPC responses are validated, errors included", () => {
  assert.deepEqual(validateJsonRpcResponse({ jsonrpc: "2.0", id: 7, result: { ok: true } }, 7), { ok: true, result: { ok: true } });
  assert.equal(validateJsonRpcResponse({ jsonrpc: "2.0", id: 7, error: { code: -32601, message: "no method" } }, 7).rpcCode, -32601);
  assert.equal(validateJsonRpcResponse({ jsonrpc: "2.0", id: 8, result: {} }, 7).ok, false);
  assert.equal(validateJsonRpcResponse(null, 7).ok, false);
  assert.equal(validateJsonRpcResponse({ id: 7, result: {} }, 7).ok, false);
});

test("tool text output is extracted", () => {
  assert.equal(
    toolText({ content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }] }),
    "a\nb"
  );
  assert.equal(toolText({}), null);
});

test("an accepted offer becomes a signed-ready RobotTask with provenance", () => {
  const result = robotTaskFromOffer({
    offer: { id: "off_1" },
    unit: { id: "unit_9", categoryId: "cat_delivery" },
    price: { amount: "1.5", currency: "PI" },
    robot: { robotId: "robot-7", payee: "GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD", sensorPublicKeyHex: "a".repeat(64) },
    limits: { operation: "deliver.parcel", amountMaxPerOperation: "2", amountMaxPerDay: "10", maxTtlSeconds: 3600 },
    nowSeconds: 1_800_000_000,
  });
  assert.deepEqual(Object.keys(result.task).sort(), [
    "amountMaxPerDay",
    "amountMaxPerOperation",
    "destination",
    "expiresAt",
    "issuedAt",
    "maxTtlSeconds",
    "network",
    "operation",
    "robotId",
    "sensorPublicKeyHex",
    "v",
  ]);
  assert.equal(result.task.amountMaxPerOperation, "2");
  assert.equal(result.task.expiresAt, 1_800_003_600);
  assert.equal(result.provenance.offerId, "off_1");
  assert.equal(result.provenance.agreedPrice, "1.5");
});

test("a non-Pi price is refused", () => {
  assert.throws(
    () =>
      robotTaskFromOffer({
        offer: { id: "off_1" },
        price: { amount: "5", currency: "USDC" },
        robot: { robotId: "r", payee: "G", sensorPublicKeyHex: "a".repeat(64) },
        limits: { operation: "deliver.parcel" },
        nowSeconds: 1,
      }),
    /only authorizes PI/
  );
});
