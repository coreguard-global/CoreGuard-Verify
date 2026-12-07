import assert from "node:assert/strict";
import test from "node:test";

import { buildRoboPayDispatch, createHttpRoboPayTunnel, signRoboPayAck, verifyRoboPayAck } from "../packages/adapters/robopay.js";
import { createOm1ToolRegistry } from "../packages/adapters/om1.js";
import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation } from "../packages/core/src/robot-guard.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

async function setup() {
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
  assert.equal(authorized.ok, true, authorized.error);
  const built = buildRoboPayDispatch({ authorization: authorized.authorization, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 30 });
  assert.equal(built.ok, true, built.error);
  return { keys, task, token, authorization: authorized.authorization, dispatch: built.dispatch };
}

test("robot-signed ack verifies against the exact dispatch", async () => {
  const { keys, dispatch } = await setup();
  const signed = signRoboPayAck({ dispatch, robotIssuer: keys.sensor, receivedAt: NOW + 40 });
  assert.equal(signed.ok, true, signed.error);
  const checked = verifyRoboPayAck({ ack: signed.ack, dispatch, robotPublicKeyHex: keys.sensor.publicKeyHex, nowSeconds: NOW + 50 });
  assert.equal(checked.decision, "PASS", JSON.stringify(checked.reasons));
});

test("forged, mismatched, stale and malformed acks BLOCK", async () => {
  const { keys, dispatch } = await setup();
  const { ack } = signRoboPayAck({ dispatch, robotIssuer: keys.sensor, receivedAt: NOW + 40 });
  const verify = (overrides = {}) => verifyRoboPayAck({
    ack,
    dispatch,
    robotPublicKeyHex: keys.sensor.publicKeyHex,
    nowSeconds: NOW + 50,
    ...overrides,
  });

  // Wrong signer (operator key instead of robot sensor key).
  const wrongSigner = signRoboPayAck({ dispatch, robotIssuer: keys.operator, receivedAt: NOW + 40 }).ack;
  assert.equal(verify({ ack: wrongSigner }).decision, "BLOCK");

  // Tampered ack core (digest no longer matches).
  const tampered = structuredClone(ack);
  tampered.robotId = "robot-999";
  assert.equal(verify({ ack: tampered }).decision, "BLOCK");

  // Ack for a different dispatch.
  const other = signRoboPayAck({ dispatch: { ...dispatch, amountPi: "0.01" }, robotIssuer: keys.sensor, receivedAt: NOW + 40 }).ack;
  const otherCheck = verify({ ack: other });
  assert.equal(otherCheck.decision, "BLOCK");
  assert.ok(otherCheck.reasons.some((r) => r.code === "DISPATCH_DIGEST_MATCH"));

  // Stale ack (received long before now) and future ack beyond skew.
  assert.equal(verify({ nowSeconds: NOW + 40 + 301 }).decision, "BLOCK");
  assert.equal(verify({ nowSeconds: NOW }).decision, "BLOCK");

  // Malformed shapes never throw.
  for (const bad of [null, {}, { v: "ROBOPAY/1" }, "junk"]) {
    assert.equal(verify({ ack: bad }).decision, "BLOCK");
  }
  assert.equal(verify({ robotPublicKeyHex: null }).decision, "BLOCK");
});

test("OM1 verify_robot_ack tool gates on the same checks", async () => {
  const { keys, token, dispatch } = await setup();
  const registry = createOm1ToolRegistry({
    token,
    issuerPublicKeys: keys.guardPublicKeys,
    operatorPublicKeys: keys.operatorPublicKeys,
    issuer: keys.guard,
    sensor: keys.sensor,
    nowSeconds: NOW + 50,
  });
  assert.ok(registry.tools.some((tool) => tool.name === "verify_robot_ack"));

  const { ack } = signRoboPayAck({ dispatch, robotIssuer: keys.sensor, receivedAt: NOW + 40 });
  const good = await registry.handle({ name: "verify_robot_ack", parameters: { dispatch, ack } });
  assert.equal(good.allowed, true, good.error);

  const forged = structuredClone(ack);
  forged.signature = "00".repeat(64);
  const bad = await registry.handle({ name: "verify_robot_ack", parameters: { dispatch, ack: forged } });
  assert.equal(bad.allowed, false);
  assert.equal(bad.decision, "BLOCK");
});

