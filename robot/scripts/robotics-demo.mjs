#!/usr/bin/env node
// Robotics pipeline demo: FABRIC offer → OM1 authorization → RoboPay
// dispatch gate → verified completion, with HMAC-signed FABRIC events.
// Deterministic and offline; no funds move, no hardware is driven.
//
//   node robot/scripts/robotics-demo.mjs

import { createHash } from "node:crypto";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { runFabricRoboticsPipeline } from "../packages/adapters/robotics-pipeline.js";
import { createHttpRoboPayTunnel, signRoboPayAck } from "../packages/adapters/robopay.js";

const NOW = 1_800_000_000;
const seed = (label) => createHash("sha256").update(`coreguard-robotics-demo:${label}`).digest("hex");

const operator = createIssuer({ seedHex: seed("operator") });
const guard = createIssuer({ seedHex: seed("guard") });
const sensor = createIssuer({ seedHex: seed("sensor") });
const merchant = createIssuer({ seedHex: seed("merchant") });
const destination = publicKeyToStrKey(merchant.publicKeyHex);

const delivered = [];
const result = await runFabricRoboticsPipeline({
  offer: { id: "offer_demo_1" },
  unit: { id: "unit_demo_1", categoryId: "delivery" },
  price: { amount: "1.5", currency: "PI" },
  robot: { robotId: "robot-7", payee: destination, sensorPublicKeyHex: sensor.publicKeyHex },
  limits: { operation: "deliver.parcel", amountMaxPerOperation: "2", amountMaxPerDay: "10", maxTtlSeconds: "3600" },
  operatorIssuer: operator,
  guardIssuer: guard,
  sensorIssuer: sensor,
  operatorPublicKeys: [operator.publicKeyHex],
  guardPublicKeys: [guard.publicKeyHex],
  measurement: { value: "42", unit: "cm", timestamp: NOW - 10 },
  nowSeconds: NOW,
  fabricWebhookSecret: "robotics-demo-secret",
  // Simulated RoboPay tunnel endpoint behind the real HTTP client: it
  // receives the dispatch POST and answers with the robot-signed ack.
  // (The live tunnel beside ROS2 remains external systems code.)
  tunnel: createHttpRoboPayTunnel({
    baseUrl: "https://tunnel.example.test",
    robotPublicKeyHex: sensor.publicKeyHex,
    fetchImpl: async (_url, opts) => {
      const dispatch = JSON.parse(opts.body);
      const { ack } = signRoboPayAck({ dispatch, robotIssuer: sensor, receivedAt: NOW });
      return { ok: true, status: 200, json: async () => ({ ack }) };
    },
  }),
  // Simulated FABRIC webhook endpoint: records deliveries, accepts all.
  fabricDeliveryUrl: "https://fabric.example.test/webhooks/coreguard",
  fabricFetchImpl: async (url, opts) => {
    delivered.push({ url, signature: opts.headers["x-fabric-signature"] });
    return { ok: true, status: 200 };
  },
});

for (const step of result.steps) {
  console.log(`${step.pass ? "PASS" : "BLOCK"}  ${step.name} — ${step.detail}`);
}
for (const entry of result.events) {
  console.log(`event ${entry.event.type} verified=${entry.verified}`);
}
console.log("decision:", result.decision, "| dispatch:", result.robopayDispatch ? "built (gate passed)" : "none");
console.log(`fabric delivery (simulated endpoint): ${delivered.length} events accepted`);
if (!result.ok) process.exit(1);
