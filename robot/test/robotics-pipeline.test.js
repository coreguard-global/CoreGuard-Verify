import assert from "node:assert/strict";
import test from "node:test";

import { runFabricRoboticsPipeline } from "../packages/adapters/robotics-pipeline.js";
import { buildRoboPayDispatch, verifyRoboPayDispatch } from "../packages/adapters/robopay.js";
import { verifyAuthorization } from "../packages/core/src/robot-guard.js";
import { NOW, makeRobotKeys } from "./fixtures.js";

function setup(overrides = {}) {
  const keys = makeRobotKeys();
  return {
    keys,
    args: {
      offer: { id: "offer_1" },
      unit: { id: "unit_1", categoryId: "delivery" },
      price: { amount: "1.5", currency: "PI" },
      robot: { robotId: "robot-7", payee: keys.destination, sensorPublicKeyHex: keys.sensor.publicKeyHex },
      limits: { operation: "deliver.parcel", amountMaxPerOperation: "2", amountMaxPerDay: "10", maxTtlSeconds: "3600" },
      operatorIssuer: keys.operator,
      guardIssuer: keys.guard,
      sensorIssuer: keys.sensor,
      operatorPublicKeys: keys.operatorPublicKeys,
      guardPublicKeys: keys.guardPublicKeys,
      measurement: { value: "42", unit: "cm", timestamp: NOW - 10 },
      nowSeconds: NOW,
      fabricWebhookSecret: "pipeline-test-secret",
      ...overrides,
    },
  };
}

test("FABRIC offer → OM1 authorize → RoboPay dispatch → verified completion, with signed events", async () => {
  const { args } = setup();
  const result = await runFabricRoboticsPipeline(args);

  assert.equal(result.ok, true, result.error);
  assert.equal(result.decision, "ALLOW");
  assert.deepEqual(
    result.steps.map((s) => s.name),
    ["offer_to_task", "capability_token", "om1_authorize", "robopay_dispatch", "completion_issue", "completion_verify"],
  );
  assert.equal(result.steps.every((s) => s.pass), true);

  assert.deepEqual(
    result.events.map((e) => e.event.type),
    ["offer.accepted", "payment.authorized", "task.dispatched", "task.completed"],
  );
  assert.equal(result.events.every((e) => e.verified === true && e.headers["x-fabric-signature"]), true);

  assert.equal(result.provenance.offerId, "offer_1");
  assert.equal(result.robopayDispatch.kind, "TASK_DISPATCH");
  assert.equal(result.robopayDispatch.amountPi, "1.5");
  assert.equal(result.robopayDispatch.authorizationDigest, result.authorization.receipt.digest);
  assert.equal(result.robopayDispatch.safety.gate, "PAYMENT_AUTHORIZED_BEFORE_DISPATCH");
  assert.equal(result.robopayDispatch.safety.executionProof, "NOT_INCLUDED");

  const dispatchCheck = verifyRoboPayDispatch({
    dispatch: result.robopayDispatch,
    authorization: result.authorization,
    issuerPublicKeys: args.guardPublicKeys,
    nowSeconds: NOW,
  });
  assert.equal(dispatchCheck.decision, "PASS", JSON.stringify(dispatchCheck.reasons));
  assert.equal(result.completion.kind, "COMPLETION");
});

test("over-cap price BLOCKs at OM1 authorization: no dispatch, no completion", async () => {
  const { args } = setup({ price: { amount: "99", currency: "PI" } });
  const result = await runFabricRoboticsPipeline(args);
  assert.equal(result.ok, false);
  assert.equal(result.decision, "BLOCK");
  assert.equal(result.robopayDispatch, null);
  assert.equal(result.completion, null);
  assert.equal(result.steps.at(-1).name, "om1_authorize");
  assert.deepEqual(result.events.map((e) => e.event.type), ["offer.accepted"]);
});

