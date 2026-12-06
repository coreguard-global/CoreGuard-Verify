#!/usr/bin/env node
// Generate the Python verifier test vectors with the JavaScript guard, so the
// Python implementation is checked against the reference implementation —
// not against itself. Deterministic (fixed seeds and clock from the robot
// test fixtures). Re-run: node robot/scripts/gen-python-vectors.mjs

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation } from "../packages/core/src/robot-guard.js";
import { issueCompletion } from "../packages/core/src/robot-completion.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "../test/fixtures.js";

const outPath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "python", "vectors.json");

const keys = makeRobotKeys();
const task = makeTask(keys);
const tokenIssued = issueCapabilityToken({ task, issuer: keys.operator });
if (!tokenIssued.ok) throw new Error(tokenIssued.error);
const token = tokenIssued.token;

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
if (!authorized.ok) throw new Error(authorized.error);

const completionIssued = issueCompletion({
  authorization: authorized.authorization,
  outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
  sensor: keys.sensor,
  issuer: keys.guard,
  startedAt: NOW + 30,
  finishedAt: NOW + 100,
});
if (!completionIssued.ok) throw new Error(completionIssued.error);

const tamperedToken = structuredClone(token);
tamperedToken.amountMaxPerDay = "9999";

const tamperedCompletion = structuredClone(completionIssued.completion);
tamperedCompletion.outcome = { ...tamperedCompletion.outcome, value: "999" };

const file = {
  generatedWith: "robot/scripts/gen-python-vectors.mjs (JavaScript reference implementation)",
  generatedAt: "2026-12-06",
  operatorPublicKeyHex: keys.operator.publicKeyHex,
  guardPublicKeyHex: keys.guard.publicKeyHex,
  tokenCases: [
    { name: "valid", token, nowSeconds: NOW + 30, expected: { decision: "PASS", code: null } },
    { name: "tampered-ceiling", token: tamperedToken, nowSeconds: NOW + 30, expected: { decision: "BLOCK", code: "BAD_DIGEST" } },
    { name: "expired", token, nowSeconds: token.expiresAt + 1, expected: { decision: "BLOCK", code: "TOKEN_EXPIRED" } },
    { name: "not-yet-valid", token, nowSeconds: NOW - 1, expected: { decision: "BLOCK", code: "NOT_YET_VALID" } },
  ],
  completionCases: [
    {
      name: "valid",
      completion: completionIssued.completion,
      authorizationDigest: authorized.authorization.receipt.digest,
      authorizationReceiptId: authorized.authorization.receiptId,
      window: [authorized.authorization.issuedAt, authorized.authorization.expiresAt],
      expected: { decision: "PASS", code: null },
    },
    {
      name: "tampered-outcome",
      completion: tamperedCompletion,
      authorizationDigest: authorized.authorization.receipt.digest,
      authorizationReceiptId: authorized.authorization.receiptId,
      window: [authorized.authorization.issuedAt, authorized.authorization.expiresAt],
      expected: { decision: "BLOCK", code: "OUTCOME_DIGEST_MISMATCH" },
    },
    {
      name: "wrong-authorization",
      completion: completionIssued.completion,
      authorizationDigest: "0".repeat(64),
      authorizationReceiptId: authorized.authorization.receiptId,
      window: [authorized.authorization.issuedAt, authorized.authorization.expiresAt],
      expected: { decision: "BLOCK", code: "AUTHORIZATION_LINK_MISMATCH" },
    },
  ],
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(file, null, 2) + "\n");
console.log(`wrote ${file.tokenCases.length} token + ${file.completionCases.length} completion vectors to ${outPath}`);
