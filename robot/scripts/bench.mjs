#!/usr/bin/env node
// Local throughput measurements for the Robot Payment Guard and the x402 Pi
// facilitator. Pure-JS Ed25519 dominates the cost, so treat these numbers as a
// machine-local reference, not a guarantee. Method: warm-up excluded, fixed
// iteration count, performance.now() around the loop only.
//
//   node robot/scripts/bench.mjs [--n 300]

import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { canonicalJson } from "../../piar1/packages/core/src/canonical.js";
import { utf8Bytes } from "../../piar1/packages/core/src/sha256.js";
import { issueCapabilityToken, verifyCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation, verifyAuthorization, measurementCore } from "../packages/core/src/robot-guard.js";
import { issueCompletion, verifyCompletion } from "../packages/core/src/robot-completion.js";
import { createFacilitator, sandboxSettler, createMemoryReplayStore } from "../../x402/packages/core/src/facilitator.js";
import { createPaymentRequirements, createPiPaymentPayload, piToStroops } from "../../x402/packages/core/src/pi-scheme.js";

const NOW = 1_800_000_000;
const nativeVerifier =
  String(process.env.PI_NATIVE_VERIFY || "").trim() === "1"
    ? (await import("../../server/native-verify.mjs")).nativeVerifySignatureHex
    : undefined;
const seed = (label) => createHash("sha256").update(`coreguard-robot-bench:${label}`).digest("hex");

function measure(name, iterations, fn) {
  fn(); // warm-up: JIT and module caches
  const started = performance.now();
  for (let i = 0; i < iterations; i += 1) fn();
  const totalMs = performance.now() - started;
  return {
    name,
    iterations,
    totalMs: Math.round(totalMs * 100) / 100,
    msPerOp: Math.round((totalMs / iterations) * 1000) / 1000,
    opsPerSec: Math.round(iterations / (totalMs / 1000)),
  };
}

export function runBench({ iterations = 200 } = {}) {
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
  const token = issueCapabilityToken({ task, issuer: operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const sensorSignature = sensor.sign(utf8Bytes(canonicalJson(measurementCore(task, measurement))));
  const request = { operation: "deliver.parcel", amount: "1.5", destination, measurement, sensorSignature };
  const authorized = authorizeOperation({
    token,
    issuerPublicKeys: [operator.publicKeyHex],
    request,
    issuer: guard,
    nowSeconds: NOW + 20,
  });
  const completion = issueCompletion({
    authorization: authorized.authorization,
    outcome: { value: "42", unit: "cm", timestamp: NOW + 100 },
    sensor,
    issuer: guard,
    startedAt: NOW + 30,
    finishedAt: NOW + 100,
  }).completion;

  const requirements = createPaymentRequirements({
    scheme: "exact",
    network: "testnet",
    amount: piToStroops("1.5"),
    payTo: destination,
    maxTimeoutSeconds: 300,
  });
  const paymentPayload = createPiPaymentPayload({
    resource: { url: "https://robot.example.com/actions/deliver" },
    accepted: requirements,
    receipt: authorized.authorization.receipt,
    intent: authorized.authorization.intent,
  });
  const facilitator = createFacilitator({
    issuerPublicKeys: [guard.publicKeyHex],
    settler: sandboxSettler(),
    replayStore: createMemoryReplayStore(),
    nowSeconds: NOW + 30,
    signatureVerifier: nativeVerifier,
  });

  const benchmarks = [
    measure(`verifyCapabilityToken${nativeVerifier ? " (native)" : ""}`, iterations, () =>
      verifyCapabilityToken({ token, issuerPublicKeys: [operator.publicKeyHex], nowSeconds: NOW + 30, signatureVerifier: nativeVerifier })),
    measure(`authorizeOperation${nativeVerifier ? " (native)" : ""}`, Math.max(20, Math.floor(iterations / 2)), () =>
      authorizeOperation({ token, issuerPublicKeys: [operator.publicKeyHex], request, issuer: guard, nowSeconds: NOW + 20, signatureVerifier: nativeVerifier })),
    measure(`verifyAuthorization${nativeVerifier ? " (native)" : ""}`, iterations, () =>
      verifyAuthorization({ authorization: authorized.authorization, issuerPublicKeys: [guard.publicKeyHex], nowSeconds: NOW + 30, signatureVerifier: nativeVerifier })),
    measure(`verifyCompletion${nativeVerifier ? " (native)" : ""}`, iterations, () =>
      verifyCompletion({ completion, authorization: authorized.authorization, issuerPublicKeys: [guard.publicKeyHex], signatureVerifier: nativeVerifier })),
    measure(`x402Facilitator.verify${nativeVerifier ? " (native)" : ""}`, iterations, () =>
      facilitator.verify({ paymentPayload, paymentRequirements: requirements })),
  ];

  return {
    generatedAt: new Date().toISOString(),
    environment: { node: process.version, arch: process.arch, platform: process.platform },
    note: "Local measurement on this machine; pure-JS Ed25519 dominates. Not a production guarantee.",
    benchmarks,
  };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const index = process.argv.indexOf("--n");
  const iterations = index >= 0 ? Number(process.argv[index + 1]) : 200;
  console.log(JSON.stringify(runBench({ iterations: Number.isFinite(iterations) && iterations > 0 ? iterations : 200 }), null, 2));
}