test("non-PI price is refused at the offer seam", async () => {
  const { args } = setup({ price: { amount: "1.5", currency: "USD" } });
  const result = await runFabricRoboticsPipeline(args);
  assert.equal(result.ok, false);
  assert.equal(result.code, "OFFER_REJECTED");
  assert.equal(result.events.length, 0);
  assert.equal(result.task, null);
});

test("RoboPay gate refuses tampered authorizations and mismatched dispatches", async () => {
  const { keys, args } = setup();
  const result = await runFabricRoboticsPipeline(args);
  assert.equal(result.ok, true, result.error);

  const tamperedAuth = structuredClone(result.authorization);
  tamperedAuth.amount = "0.01";
  const built = buildRoboPayDispatch({ authorization: tamperedAuth, issuerPublicKeys: args.guardPublicKeys, nowSeconds: NOW });
  assert.equal(built.ok, false);
  assert.equal(built.dispatch, null);

  const tamperedDispatch = structuredClone(result.robopayDispatch);
  tamperedDispatch.amountPi = "0.01";
  const checked = verifyRoboPayDispatch({
    dispatch: tamperedDispatch,
    authorization: result.authorization,
    issuerPublicKeys: args.guardPublicKeys,
    nowSeconds: NOW,
  });
  assert.equal(checked.decision, "BLOCK");
  assert.ok(checked.reasons.some((r) => r.code === "AMOUNT_MATCH"));

  // Expired authorization refuses dispatch too.
  const expired = buildRoboPayDispatch({
    authorization: result.authorization,
    issuerPublicKeys: args.guardPublicKeys,
    nowSeconds: result.authorization.expiresAt + 3600,
  });
  assert.equal(expired.ok, false);
  assert.equal(expired.dispatch, null);

  // Sanity: the untouched authorization still verifies through the guard.
  assert.equal(verifyAuthorization({ authorization: result.authorization, issuerPublicKeys: keys.guardPublicKeys, nowSeconds: NOW }).decision, "PASS");
});

test("with a tunnel, the signed robot ack is required before completion counts", async () => {
  const { signRoboPayAck } = await import("../packages/adapters/robopay.js");
  const base = setup();
  const args = {
    ...base.args,
    tunnel: {
      robotPublicKeyHex: base.keys.sensor.publicKeyHex,
      acknowledge: (dispatch) => signRoboPayAck({ dispatch, robotIssuer: base.keys.sensor, receivedAt: NOW }).ack,
    },
  };
  const result = await runFabricRoboticsPipeline(args);
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(
    result.steps.map((s) => s.name),
    ["offer_to_task", "capability_token", "om1_authorize", "robopay_dispatch", "robopay_ack", "completion_issue", "completion_verify"],
  );
  assert.equal(result.robopayAck.kind, "TASK_ACK");
  assert.equal(result.robopayAck.dispatchDigest, result.events.find((e) => e.event.type === "task.dispatched").event.data.dispatchDigest);
  assert.equal(result.events.some((e) => e.event.type === "task.acknowledged" && e.verified === true), true);
});

test("a forged tunnel ack BLOCKs before completion (dispatch kept for inspection, release refused)", async () => {
  const { signRoboPayAck } = await import("../packages/adapters/robopay.js");
  const base = setup();
  const args = {
    ...base.args,
    tunnel: {
      robotPublicKeyHex: base.keys.sensor.publicKeyHex,
      acknowledge: (dispatch) =>
        // Ack signed by the wrong key (operator instead of robot sensor).
        signRoboPayAck({ dispatch, robotIssuer: base.keys.operator, receivedAt: NOW }).ack,
    },
  };
  const result = await runFabricRoboticsPipeline(args);
  assert.equal(result.ok, false);
  assert.equal(result.decision, "BLOCK");
  assert.equal(result.completion, null);
  assert.notEqual(result.robopayDispatch, null, "valid dispatch is returned for inspection");
  assert.equal(result.steps.at(-1).name, "robopay_ack");
  assert.equal(result.events.some((e) => e.event.type === "task.completed"), false);
});