test("MCP verify_robot_ack tool gates on the same checks", async () => {
  const { createHash } = await import("node:crypto");
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { handleRpc, createGuardTools } = await import("../packages/mcp/server.mjs");

  const { keys, token, dispatch } = await setup();
  const { ack } = signRoboPayAck({ dispatch, robotIssuer: keys.sensor, receivedAt: NOW + 40 });

  const dir = mkdtempSync(join(tmpdir(), "cg-mcp-ack-"));
  try {
    const tokenFile = join(dir, "token.json");
    const guardSeedFile = join(dir, "guard.seed");
    writeFileSync(tokenFile, JSON.stringify(token));
    writeFileSync(guardSeedFile, createHash("sha256").update("coreguard-robot-test:guard-mcp-ack").digest("hex"));
    const tools = createGuardTools({
      PI_ROBOT_TOKEN_FILE: tokenFile,
      PI_ROBOT_OPERATOR_PUBLIC_KEYS: keys.operator.publicKeyHex,
      PI_ROBOT_GUARD_SEED_FILE: guardSeedFile,
      PI_ROBOT_NOW_SECONDS: String(NOW + 50),
    });

    const listed = handleRpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { tools });
    assert.ok(listed.result.tools.some((tool) => tool.name === "verify_robot_ack"));

    const call = (ackValue) => handleRpc(
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "verify_robot_ack", arguments: { dispatch, ack: ackValue, robotPublicKeyHex: keys.sensor.publicKeyHex } } },
      { tools },
    );
    const goodPayload = JSON.parse(call(ack).result.content[0].text);
    assert.equal(goodPayload.allowed, true, JSON.stringify(goodPayload));

    const forged = structuredClone(ack);
    forged.signature = "00".repeat(64);
    const badPayload = JSON.parse(call(forged).result.content[0].text);
    assert.equal(badPayload.allowed, false);
    assert.equal(badPayload.decision, "BLOCK");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HTTP tunnel client POSTs the dispatch and returns the signed ack", async () => {
  const { keys, dispatch } = await setup();
  const { ack } = signRoboPayAck({ dispatch, robotIssuer: keys.sensor, receivedAt: NOW + 40 });
  const calls = [];
  const tunnel = createHttpRoboPayTunnel({
    baseUrl: "https://tunnel.example.test/",
    robotPublicKeyHex: keys.sensor.publicKeyHex,
    fetchImpl: async (url, opts) => {
      calls.push({ url, opts });
      return { ok: true, status: 200, json: async () => ({ ack }) };
    },
  });
  const returned = await tunnel.acknowledge(dispatch);
  assert.deepEqual(returned, ack);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://tunnel.example.test/dispatch");
  assert.equal(calls[0].opts.method, "POST");
  assert.equal(JSON.parse(calls[0].opts.body).kind, "TASK_DISPATCH");
  const checked = verifyRoboPayAck({ ack: returned, dispatch, robotPublicKeyHex: keys.sensor.publicKeyHex, nowSeconds: NOW + 50 });
  assert.equal(checked.decision, "PASS");
});

test("HTTP tunnel client surfaces typed failures (HTTP status, network, malformed ack)", async () => {
  const { keys, dispatch } = await setup();
  const withFetch = (fetchImpl) => createHttpRoboPayTunnel({ baseUrl: "https://tunnel.example.test", robotPublicKeyHex: keys.sensor.publicKeyHex, fetchImpl });

  await assert.rejects(
    () => withFetch(async () => ({ ok: false, status: 503, json: async () => ({}) })).acknowledge(dispatch),
    (e) => e.code === "TUNNEL_HTTP_ERROR" && /503/.test(e.message),
  );
  await assert.rejects(
    () => withFetch(async () => { throw new Error("ECONNREFUSED"); }).acknowledge(dispatch),
    (e) => e.code === "TUNNEL_UNREACHABLE",
  );
  await assert.rejects(
    () => withFetch(async () => ({ ok: true, status: 200, json: async () => ({ nope: true }) })).acknowledge(dispatch),
    (e) => e.code === "MALFORMED_ACK_RESPONSE",
  );
  assert.throws(() => createHttpRoboPayTunnel({ robotPublicKeyHex: keys.sensor.publicKeyHex }), (e) => e.code === "MALFORMED_INPUT");
});
