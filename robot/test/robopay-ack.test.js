import assert from "node:assert/strict";
import test from "node:test";

import { buildRoboPayDispatch, signRoboPayAck, verifyRoboPayAck } from "../packages/adapters/robopay.js";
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
