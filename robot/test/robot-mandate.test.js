import { test } from "node:test";
import assert from "node:assert/strict";

import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { createMandateExecution, verifyMandateExecution } from "../packages/core/src/robot-mandate.js";
import { NOW, makeRobotKeys, makeTask } from "./fixtures.js";

function setup() {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const request = { amount: "1.5", destination: keys.destination, measurement };
  return { keys, task, token, measurement, request };
}

const verify = (ctx, mandate, overrides = {}) =>
  verifyMandateExecution({
    token: ctx.token,
    issuerPublicKeys: ctx.keys.operatorPublicKeys,
    mandate,
    nowSeconds: NOW + 20,
    ...overrides,
  });

test("device-bound mandate verifies PASS and advances the daily ledger", () => {
  const ctx = setup();
  const created = createMandateExecution({ token: ctx.token, request: ctx.request, executor: ctx.keys.sensor, nonce: "exec-0001", timestamp: NOW + 20 });
  assert.equal(created.ok, true, created.error);
  const verdict = verify(ctx, created.mandate);
  assert.equal(verdict.decision, "PASS", JSON.stringify(verdict.reasons));
  assert.equal(verdict.spentTodayAfter, "1.5");
});

test("a non-device executor key cannot create a mandate", () => {
  const ctx = setup();
  const created = createMandateExecution({ token: ctx.token, request: ctx.request, executor: ctx.keys.merchant, nonce: "exec-0002", timestamp: NOW + 20 });
  assert.equal(created.ok, false);
  assert.equal(created.code, "EXECUTOR_NOT_DEVICE_KEY");
});

test("replaying the same nonce is REPLAY_DETECTED even inside the daily cap", () => {
  const ctx = setup();
  const { mandate } = createMandateExecution({ token: ctx.token, request: ctx.request, executor: ctx.keys.sensor, nonce: "exec-0003", timestamp: NOW + 20 });
  const first = verify(ctx, mandate, { seenNonces: [] });
  assert.equal(first.decision, "PASS");
  const replay = verify(ctx, mandate, { seenNonces: [mandate.nonce] });
  assert.equal(replay.decision, "BLOCK");
  assert.equal(replay.code, "REPLAY_DETECTED");
});

test("tampering amount or destination after signing breaks the device signature", () => {
  const ctx = setup();
  const { mandate } = createMandateExecution({ token: ctx.token, request: ctx.request, executor: ctx.keys.sensor, nonce: "exec-0004", timestamp: NOW + 20 });
  const tamperedAmount = verify(ctx, { ...mandate, amount: "2" });
  assert.equal(tamperedAmount.decision, "BLOCK");
  assert.ok(tamperedAmount.reasons.some((r) => r.code === "BAD_SIGNATURE"));
  const tamperedDest = verify(ctx, { ...mandate, destination: ctx.keys.destination.replace("G", "H") });
  assert.equal(tamperedDest.decision, "BLOCK");
});

test("a stale mandate is refused outside the freshness window", () => {
  const ctx = setup();
  const { mandate } = createMandateExecution({ token: ctx.token, request: ctx.request, executor: ctx.keys.sensor, nonce: "exec-0005", timestamp: NOW + 20 });
  const stale = verify(ctx, mandate, { nowSeconds: NOW + 20 + 301 });
  assert.equal(stale.decision, "BLOCK");
  assert.equal(stale.code, "MANDATE_STALE");
});

test("the daily ceiling still applies across mandates", () => {
  const ctx = setup();
  const { mandate } = createMandateExecution({ token: ctx.token, request: { ...ctx.request, amount: "2" }, executor: ctx.keys.sensor, nonce: "exec-0006", timestamp: NOW + 20 });
  const verdict = verify(ctx, mandate, { spentToday: "9" });
  assert.equal(verdict.decision, "BLOCK");
  assert.equal(verdict.code, "DAILY_LIMIT_EXCEEDED");
});

test("a mandate minted under another token does not verify", () => {
  const ctx = setup();
  const otherTask = makeTask(ctx.keys, { robotId: "robot-8" });
  const otherToken = issueCapabilityToken({ task: otherTask, issuer: ctx.keys.operator }).token;
  const { mandate } = createMandateExecution({ token: otherToken, request: ctx.request, executor: ctx.keys.sensor, nonce: "exec-0007", timestamp: NOW + 20 });
  const verdict = verify(ctx, mandate);
  assert.equal(verdict.decision, "BLOCK");
  assert.ok(verdict.reasons.some((r) => r.code === "TOKEN_DIGEST_MISMATCH"));
});
