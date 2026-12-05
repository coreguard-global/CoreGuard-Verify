import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizePiAmount,
  piAmountToStroops,
  comparePiAmounts,
  isPositivePiAmount,
  createPaymentIntent,
  normalizePaymentIntent,
  paymentIntentHash,
} from "../packages/core/src/intent.js";
import {
  normalizePolicy,
  createPaymentPolicy,
  evaluatePaymentPolicy,
  policyHash,
  MAX_RECEIPT_TTL_SECONDS,
} from "../packages/core/src/policy.js";
import { publicKeyToStrKey } from "../packages/core/src/keys.js";
import { createIssuer } from "../packages/core/src/issuer.js";
import { seed } from "./fixtures.js";

const destination = publicKeyToStrKey(createIssuer({ seedHex: seed("intent-dest") }).publicKeyHex);

test("Pi amounts normalize to one spelling", () => {
  assert.equal(normalizePiAmount("1.5000000"), "1.5");
  assert.equal(normalizePiAmount("1.0"), "1");
  assert.equal(normalizePiAmount("0.0000001"), "0.0000001");
  assert.equal(normalizePiAmount("10"), "10");
  assert.throws(() => normalizePiAmount(1.5), /decimal string/);
  assert.throws(() => normalizePiAmount("01"), /invalid/);
  assert.throws(() => normalizePiAmount("1.12345678"), /invalid/);
  assert.throws(() => normalizePiAmount("-1"), /invalid/);
  assert.throws(() => normalizePiAmount("1e3"), /invalid/);
});

test("stroops compare exactly", () => {
  assert.equal(piAmountToStroops("1.5"), 15_000_000n);
  assert.equal(piAmountToStroops("0.0000001"), 1n);
  assert.equal(comparePiAmounts("1.5", "1.5000000"), 0);
  assert.equal(comparePiAmounts("1.5000001", "1.5"), 1);
  assert.equal(comparePiAmounts("0.0000001", "0.0000002"), -1);
  assert.equal(isPositivePiAmount("0"), false);
  assert.equal(isPositivePiAmount("0.0000001"), true);
});

test("payment intent is normalized and validated", () => {
  const intent = createPaymentIntent({
    network: "testnet",
    paymentId: "pay_1",
    amount: "1.5000000",
    destination,
    memo: "m1",
  });
  assert.deepEqual(intent, {
    v: "PIAR/1",
    network: "pinet:testnet",
    paymentId: "pay_1",
    amount: "1.5",
    asset: "PI",
    destination,
    memo: "m1",
  });
  assert.deepEqual(normalizePaymentIntent(intent), intent);
  assert.equal(paymentIntentHash(intent), paymentIntentHash({ ...intent }));
  assert.notEqual(paymentIntentHash(intent), paymentIntentHash({ ...intent, amount: "1.6" }));
});

test("payment intent rejects malformed input", () => {
  const base = {
    network: "testnet",
    paymentId: "pay_1",
    amount: "1",
    destination,
    memo: "",
  };
  assert.throws(() => createPaymentIntent({ ...base, destination: "Gshort" }), /destination/);
  assert.throws(() => createPaymentIntent({ ...base, destination: "X" + destination.slice(1) }), /destination/);
  assert.throws(() => createPaymentIntent({ ...base, asset: "USDT" }), /asset/);
  assert.throws(() => createPaymentIntent({ ...base, paymentId: "bad id" }), /paymentId/);
  assert.throws(() => createPaymentIntent({ ...base, paymentId: "" }), /paymentId/);
  assert.throws(() => createPaymentIntent({ ...base, memo: "x".repeat(29) }), /28 UTF-8 bytes/);
  assert.throws(() => createPaymentIntent({ ...base, memo: "a\u0000b" }), /control/);
  assert.throws(() => createPaymentIntent({ ...base, network: "ethereum" }), /unknown network/);
  assert.throws(() => createPaymentIntent({ ...base, amount: "0" }), /greater than zero/);
  assert.throws(() => normalizePaymentIntent({ ...base }), /unknown intent fields|missing intent fields/);
});

test("policy normalizes and rejects ambiguity", () => {
  const policy = createPaymentPolicy({ amountMax: "2.0", destination, maxTtlSeconds: "600" });
  assert.deepEqual(policy, {
    v: "PIAR/1",
    purpose: "PAYMENT",
    asset: "PI",
    amountMax: "2",
    destination,
    maxTtlSeconds: "600",
  });
  assert.equal(policyHash(policy), policyHash({ ...policy }));
  assert.equal(normalizePolicy(policy).ok, true);
  assert.equal(normalizePolicy({ ...policy, extra: "x" }).ok, false);
  assert.equal(normalizePolicy({ ...policy, asset: "USDT" }).ok, false);
  assert.equal(normalizePolicy({ ...policy, amountMax: "0" }).ok, false);
  assert.equal(normalizePolicy({ ...policy, amountMax: "1e3" }).ok, false);
  assert.equal(normalizePolicy({ ...policy, destination: "abc" }).ok, false);
  assert.equal(normalizePolicy({ ...policy, maxTtlSeconds: String(MAX_RECEIPT_TTL_SECONDS + 1) }).ok, false);
  assert.equal(normalizePolicy({ ...policy, maxTtlSeconds: "0" }).ok, false);
});

test("policy evaluation is deterministic and fail-closed", () => {
  const intent = createPaymentIntent({
    network: "testnet",
    paymentId: "pay_2",
    amount: "1.5",
    destination,
    memo: "",
  });
  const policy = createPaymentPolicy({ amountMax: "2", destination, maxTtlSeconds: "600" });
  const pass = evaluatePaymentPolicy(policy, intent);
  assert.equal(pass.result, "SATISFIED");
  assert.deepEqual(pass.rules.map((r) => r.ruleId), ["ASSET", "AMOUNT_MAX", "DESTINATION"]);

  const over = evaluatePaymentPolicy(policy, { ...intent, amount: "2.0000001" });
  assert.equal(over.result, "VIOLATED");
  assert.equal(over.rules.find((r) => r.ruleId === "AMOUNT_MAX").result, "FAIL");

  const wrongDest = evaluatePaymentPolicy(policy, { ...intent, destination: publicKeyToStrKey(createIssuer({ seedHex: seed("other-dest") }).publicKeyHex) });
  assert.equal(wrongDest.result, "VIOLATED");

  const anyDest = createPaymentPolicy({ amountMax: "2", destination: "*", maxTtlSeconds: "600" });
  assert.equal(evaluatePaymentPolicy(anyDest, intent).result, "SATISFIED");
});
