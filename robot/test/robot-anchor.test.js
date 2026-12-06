import { test } from "node:test";
import assert from "node:assert/strict";

import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation } from "../packages/core/src/robot-guard.js";
import { createDailyAnchor, verifyDailyAnchor, merkleRoot, inclusionProof, verifyInclusionProof, leafHash } from "../packages/core/src/robot-anchor.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

function day(count) {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const sensorSignature = signMeasurement(keys.sensor, task, measurement);
  const authorizations = [];
  for (let i = 0; i < count; i += 1) {
    const authorized = authorizeOperation({
      token,
      issuerPublicKeys: keys.operatorPublicKeys,
      request: {
        operation: "deliver.parcel",
        amount: "1.5",
        destination: keys.destination,
        measurement,
        sensorSignature,
        paymentId: `pi_anchor_${i}`,
      },
      issuer: keys.guard,
      nowSeconds: NOW + 20 + i,
    });
    assert.equal(authorized.ok, true, authorized.error);
    authorizations.push(authorized.authorization);
  }
  return { keys, authorizations };
}

test("a daily anchor verifies against the day's authorizations", () => {
  const { keys, authorizations } = day(3);
  const created = createDailyAnchor({ date: "2026-12-05", authorizations, issuer: keys.guard, issuedAt: NOW + 400 });
  assert.equal(created.ok, true, created.error);
  assert.equal(created.anchor.count, 3);
  assert.equal(created.anchor.total, "4.5");
  const result = verifyDailyAnchor({ anchor: created.anchor, authorizations, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 500 });
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
});

test("the merkle root is deterministic and order-sensitive", () => {
  const a = "a".repeat(64);
  const b = "b".repeat(64);
  assert.equal(merkleRoot([a, b]), merkleRoot([a, b]));
  assert.notEqual(merkleRoot([a, b]), merkleRoot([b, a]));
  assert.equal(merkleRoot([]).length, 64);
});

test("a tampered day BLOCKs (root mismatch)", () => {
  const { keys, authorizations } = day(2);
  const anchor = createDailyAnchor({ date: "2026-12-05", authorizations, issuer: keys.guard, issuedAt: NOW + 400 }).anchor;
  const forged = structuredClone(authorizations);
  forged[0].amount = "0.1";
  const result = verifyDailyAnchor({ anchor, authorizations: forged, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 500 });
  assert.equal(result.decision, "BLOCK");
});

test("an inclusion proof verifies one receipt without the whole day", () => {
  const { authorizations } = day(5);
  const digests = authorizations.map((authorization) => authorization.receipt.digest);
  const root = merkleRoot(digests);
  for (let index = 0; index < digests.length; index += 1) {
    const proof = inclusionProof(digests, index);
    assert.equal(verifyInclusionProof({ root, receiptDigest: digests[index], proof }), true);
    assert.equal(verifyInclusionProof({ root, receiptDigest: "f".repeat(64), proof }), false);
  }
  assert.throws(() => inclusionProof(digests, 99), /out of range/);
  assert.equal(leafHash(digests[0]).length, 64);
});

test("a forged anchor signature BLOCKs", () => {
  const { keys, authorizations } = day(1);
  const anchor = createDailyAnchor({ date: "2026-12-05", authorizations, issuer: keys.guard, issuedAt: NOW + 400 }).anchor;
  const forged = { ...anchor, signature: "0".repeat(128) };
  const result = verifyDailyAnchor({ anchor: forged, authorizations, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW + 500 });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.checks.some((check) => !check.ok && check.id === "SIGNATURE_VALID"));
});

test("an empty day anchors to the empty root", () => {
  const keys = makeRobotKeys();
  const created = createDailyAnchor({ date: "2026-12-06", authorizations: [], issuer: keys.guard, issuedAt: NOW });
  assert.equal(created.ok, true, created.error);
  assert.equal(created.anchor.count, 0);
  assert.equal(created.anchor.total, "0");
  const result = verifyDailyAnchor({ anchor: created.anchor, authorizations: [], issuerPublicKeys: keys.guardPublicKeys });
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
});
