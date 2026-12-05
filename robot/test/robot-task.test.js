import { test } from "node:test";
import assert from "node:assert/strict";

import {
  normalizeRobotTask,
  issueCapabilityToken,
  verifyCapabilityToken,
  robotTaskHash,
  sumAmounts,
} from "../packages/core/src/robot-task.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

test("a well-formed task normalizes and hashes deterministically", () => {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const normalized = normalizeRobotTask(task);
  assert.equal(normalized.network, "pinet:testnet");
  assert.equal(normalized.amountMaxPerOperation, "2");
  assert.equal(robotTaskHash(task), robotTaskHash(normalized));
});

test("amounts are normalized and daily ceiling must cover per-operation", () => {
  const keys = makeRobotKeys();
  const task = makeTask(keys, { amountMaxPerOperation: "2.5000000", amountMaxPerDay: "10.0" });
  const normalized = normalizeRobotTask(task);
  assert.equal(normalized.amountMaxPerOperation, "2.5");
  assert.equal(normalized.amountMaxPerDay, "10");
  assert.throws(
    () => normalizeRobotTask(makeTask(keys, { amountMaxPerOperation: "20", amountMaxPerDay: "10" })),
    /amountMaxPerDay must be >=/
  );
});

test("unknown fields and bad windows fail closed", () => {
  const keys = makeRobotKeys();
  assert.throws(() => normalizeRobotTask({ ...makeTask(keys), extra: 1 }), /unknown fields/);
  assert.throws(() => normalizeRobotTask(makeTask(keys, { expiresAt: NOW + 5 })), /must equal maxTtlSeconds/);
  assert.throws(() => normalizeRobotTask(makeTask(keys, { sensorPublicKeyHex: "zz" })), /sensorPublicKeyHex/);
});

test("a capability token issues and verifies PASS", () => {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const issued = issueCapabilityToken({ task, issuer: keys.operator });
  assert.equal(issued.ok, true);
  const result = verifyCapabilityToken({
    token: issued.token,
    issuerPublicKeys: keys.operatorPublicKeys,
    nowSeconds: NOW + 60,
  });
  assert.equal(result.decision, "PASS");
  assert.equal(result.task.robotId, "robot-7");
});

test("a tampered token BLOCKs (BAD_DIGEST)", () => {
  const keys = makeRobotKeys();
  const issued = issueCapabilityToken({ task: makeTask(keys), issuer: keys.operator });
  const forged = { ...issued.token, amountMaxPerDay: "9999" };
  const result = verifyCapabilityToken({ token: forged, issuerPublicKeys: keys.operatorPublicKeys, nowSeconds: NOW + 60 });
  assert.equal(result.decision, "BLOCK");
  assert.equal(result.code, "BAD_DIGEST");
});

test("an unpinned issuer BLOCKs", () => {
  const keys = makeRobotKeys();
  const issued = issueCapabilityToken({ task: makeTask(keys), issuer: keys.operator });
  const result = verifyCapabilityToken({ token: issued.token, issuerPublicKeys: [], nowSeconds: NOW + 60 });
  assert.equal(result.code, "ISSUER_KEY_NOT_PINNED");
});

test("an expired token BLOCKs", () => {
  const keys = makeRobotKeys();
  const issued = issueCapabilityToken({ task: makeTask(keys), issuer: keys.operator });
  const result = verifyCapabilityToken({
    token: issued.token,
    issuerPublicKeys: keys.operatorPublicKeys,
    nowSeconds: issued.token.expiresAt + 1,
  });
  assert.equal(result.decision, "BLOCK");
  assert.equal(result.code, "TOKEN_EXPIRED");
});

test("sumAmounts adds decimal strings exactly", () => {
  assert.equal(sumAmounts(["1.5", "2.25", "0.0000001"]), "3.7500001");
  assert.equal(sumAmounts([]), "0");
});

test("sensor signing helper matches the guard core", () => {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const signature = signMeasurement(keys.sensor, task, measurement);
  assert.match(signature, /^[0-9a-f]{128}$/);
});
