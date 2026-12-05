import { test } from "node:test";
import assert from "node:assert/strict";

import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation, verifyAuthorization, auditChain } from "../packages/core/src/robot-guard.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

function setup() {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  return {
    keys,
    task,
    token,
    measurement,
    sensorSignature: signMeasurement(keys.sensor, task, measurement),
  };
}

function request(overrides = {}) {
  return {
    operation: "deliver.parcel",
    amount: "1.5",
    destination: null, // filled by caller
    measurement: null,
    sensorSignature: null,
    ...overrides,
  };
}

test("authorize issues a PIAR/1-bound authorization that verifies PASS", async () => {
  const { keys, token, measurement, sensorSignature } = setup();
  const result = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: request({ destination: keys.destination, measurement, sensorSignature }),
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.authorization.amount, "1.5");
  assert.equal(result.authorization.receipt.binding.kind, "PAYMENT");

  const verified = verifyAuthorization({
    authorization: result.authorization,
    issuerPublicKeys: keys.guardPublicKeys,
    nowSeconds: NOW + 30,
  });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons));
  assert.equal(verified.executionProof, "NOT_INCLUDED");
});

test("over the per-operation ceiling is refused", () => {
  const { keys, token, measurement, sensorSignature } = setup();
  const result = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: request({ amount: "2.0000001", destination: keys.destination, measurement, sensorSignature }),
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "AMOUNT_OVER_LIMIT");
});

test("over the daily ceiling is refused", () => {
  const { keys, token, measurement, sensorSignature } = setup();
  const result = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: request({ destination: keys.destination, measurement, sensorSignature }),
    issuer: keys.guard,
    nowSeconds: NOW + 20,
    spentToday: "9",
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "DAILY_LIMIT_EXCEEDED");
});

test("a wrong operation is refused", () => {
  const { keys, token, measurement, sensorSignature } = setup();
  const result = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: request({ operation: "fly.home", destination: keys.destination, measurement, sensorSignature }),
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  assert.equal(result.code, "OPERATION_MISMATCH");
});

test("an invalid sensor signature is refused", () => {
  const { keys, token, measurement } = setup();
  const result = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: request({ destination: keys.destination, measurement, sensorSignature: "0".repeat(128) }),
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  assert.equal(result.code, "SENSOR_SIGNATURE_INVALID");
});

test("a tampered authorization envelope BLOCKs", () => {
  const { keys, token, measurement, sensorSignature } = setup();
  const issued = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: request({ destination: keys.destination, measurement, sensorSignature }),
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  const forged = structuredClone(issued.authorization);
  forged.amount = "0.1";
  const result = verifyAuthorization({ authorization: forged, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 30 });
  assert.equal(result.decision, "BLOCK");
});

test("auditChain verifies a day of authorizations and totals them", () => {
  const { keys, token, measurement, sensorSignature } = setup();
  const times = [20, 40, 60];
  const authorizations = times.map((offset) =>
    authorizeOperation({
      token,
      issuerPublicKeys: keys.operatorPublicKeys,
      request: request({ destination: keys.destination, measurement, sensorSignature }),
      issuer: keys.guard,
      nowSeconds: NOW + offset,
      spentToday: "0",
    }).authorization
  );
  const audit = auditChain({ authorizations, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 100 });
  assert.equal(audit.decision, "PASS", JSON.stringify(audit.reasons));
  assert.equal(audit.total, "4.5");
  assert.equal(audit.count, 3);
});

test("auditChain BLOCKs when the total breaks the daily ceiling", () => {
  const { keys, token, measurement, sensorSignature } = setup();
  const mk = (nowSeconds) =>
    authorizeOperation({
      token,
      issuerPublicKeys: keys.operatorPublicKeys,
      request: request({ amount: "2", destination: keys.destination, measurement, sensorSignature }),
      issuer: keys.guard,
      nowSeconds,
      spentToday: "0",
    }).authorization;
  const authorizations = [mk(NOW + 20), mk(NOW + 40), mk(NOW + 60), mk(NOW + 80), mk(NOW + 100), mk(NOW + 120)];
  const audit = auditChain({ authorizations, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 200 });
  assert.equal(audit.decision, "BLOCK");
  assert.equal(audit.code, "DAILY_LIMIT_EXCEEDED");
  assert.equal(audit.total, "12");
});
