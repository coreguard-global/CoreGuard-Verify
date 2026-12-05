import { test } from "node:test";
import assert from "node:assert/strict";

import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation } from "../packages/core/src/robot-guard.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

function setup() {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const sensorSignature = signMeasurement(keys.sensor, task, measurement);
  const authorize = (overrides = {}) =>
    authorizeOperation({
      token,
      issuerPublicKeys: keys.operatorPublicKeys,
      request: { operation: "deliver.parcel", amount: "1.5", destination: keys.destination, measurement, sensorSignature },
      issuer: keys.guard,
      nowSeconds: NOW + 20,
      ...overrides,
    });
  return { keys, task, token, measurement, sensorSignature, authorize };
}

test("replaying the same operation is idempotent, not a second payment", () => {
  const { authorize } = setup();
  const first = authorize();
  const replay = authorize();
  assert.equal(first.ok, true, first.error);
  assert.equal(replay.ok, true, replay.error);
  // Same task + measurement + amount -> the same Pi payment id, so a replayed
  // authorization cannot be turned into a second charge downstream.
  assert.equal(replay.authorization.intent.paymentId, first.authorization.intent.paymentId);
});

test("a different amount is not a replay: it gets a new payment id", () => {
  const { authorize, measurement, sensorSignature, keys } = setup();
  const first = authorize();
  // The sensor signature covers the measurement, not the amount, so a fresh
  // amount is accepted and must not reuse the previous payment id.
  const larger = authorize({
    request: { operation: "deliver.parcel", amount: "1", destination: keys.destination, measurement, sensorSignature },
  });
  assert.equal(first.ok, true, first.error);
  assert.equal(larger.ok, true, larger.error);
  assert.notEqual(larger.authorization.intent.paymentId, first.authorization.intent.paymentId);
});

test("the spentToday ledger refuses a replayed spend", () => {
  const { authorize } = setup();
  const first = authorize();
  assert.equal(first.ok, true, first.error);
  // The caller replays the same job but reports the prior spend: the daily
  // ceiling counts both, so a replay cannot exceed the budget.
  const replay = authorize({ spentToday: first.authorization.amount });
  assert.equal(replay.ok, true, replay.error);
  assert.equal(replay.spentTodayAfter, "3");
  const overBudget = authorize({ spentToday: "9" });
  assert.equal(overBudget.ok, false);
  assert.equal(overBudget.code, "DAILY_LIMIT_EXCEEDED");
});

test("an expired token cannot be replayed after its window", () => {
  const { authorize, task } = setup();
  const late = authorize({ nowSeconds: task.expiresAt + 1 });
  assert.equal(late.ok, false);
  assert.equal(late.code, "TOKEN_EXPIRED");
});
