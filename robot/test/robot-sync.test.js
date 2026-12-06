import { test } from "node:test";
import assert from "node:assert/strict";

import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation } from "../packages/core/src/robot-guard.js";
import { issueCompletion } from "../packages/core/src/robot-completion.js";
import { createBundle, verifyBundle, syncInto } from "../packages/core/src/robot-sync.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

function setup() {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const authorized = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: {
      operation: "deliver.parcel",
      amount: "1.5",
      destination: keys.destination,
      measurement,
      sensorSignature: signMeasurement(keys.sensor, task, measurement),
    },
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  assert.equal(authorized.ok, true, authorized.error);
  const completion = issueCompletion({
    authorization: authorized.authorization,
    outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
    sensor: keys.sensor,
    issuer: keys.guard,
    startedAt: NOW + 30,
    finishedAt: NOW + 100,
  });
  assert.equal(completion.ok, true, completion.error);
  return { keys, task, authorization: authorized.authorization, completion: completion.completion };
}

test("an offline bundle verifies PASS offline", () => {
  const { keys, authorization, completion } = setup();
  const created = createBundle({
    robotId: "robot-7",
    authorizations: [authorization],
    completions: [completion],
    signer: keys.sensor,
    createdAt: NOW + 200,
  });
  assert.equal(created.ok, true, created.error);
  const result = verifyBundle({ bundle: created.bundle, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 300 });
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
  assert.deepEqual(result.counts, { authorizations: 1, completions: 1 });
  assert.equal(result.totalAuthorized, "1.5");
});

test("a tampered bundle BLOCKs (signature or digest)", () => {
  const { keys, authorization, completion } = setup();
  const created = createBundle({
    robotId: "robot-7",
    authorizations: [authorization],
    completions: [completion],
    signer: keys.sensor,
    createdAt: NOW + 200,
  }).bundle;
  const forged = structuredClone(created);
  forged.completions[0].outcome.value = "999";
  const result = verifyBundle({ bundle: forged, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 300 });
  assert.equal(result.decision, "BLOCK");
});

test("a duplicate inside the bundle BLOCKs", () => {
  const { keys, authorization, completion } = setup();
  const created = createBundle({
    robotId: "robot-7",
    authorizations: [authorization, authorization],
    completions: [completion],
    signer: keys.sensor,
    createdAt: NOW + 200,
  }).bundle;
  const result = verifyBundle({ bundle: created, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 300 });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.checks.some((check) => !check.ok && check.id === "NO_DUPLICATE_AUTHORIZATION"));
});

test("a completion without its authorization in the bundle BLOCKs", () => {
  const { keys, completion } = setup();
  const created = createBundle({
    robotId: "robot-7",
    authorizations: [],
    completions: [completion],
    signer: keys.sensor,
    createdAt: NOW + 200,
  }).bundle;
  const result = verifyBundle({ bundle: created, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 300 });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.checks.some((check) => !check.ok && check.id === "COMPLETION_LINKED"));
});

test("sync is idempotent: applying the same bundle twice adds nothing twice", () => {
  const { keys, authorization, completion } = setup();
  const bundle = createBundle({
    robotId: "robot-7",
    authorizations: [authorization],
    completions: [completion],
    signer: keys.sensor,
    createdAt: NOW + 200,
  }).bundle;

  const first = syncInto({}, bundle);
  assert.equal(first.addedAuthorizations, 1);
  assert.equal(first.addedCompletions, 1);

  const second = syncInto(first, bundle);
  assert.equal(second.addedAuthorizations, 0);
  assert.equal(second.addedCompletions, 0);
  assert.equal(second.duplicateAuthorizations, 1);
  assert.equal(second.duplicateCompletions, 1);
  assert.equal(second.authorizations.length, 1);
  assert.equal(second.completions.length, 1);

  // Inputs were not mutated.
  assert.equal(bundle.authorizations.length, 1);
});
