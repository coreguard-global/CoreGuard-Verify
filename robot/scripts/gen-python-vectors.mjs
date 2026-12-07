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
import { createDelegation, createRevocationList } from "../packages/core/src/robot-delegation.js";
import { createBundle } from "../packages/core/src/robot-sync.js";
import { buildRoboPayDispatch, signRoboPayAck } from "../packages/adapters/robopay.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement, seed } from "../test/fixtures.js";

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


// --- Delegation chain: operator -> fleet -> robot (mirrors robot-delegation.test.js)
const fleet = keys.merchant;
const fleetTaskInput = { ...task, robotId: "fleet-1", amountMaxPerOperation: "1.5", amountMaxPerDay: "8" };
const level1 = createDelegation({
  parentToken: token,
  childTask: fleetTaskInput,
  delegator: keys.operator,
  delegateePublicKeyHex: fleet.publicKeyHex,
});
if (!level1.ok) throw new Error(level1.error);
const robotTaskInput = { ...task, amountMaxPerOperation: "1", amountMaxPerDay: "5" };
const level2 = createDelegation({
  parentToken: level1.childToken,
  childTask: robotTaskInput,
  delegator: fleet,
  delegateePublicKeyHex: keys.sensor.publicKeyHex,
});
if (!level2.ok) throw new Error(level2.error);
const revocationList = createRevocationList({
  serial: 1,
  revokedDigests: [level2.childToken.digest],
  issuer: keys.operator,
  nowSeconds: NOW + 150,
}).list;
const widenedTask = { ...task, amountMaxPerOperation: "99", amountMaxPerDay: "99" };
const widenedChild = issueCapabilityToken({ task: widenedTask, issuer: keys.operator }).token;

// --- Offline bundle signed by the robot sensor.
const bundleCreated = createBundle({
  robotId: "robot-7",
  authorizations: [authorized.authorization],
  completions: [completionIssued.completion],
  signer: keys.sensor,
  createdAt: NOW + 200,
});
if (!bundleCreated.ok) throw new Error(bundleCreated.error);
const duplicateBundle = createBundle({
  robotId: "robot-7",
  authorizations: [authorized.authorization, authorized.authorization],
  completions: [completionIssued.completion],
  signer: keys.sensor,
  createdAt: NOW + 200,
}).bundle;

const tamperedAuthorization = structuredClone(authorized.authorization);
tamperedAuthorization.amount = "0.1";

const tamperedToken = structuredClone(token);
tamperedToken.amountMaxPerDay = "9999";

const tamperedCompletion = structuredClone(completionIssued.completion);
tamperedCompletion.outcome = { ...tamperedCompletion.outcome, value: "999" };

