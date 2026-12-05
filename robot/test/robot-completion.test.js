import { test } from "node:test";
import assert from "node:assert/strict";

import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation, verifyAuthorization } from "../packages/core/src/robot-guard.js";
import { issueCompletion, verifyCompletion } from "../packages/core/src/robot-completion.js";
import { createOm1ToolRegistry } from "../packages/adapters/om1.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

function setup() {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const sensorSignature = signMeasurement(keys.sensor, task, measurement);
  const authorized = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: { operation: "deliver.parcel", amount: "1.5", destination: keys.destination, measurement, sensorSignature },
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  assert.equal(authorized.ok, true, authorized.error);
  return { keys, task, token, measurement, sensorSignature, authorization: authorized.authorization };
}

test("a completion verifies PASS against its authorization", () => {
  const { keys, authorization } = setup();
  const issued = issueCompletion({
    authorization,
    outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
    sensor: keys.sensor,
    issuer: keys.guard,
    startedAt: NOW + 30,
    finishedAt: NOW + 100,
  });
  assert.equal(issued.ok, true, issued.error);
  const result = verifyCompletion({ completion: issued.completion, authorization, issuerPublicKeys: keys.guardPublicKeys });
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
});

test("an outcome tamper BLOCKs (digest mismatch)", () => {
  const { keys, authorization } = setup();
  const issued = issueCompletion({
    authorization,
    outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
    sensor: keys.sensor,
    issuer: keys.guard,
    startedAt: NOW + 30,
    finishedAt: NOW + 100,
  });
  const forged = structuredClone(issued.completion);
  forged.outcome.value = "999";
  const result = verifyCompletion({ completion: forged, authorization, issuerPublicKeys: keys.guardPublicKeys });
  assert.equal(result.decision, "BLOCK");
});

test("a completion signed by the wrong sensor is refused at issuance", () => {
  const { keys, authorization } = setup();
  const issued = issueCompletion({
    authorization,
    outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
    sensor: keys.merchant,
    issuer: keys.guard,
    startedAt: NOW + 30,
    finishedAt: NOW + 100,
  });
  assert.equal(issued.ok, false);
  assert.equal(issued.code, "SENSOR_MISMATCH");
});

test("a completion outside the authorization window is refused at issuance", () => {
  const { keys, authorization } = setup();
  const issued = issueCompletion({
    authorization,
    outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
    sensor: keys.sensor,
    issuer: keys.guard,
    startedAt: NOW + 30,
    finishedAt: authorization.expiresAt + 60,
  });
  assert.equal(issued.ok, false);
  assert.equal(issued.code, "OUTSIDE_AUTHORIZATION_WINDOW");
});

test("a completion linked to a different authorization BLOCKs", () => {
  const { keys, token, measurement, sensorSignature } = setup();
  const other = authorizeOperation({
    token,
    issuerPublicKeys: keys.guardPublicKeys,
    request: { operation: "deliver.parcel", amount: "1", destination: keys.destination, measurement, sensorSignature },
    issuer: keys.guard,
    nowSeconds: NOW + 25,
  });
  const { authorization } = setup();
  const issued = issueCompletion({
    authorization,
    outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
    sensor: keys.sensor,
    issuer: keys.guard,
    startedAt: NOW + 30,
    finishedAt: NOW + 100,
  });
  const result = verifyCompletion({ completion: issued.completion, authorization: other.authorization, issuerPublicKeys: keys.guardPublicKeys });
  assert.equal(result.decision, "BLOCK");
});

test("the OM1 tool registry authorizes and verifies end to end", async () => {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "7", unit: "kg", timestamp: NOW + 5 };
  const registry = createOm1ToolRegistry({
    token,
    operatorPublicKeys: keys.operatorPublicKeys,
    issuerPublicKeys: keys.guardPublicKeys,
    issuer: keys.guard,
    sensor: keys.sensor,
    nowSeconds: NOW + 20,
  });
  assert.ok(registry.tools.some((tool) => tool.name === "authorize_robot_operation"));

  const decision = await registry.handle({
    name: "authorize_robot_operation",
    parameters: {
      operation: "deliver.parcel",
      amount: "1",
      destination: keys.destination,
      measurement,
      sensorSignature: signMeasurement(keys.sensor, task, measurement),
    },
  });
  assert.equal(decision.allowed, true, JSON.stringify(decision));
  assert.equal(decision.decision, "ALLOW");

  const completion = registry.complete({
    authorization: decision.authorization,
    outcome: { value: "7", unit: "kg", timestamp: NOW + 90 },
    issuer: keys.guard,
    startedAt: NOW + 30,
    finishedAt: NOW + 90,
  });
  assert.equal(completion.ok, true, completion.error);

  const gate = await registry.handle({
    name: "verify_robot_completion",
    parameters: { completion: completion.completion, authorization: decision.authorization },
  });
  assert.equal(gate.allowed, true, JSON.stringify(gate));

  const authorizationCheck = verifyAuthorization({
    authorization: decision.authorization,
    issuerPublicKeys: keys.guardPublicKeys,
    nowSeconds: NOW + 30,
  });
  assert.equal(authorizationCheck.decision, "PASS");
});

test("the OM1 registry refuses an amount over the ceiling", async () => {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "7", unit: "kg", timestamp: NOW + 5 };
  const registry = createOm1ToolRegistry({
    token,
    operatorPublicKeys: keys.operatorPublicKeys,
    issuerPublicKeys: keys.guardPublicKeys,
    issuer: keys.guard,
    sensor: keys.sensor,
    nowSeconds: NOW + 20,
  });
  const decision = await registry.handle({
    name: "authorize_robot_operation",
    parameters: {
      operation: "deliver.parcel",
      amount: "99",
      destination: keys.destination,
      measurement,
      sensorSignature: signMeasurement(keys.sensor, task, measurement),
    },
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.code, "AMOUNT_OVER_LIMIT");
});
