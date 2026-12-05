#!/usr/bin/env node
// Deterministic offline demo: one robot task, authorized before payment,
// completed after the work, both receipts verified with no network.

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation, verifyAuthorization, auditChain } from "../packages/core/src/robot-guard.js";
import { issueCompletion, verifyCompletion } from "../packages/core/src/robot-completion.js";
import { createHash } from "node:crypto";

const seed = (label) => createHash("sha256").update(`coreguard-robot-demo:${label}`).digest("hex");
const NOW = 1_800_000_000;

const operator = createIssuer({ seedHex: seed("operator") });
const guard = createIssuer({ seedHex: seed("guard") });
const sensor = createIssuer({ seedHex: seed("sensor") });
const merchant = createIssuer({ seedHex: seed("merchant") });
const destination = publicKeyToStrKey(merchant.publicKeyHex);

const task = {
  v: "RPG/1",
  network: "testnet",
  robotId: "robot-7",
  operation: "deliver.parcel",
  destination,
  amountMaxPerOperation: "2",
  amountMaxPerDay: "10",
  maxTtlSeconds: "2592000",
  sensorPublicKeyHex: sensor.publicKeyHex,
  issuedAt: NOW,
  expiresAt: NOW + 2_592_000,
};

const token = issueCapabilityToken({ task, issuer: operator });
if (!token.ok) { console.error("token issue failed:", token.error); process.exit(1); }

const { canonicalJson } = await import("../../piar1/packages/core/src/canonical.js");
const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
const measurementCore = { v: "RPG/1", robotId: task.robotId, operation: task.operation, ...measurement };
const sensorSignature = sensor.sign(new TextEncoder().encode(canonicalJson(measurementCore)));

const authorized = authorizeOperation({
  token: token.token,
  issuerPublicKeys: [operator.publicKeyHex],
  request: { operation: "deliver.parcel", amount: "1.5", destination, measurement, sensorSignature },
  issuer: guard,
  nowSeconds: NOW + 20,
});
if (!authorized.ok) { console.error("authorize failed:", authorized.code, authorized.error); process.exit(1); }

const authorizationCheck = verifyAuthorization({
  authorization: authorized.authorization,
  issuerPublicKeys: [guard.publicKeyHex],
  nowSeconds: NOW + 30,
});

const completion = issueCompletion({
  authorization: authorized.authorization,
  outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
  sensor,
  issuer: guard,
  startedAt: NOW + 30,
  finishedAt: NOW + 100,
});
if (!completion.ok) { console.error("completion failed:", completion.error); process.exit(1); }

const completionCheck = verifyCompletion({
  completion: completion.completion,
  authorization: authorized.authorization,
  issuerPublicKeys: [guard.publicKeyHex],
});
const audit = auditChain({ authorizations: [authorized.authorization], issuerPublicKeys: [guard.publicKeyHex], nowSeconds: NOW + 120 });

console.log("Robot Payment Guard — offline demo (Pi Testnet)");
console.log(`  robot ${task.robotId} · operation ${task.operation} · amount ${authorized.authorization.amount} PI`);
console.log(`  authorization ${authorizationCheck.decision} (receipt ${authorized.authorization.receiptId.slice(0, 24)}…)`);
console.log(`  completion    ${completionCheck.decision} (linked to authorization digest)`);
console.log(`  audit chain   ${audit.decision} · total ${audit.total} PI · ${audit.count} authorization(s)`);
console.log("  executionProof NOT_INCLUDED — authorization proves permission, not a settled payment");

if (authorizationCheck.decision !== "PASS" || completionCheck.decision !== "PASS" || audit.decision !== "PASS") {
  process.exit(1);
}
console.log("demo passed");
