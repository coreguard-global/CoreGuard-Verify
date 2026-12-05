#!/usr/bin/env node
// Offline demo: a robot action is authorized by the guard, priced with the
// x402/2 Pi scheme, verified by the facilitator and settled by a sandbox
// settler. No network, no funds moved.

import { createHash } from "node:crypto";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { issueCapabilityToken } from "../../robot/packages/core/src/robot-task.js";
import { authorizeOperation } from "../../robot/packages/core/src/robot-guard.js";
import { measurementCore } from "../../robot/packages/core/src/robot-guard.js";
import { canonicalJson } from "../../piar1/packages/core/src/canonical.js";
import { utf8Bytes } from "../../piar1/packages/core/src/sha256.js";
import {
  createChallenge,
  createPaymentRequirements,
  createPiPaymentPayload,
  piToStroops,
} from "../packages/core/src/pi-scheme.js";
import { encodePaymentRequired, encodePaymentSignature, decodePaymentSignature, encodePaymentResponse, decodePaymentResponse } from "../packages/core/src/headers.js";
import { createFacilitator, sandboxSettler } from "../packages/core/src/facilitator.js";

const NOW = 1_800_000_000;
const seed = (label) => createHash("sha256").update(`coreguard-x402-demo:${label}`).digest("hex");
const fail = (message) => {
  console.error("demo failed:", message);
  process.exit(1);
};
const line = (label, value) => console.log(`  ${label.padEnd(16)} ${value}`);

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
if (!token.ok) fail(token.error);

const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
const sensorSignature = sensor.sign(utf8Bytes(canonicalJson(measurementCore(task, measurement))));

const authorized = authorizeOperation({
  token: token.token,
  issuerPublicKeys: [operator.publicKeyHex],
  request: { operation: "deliver.parcel", amount: "1.5", destination, measurement, sensorSignature },
  issuer: guard,
  nowSeconds: NOW + 20,
});
if (!authorized.ok) fail(`${authorized.code}: ${authorized.error}`);

// The resource server behind HTTP 402.
const requirements = createPaymentRequirements({
  scheme: "exact",
  network: "testnet",
  amount: piToStroops("1.5"),
  payTo: destination,
  maxTimeoutSeconds: 300,
});
const challenge = createChallenge({
  resource: { url: "https://robot.example.com/actions/deliver", description: "one parcel delivery", mimeType: "application/json" },
  accepts: [requirements],
});

// The payer answers with the guard's PIAR/1 authorization.
const paymentPayload = createPiPaymentPayload({
  resource: challenge.resource,
  accepted: requirements,
  receipt: authorized.authorization.receipt,
  intent: authorized.authorization.intent,
});
const facilitator = createFacilitator({
  issuerPublicKeys: [guard.publicKeyHex],
  settler: sandboxSettler(),
  nowSeconds: NOW + 30,
});

const verified = facilitator.verify({ paymentPayload, paymentRequirements: requirements });
if (!verified.isValid) fail(`verify: ${verified.invalidReason}`);
const settled = await facilitator.settle({ paymentPayload, paymentRequirements: requirements });
if (!settled.success) fail(`settle: ${settled.errorReason}`);

// Header round-trip, as it would travel over HTTP.
const requiredHeader = encodePaymentRequired(challenge);
const signatureHeader = encodePaymentSignature(paymentPayload);
const decodedPayload = decodePaymentSignature(signatureHeader);
if (!decodedPayload.ok) fail(`header decode: ${decodedPayload.error}`);
const responseHeader = encodePaymentResponse(settled);
const decodedResponse = decodePaymentResponse(responseHeader);
if (!decodedResponse.ok) fail(`response decode: ${decodedResponse.error}`);

console.log("x402/2 Pi facilitator — offline demo (Pi Testnet)");
line("robot", task.robotId);
line("operation", task.operation);
line("price", `${requirements.amount} stroops (1.5 PI)`);
line("402 challenge", `${requiredHeader.slice(0, 24)}… (PAYMENT-REQUIRED)`);
line("payment", `${signatureHeader.slice(0, 24)}… (PAYMENT-SIGNATURE)`);
line("verify", `isValid=${verified.isValid}`);
line("settle", `${settled.transaction} (PAYMENT-RESPONSE)`);
line("payer", settled.payer === null ? "null (a Pi payer is only known at settlement)" : settled.payer);
line("executionProof", "NOT_INCLUDED — a settlement response is not an on-chain proof");
console.log("demo passed");
