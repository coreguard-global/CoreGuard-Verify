import { test } from "node:test";
import assert from "node:assert/strict";

import { createFacilitator, createMemoryReplayStore, sandboxSettler } from "../packages/core/src/facilitator.js";
import { createPaymentRequirements, piToStroops } from "../packages/core/src/pi-scheme.js";
import { setup, NOW } from "./fixtures.js";

function facilitator(fixture, overrides = {}) {
  return createFacilitator({
    issuerPublicKeys: fixture.issuerPublicKeys,
    settler: sandboxSettler(),
    nowSeconds: NOW + 30,
    ...overrides,
  });
}

test("the exact scheme verifies and settles", async () => {
  const fixture = setup({ amount: "1.5", price: "1.5" });
  const f = facilitator(fixture);
  const verified = f.verify({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(verified.isValid, true, verified.invalidReason);
  assert.equal(verified.network, "pinet:testnet");

  const settled = await f.settle({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(settled.success, true, settled.errorReason);
  assert.match(settled.transaction, /^sandbox:/);
  assert.equal(settled.network, "pinet:testnet");
});

test("a settled payload cannot be settled twice", async () => {
  const fixture = setup({ amount: "1.5", price: "1.5" });
  const f = facilitator(fixture);
  const first = await f.settle({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(first.success, true);
  const replay = await f.settle({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(replay.success, false);
  assert.equal(replay.errorReason, "duplicate_settlement");
});

test("a failed settlement releases the receipt for a retry", async () => {
  const fixture = setup({ amount: "1.5", price: "1.5" });
  let fail = true;
  const settler = {
    async settle() {
      if (fail) throw Object.assign(new Error("platform down"), { code: "settle_pi_node_failure" });
      return { transaction: "pi_tx_1", payer: null };
    },
  };
  const f = facilitator(fixture, { settler });
  const failed = await f.settle({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(failed.success, false);
  assert.equal(failed.errorReason, "settle_pi_node_failure");
  fail = false;
  const retried = await f.settle({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(retried.success, true, retried.errorReason);
});

test("the amount must match the exact scheme price", () => {
  const fixture = setup({ amount: "1.5", price: "2" });
  const f = facilitator(fixture);
  const result = f.verify({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(result.isValid, false);
  assert.equal(result.invalidReason, "invalid_exact_pi_payload_amount_mismatch");
});

test("upto accepts less than the price and refuses more", () => {
  const under = setup({ amount: "1.5", price: "2", scheme: "upto" });
  const fUnder = facilitator(under);
  assert.equal(fUnder.verify({ paymentPayload: under.paymentPayload, paymentRequirements: under.requirements }).isValid, true);

  const over = setup({ amount: "3", price: "2", scheme: "upto" });
  const fOver = facilitator(over);
  const result = fOver.verify({ paymentPayload: over.paymentPayload, paymentRequirements: over.requirements });
  assert.equal(result.isValid, false);
  assert.equal(result.invalidReason, "invalid_upto_pi_payload_amount_mismatch");
});

test("a wrong payee is refused", () => {
  const fixture = setup({ price: "1.5" });
  const other = createPaymentRequirements({
    amount: piToStroops("1.5"),
    payTo: "GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD",
    network: "testnet",
  });
  const f = facilitator(fixture);
  const result = f.verify({
    paymentPayload: { ...fixture.paymentPayload, accepted: other },
    paymentRequirements: other,
  });
  assert.equal(result.invalidReason, "invalid_exact_pi_payload_recipient_mismatch");
});

test("an expired authorization is refused", () => {
  const fixture = setup({ price: "1.5" });
  const f = facilitator(fixture, { nowSeconds: NOW + 1000 });
  const result = f.verify({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(result.isValid, false);
  assert.equal(result.invalidReason, "invalid_exact_pi_payload_authorization_expired");
});

test("a payload for another network is refused", () => {
  const fixture = setup({ price: "1.5" });
  const mainnet = createPaymentRequirements({
    amount: piToStroops("1.5"),
    payTo: fixture.destination,
    network: "mainnet",
  });
  const f = facilitator(fixture);
  const result = f.verify({
    paymentPayload: { ...fixture.paymentPayload, accepted: mainnet },
    paymentRequirements: mainnet,
  });
  assert.equal(result.invalidReason, "invalid_network");
});

test("accepted must equal the advertised requirements", () => {
  const fixture = setup({ price: "1.5" });
  const other = createPaymentRequirements({ amount: piToStroops("1.5"), payTo: fixture.destination, maxTimeoutSeconds: 120 });
  const f = facilitator(fixture);
  const result = f.verify({ paymentPayload: fixture.paymentPayload, paymentRequirements: other });
  assert.equal(result.invalidReason, "invalid_payment_requirements");
});

test("a malformed envelope or receipt is refused, never allowed", () => {
  const fixture = setup({ price: "1.5" });
  const f = facilitator(fixture);
  assert.equal(f.verify({}).invalidReason, "invalid_payment_requirements");
  const noVersion = { ...fixture.paymentPayload, x402Version: 1 };
  assert.equal(f.verify({ paymentPayload: noVersion, paymentRequirements: fixture.requirements }).invalidReason, "invalid_envelope");
  const tampered = structuredClone(fixture.paymentPayload);
  tampered.payload.receipt.signature = "0".repeat(128);
  const result = f.verify({ paymentPayload: tampered, paymentRequirements: fixture.requirements });
  assert.equal(result.isValid, false);
  assert.equal(result.invalidReason, "invalid_pi_receipt");
});

test("an unpinned issuer key is refused", () => {
  const fixture = setup({ price: "1.5" });
  const f = facilitator(fixture, { issuerPublicKeys: [] });
  const result = f.verify({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(result.invalidReason, "invalid_pi_receipt");
});

test("the replay store is shared across facilitators, not per call", async () => {
  const fixture = setup({ price: "1.5" });
  const replayStore = createMemoryReplayStore();
  const a = facilitator(fixture, { replayStore });
  const b = facilitator(fixture, { replayStore });
  assert.equal((await a.settle({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements })).success, true);
  const second = await b.settle({ paymentPayload: fixture.paymentPayload, paymentRequirements: fixture.requirements });
  assert.equal(second.success, false);
  assert.equal(second.errorReason, "duplicate_settlement");
});

test("settleBatch settles every valid item exactly once", async () => {
  const first = setup({ amount: "1.5", price: "1.5" });
  const second = setup({ amount: "2", price: "2" });
  const f = facilitator(first);
  const batch = await f.settleBatch({
    items: [
      { paymentPayload: first.paymentPayload, paymentRequirements: first.requirements },
      { paymentPayload: second.paymentPayload, paymentRequirements: second.requirements },
    ],
  });
  assert.equal(batch.success, true, batch.errorReason);
  assert.equal(batch.settledCount, 2);
  assert.ok(batch.results.every((result) => result.success && /^sandbox:/.test(result.transaction)));
  const replay = await f.settleBatch({
    items: [
      { paymentPayload: first.paymentPayload, paymentRequirements: first.requirements },
      { paymentPayload: second.paymentPayload, paymentRequirements: second.requirements },
    ],
  });
  assert.equal(replay.success, false);
  assert.equal(replay.settledCount, 0);
});

test("settleBatch refuses the whole batch when one item is invalid", async () => {
  const first = setup({ amount: "1.5", price: "1.5" });
  const broken = setup({ amount: "1.5", price: "2" });
  let settleCalls = 0;
  const settler = {
    async settle() {
      settleCalls += 1;
      return { transaction: "pi_tx_batch", payer: null };
    },
  };
  const f = facilitator(first, { settler });
  const batch = await f.settleBatch({
    items: [
      { paymentPayload: first.paymentPayload, paymentRequirements: first.requirements },
      { paymentPayload: broken.paymentPayload, paymentRequirements: broken.requirements },
    ],
  });
  assert.equal(batch.success, false);
  assert.equal(batch.errorReason, "batch_invalid");
  assert.equal(batch.settledCount, 0);
  assert.equal(settleCalls, 0);
});

test("settleBatch refuses a duplicate inside the batch", async () => {
  const first = setup({ amount: "1.5", price: "1.5" });
  const f = facilitator(first);
  const item = { paymentPayload: first.paymentPayload, paymentRequirements: first.requirements };
  const batch = await f.settleBatch({ items: [item, item] });
  assert.equal(batch.success, false);
  assert.equal(batch.errorReason, "batch_invalid");
  assert.equal(batch.settledCount, 0);
});