test("signed FABRIC events are delivered to the configured endpoint after completion", async () => {
  const calls = [];
  const fabricFetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200 };
  };
  const { args } = setup({ fabricDeliveryUrl: "https://fabric.example.test/webhooks/coreguard", fabricFetchImpl });
  const result = await runFabricRoboticsPipeline(args);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.delivery.ok, true);
  assert.equal(result.delivery.results.length, result.events.length);
  assert.equal(calls.length, result.events.length);
  assert.equal(result.steps.at(-1).name, "fabric_delivery");
  assert.equal(result.steps.at(-1).pass, true);
  for (const [index, call] of calls.entries()) {
    assert.equal(call.url, "https://fabric.example.test/webhooks/coreguard");
    assert.equal(call.opts.method, "POST");
    assert.ok(call.opts.headers["x-fabric-signature"], "signed headers present");
    assert.equal(JSON.parse(call.opts.body).type, result.events[index].event.type);
  }
});

test("FABRIC delivery failure surfaces honestly (completion kept, decision BLOCK)", async () => {
  const fabricFetchImpl = async () => ({ ok: false, status: 500 });
  const { args } = setup({ fabricDeliveryUrl: "https://fabric.example.test/webhooks/coreguard", fabricFetchImpl });
  const result = await runFabricRoboticsPipeline(args);
  assert.equal(result.ok, false);
  assert.equal(result.decision, "BLOCK");
  assert.equal(result.code, "FABRIC_DELIVERY_FAILED");
  assert.notEqual(result.completion, null, "completion evidence is retained for inspection");
  assert.equal(result.steps.at(-1).name, "fabric_delivery");
  assert.equal(result.steps.at(-1).pass, false);
  assert.equal(result.delivery.results.every((r) => !r.ok && r.status === 500), true);
});

test("pipeline over the HTTP tunnel client: signed ack required and sufficient", async () => {
  const { createHttpRoboPayTunnel, signRoboPayAck } = await import("../packages/adapters/robopay.js");
  const base = setup();
  const tunnel = createHttpRoboPayTunnel({
    baseUrl: "https://tunnel.example.test",
    robotPublicKeyHex: base.keys.sensor.publicKeyHex,
    fetchImpl: async (_url, opts) => {
      const dispatch = JSON.parse(opts.body);
      const { ack } = signRoboPayAck({ dispatch, robotIssuer: base.keys.sensor, receivedAt: NOW });
      return { ok: true, status: 200, json: async () => ({ ack }) };
    },
  });
  const result = await runFabricRoboticsPipeline({ ...base.args, tunnel });
  assert.equal(result.ok, true, result.error);
  assert.ok(result.steps.some((s) => s.name === "robopay_ack" && s.pass), "ack step present and passing");
  assert.equal(result.robopayAck.kind, "TASK_ACK");
  assert.equal(result.completion.kind, "COMPLETION");
});

test("pipeline over HTTP tunnel: a forged ack response BLOCKs before completion", async () => {
  const { createHttpRoboPayTunnel, signRoboPayAck } = await import("../packages/adapters/robopay.js");
  const base = setup();
  const tunnel = createHttpRoboPayTunnel({
    baseUrl: "https://tunnel.example.test",
    robotPublicKeyHex: base.keys.sensor.publicKeyHex,
    fetchImpl: async (_url, opts) => {
      const dispatch = JSON.parse(opts.body);
      const { ack } = signRoboPayAck({ dispatch, robotIssuer: base.keys.operator, receivedAt: NOW });
      return { ok: true, status: 200, json: async () => ({ ack }) };
    },
  });
  const result = await runFabricRoboticsPipeline({ ...base.args, tunnel });
  assert.equal(result.ok, false);
  assert.equal(result.decision, "BLOCK");
  assert.equal(result.completion, null);
  assert.equal(result.steps.at(-1).name, "robopay_ack");
});
