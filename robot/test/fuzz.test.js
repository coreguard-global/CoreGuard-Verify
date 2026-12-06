import { test } from "node:test";
import assert from "node:assert/strict";

import { issueCapabilityToken, verifyCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation, verifyAuthorization } from "../packages/core/src/robot-guard.js";
import { issueCompletion, verifyCompletion } from "../packages/core/src/robot-completion.js";
import { handleRpc } from "../packages/mcp/server.mjs";
import { decodePaymentSignature, encodePaymentSignature } from "../../x402/packages/core/src/headers.js";
import { verifyWebhookSignature } from "../../fabric/packages/core/src/webhooks.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

/** Deterministic PRNG so a fuzz failure reproduces exactly. */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function flipHex(value, rand) {
  const index = Math.floor(rand() * value.length);
  const replacement = "0123456789abcdef"[Math.floor(rand() * 16)];
  const current = value[index];
  const next = replacement === current ? (replacement === "0" ? "1" : "0") : replacement;
  return value.slice(0, index) + next + value.slice(index + 1);
}

function mutateText(value, rand) {
  const index = Math.floor(rand() * value.length);
  return value.slice(0, index) + (rand() < 0.5 ? "X" : "9") + value.slice(index);
}

function build() {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const authorized = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: { operation: "deliver.parcel", amount: "1.5", destination: keys.destination, measurement, sensorSignature: signMeasurement(keys.sensor, task, measurement) },
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  const completion = issueCompletion({
    authorization: authorized.authorization,
    outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
    sensor: keys.sensor,
    issuer: keys.guard,
    startedAt: NOW + 30,
    finishedAt: NOW + 100,
  }).completion;
  return { keys, token, authorization: authorized.authorization, completion };
}

test("deterministic mutation fuzz: mutated secrets never pass and nothing throws", () => {
  const { keys, token, authorization, completion } = build();
  const rand = mulberry32(20261206);
  const failures = [];
  let runs = 0;
  const guard = (label, fn) => {
    runs += 1;
    try {
      return fn();
    } catch (err) {
      failures.push(`${label} threw: ${err.message}`);
      return null;
    }
  };

  // Capability tokens: any single-field mutation must BLOCK.
  const tokenFields = ["digest", "signature", "amountMaxPerDay", "robotId", "sensorPublicKeyHex", "destination"];
  for (let i = 0; i < 120; i += 1) {
    const field = tokenFields[Math.floor(rand() * tokenFields.length)];
    const mutated = structuredClone(token);
    mutated[field] = field.includes("digest") || field.includes("signature") || field === "sensorPublicKeyHex"
      ? flipHex(String(mutated[field]), rand)
      : mutateText(String(mutated[field]), rand);
    const result = guard(`token#${i}:${field}`, () =>
      verifyCapabilityToken({ token: mutated, issuerPublicKeys: keys.operatorPublicKeys, nowSeconds: NOW + 30 }));
    if (result && result.decision !== "BLOCK") failures.push(`token#${i}:${field} was ${result.decision}`);
  }

  // Authorizations: amount, destination or receipt signature mutations BLOCK.
  for (let i = 0; i < 120; i += 1) {
    const mutated = structuredClone(authorization);
    const pick = Math.floor(rand() * 3);
    if (pick === 0) mutated.amount = mutateText(mutated.amount, rand);
    else if (pick === 1) mutated.destination = mutateText(mutated.destination, rand);
    else mutated.receipt.signature = flipHex(mutated.receipt.signature, rand);
    const result = guard(`authorization#${i}`, () =>
      verifyAuthorization({ authorization: mutated, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 30 }));
    if (result && result.decision !== "BLOCK") failures.push(`authorization#${i} was ${result.decision}`);
  }

  // Completions: outcome or signature mutations BLOCK.
  for (let i = 0; i < 80; i += 1) {
    const mutated = structuredClone(completion);
    if (rand() < 0.5) mutated.outcome = { ...mutated.outcome, value: mutateText(String(mutated.outcome.value), rand) };
    else mutated.signature = flipHex(mutated.signature, rand);
    const result = guard(`completion#${i}`, () =>
      verifyCompletion({ completion: mutated, authorization, issuerPublicKeys: keys.guardPublicKeys }));
    if (result && result.decision !== "BLOCK") failures.push(`completion#${i} was ${result.decision}`);
  }

  // Header decoding: garbage in, {ok:boolean} out, never a throw.
  const validHeader = encodePaymentSignature({ x402Version: 2, resource: { url: "u" }, accepted: {}, payload: { receipt: {}, intent: {} } });
  for (let i = 0; i < 120; i += 1) {
    const pick = Math.floor(rand() * 3);
    const input = pick === 0 ? mutateText(validHeader, rand) : pick === 1 ? "!!!not-base64!!!" : Buffer.from(`{"x":${i}}`).toString("base64");
    const result = guard(`header#${i}`, () => decodePaymentSignature(input));
    if (result && typeof result.ok !== "boolean") failures.push(`header#${i} returned no ok flag`);
  }

  // Webhook verification: a mutated signature never verifies.
  for (let i = 0; i < 80; i += 1) {
    const mutated = { "x-fabric-timestamp": String(NOW), "x-fabric-signature": `t=${NOW},v1=${flipHex("a".repeat(64), rand)}` };
    const result = guard(`webhook#${i}`, () => verifyWebhookSignature('{"id":1}', mutated, "secret", { now: NOW }));
    if (result && result.ok !== false) failures.push(`webhook#${i} verified`);
  }

  // MCP framing: arbitrary objects in, a JSON-RPC answer (or null) out.
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "authorize_robot_operation", arguments: {} } },
    { jsonrpc: "2.0", id: 3, method: "tools/list" },
  ];
  for (let i = 0; i < 120; i += 1) {
    const base = structuredClone(requests[Math.floor(rand() * requests.length)]);
    const mutation = Math.floor(rand() * 4);
    if (mutation === 0) base.method = mutateText(base.method, rand);
    else if (mutation === 1) delete base.params;
    else if (mutation === 2) base.jsonrpc = "1.0";
    else base.params = [null, 42, "x"][Math.floor(rand() * 3)];
    const result = guard(`mcp#${i}`, () => handleRpc(base, { tools: {} }));
    if (result !== null && (typeof result !== "object" || result.jsonrpc !== "2.0")) {
      failures.push(`mcp#${i} returned a malformed response`);
    }
  }

  assert.ok(runs >= 600, `expected at least 600 fuzz runs, got ${runs}`);
  assert.deepEqual(failures, [], failures.join("; "));
});