// --- RoboPay dispatch + tunnel ack (parity with adapters/robopay.js).
const dispatchBuilt = buildRoboPayDispatch({
  authorization: authorized.authorization,
  provenance: { source: "FABRIC", offerId: "offer_1", unitId: "unit_1" },
  issuerPublicKeys: keys.guardPublicKeys,
  nowSeconds: NOW + 30,
});
if (!dispatchBuilt.ok) throw new Error(dispatchBuilt.error);
const dispatch = dispatchBuilt.dispatch;
const tamperedDispatch = structuredClone(dispatch);
tamperedDispatch.amountPi = "0.01";
const ack = signRoboPayAck({ dispatch, robotIssuer: keys.sensor, receivedAt: NOW + 40 }).ack;
if (!ack) throw new Error("ack generation failed");
const forgedAck = signRoboPayAck({ dispatch, robotIssuer: keys.operator, receivedAt: NOW + 40 }).ack;
const otherDispatch = structuredClone(dispatch);
otherDispatch.amountPi = "0.01";
const otherAck = signRoboPayAck({ dispatch: otherDispatch, robotIssuer: keys.sensor, receivedAt: NOW + 40 }).ack;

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
  piarCases: [
    { name: "valid", authorization: authorized.authorization, nowSeconds: NOW + 30, expected: { decision: "PASS", code: null } },
    { name: "tampered-envelope-amount", authorization: tamperedAuthorization, nowSeconds: NOW + 30, expected: { decision: "BLOCK", code: "INTENT_AMOUNT_MATCH" } },
    { name: "expired-receipt", authorization: authorized.authorization, nowSeconds: authorized.authorization.receipt.expiresAt + 31, expected: { decision: "BLOCK", code: "RECEIPT_EXPIRED" } },
  ],
  delegationCases: [
    {
      name: "valid-chain",
      rootToken: token,
      delegations: [level1.delegation, level2.delegation],
      nowSeconds: NOW + 200,
      expected: { decision: "PASS", code: null },
    },
    {
      name: "widened-child",
      rootToken: token,
      delegations: [{
        v: "RPG/1",
        kind: "DELEGATION",
        parentDigest: token.digest,
        childToken: widenedChild,
        delegatorPublicKeyHex: keys.operator.publicKeyHex,
        delegateePublicKeyHex: keys.sensor.publicKeyHex,
      }],
      nowSeconds: NOW + 200,
      expected: { decision: "BLOCK", code: "ATTENUATION_FAILED" },
    },
    {
      name: "revoked-leaf",
      rootToken: token,
      delegations: [level1.delegation, level2.delegation],
      revocationList,
      nowSeconds: NOW + 200,
      expected: { decision: "BLOCK", code: "TOKEN_REVOKED" },
    },
  ],
  issuanceCases: [
    {
      name: "issue-token",
      task,
      operatorSeedHex: seed("operator"),
      expectedToken: token,
    },
    {
      name: "sign-measurement",
      task,
      measurement,
      sensorSeedHex: seed("sensor"),
      expectedSignature: signMeasurement(keys.sensor, task, measurement),
    },
    {
      name: "issue-completion",
      authorization: authorized.authorization,
      outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
      sensorSeedHex: seed("sensor"),
      guardSeedHex: seed("guard"),
      startedAt: NOW + 30,
      finishedAt: NOW + 100,
      expectedCompletion: completionIssued.completion,
    },
  ],
  bundleCases: [
    { name: "valid", bundle: bundleCreated.bundle, nowSeconds: NOW + 300, expected: { decision: "PASS", code: null } },
    { name: "duplicate-authorization", bundle: duplicateBundle, nowSeconds: NOW + 300, expected: { decision: "BLOCK", code: "DUPLICATE_AUTHORIZATION" } },
  ],
  robopayCases: {
    robotPublicKeyHex: keys.sensor.publicKeyHex,
    guardPublicKeys: keys.guardPublicKeys,
    dispatchCases: [
      { name: "valid", dispatch, authorization: authorized.authorization, nowSeconds: NOW + 30, expected: { decision: "PASS", code: null } },
      { name: "tampered-amount", dispatch: tamperedDispatch, authorization: authorized.authorization, nowSeconds: NOW + 30, expected: { decision: "BLOCK", code: "AMOUNT_MATCH" } },
    ],
    ackCases: [
      { name: "valid", ack, dispatch, nowSeconds: NOW + 50, expected: { decision: "PASS", code: null } },
      { name: "forged-signer", ack: forgedAck, dispatch, nowSeconds: NOW + 50, expected: { decision: "BLOCK", code: "SIGNATURE_VALID" } },
      { name: "stale", ack, dispatch, nowSeconds: NOW + 40 + 301, expected: { decision: "BLOCK", code: "ACK_FRESH" } },
      { name: "other-dispatch", ack: otherAck, dispatch, nowSeconds: NOW + 50, expected: { decision: "BLOCK", code: "DISPATCH_DIGEST_MATCH" } },
    ],
  },
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(file, null, 2) + "\n");
console.log(`wrote ${file.tokenCases.length} token + ${file.completionCases.length} completion + ${file.piarCases.length} piar + ${file.delegationCases.length} delegation + ${file.bundleCases.length} bundle + ${file.issuanceCases.length} issuance + ${file.robopayCases.dispatchCases.length + file.robopayCases.ackCases.length} robopay vectors to ${outPath}`);
