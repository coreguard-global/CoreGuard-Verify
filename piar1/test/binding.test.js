import test from "node:test";
import assert from "node:assert/strict";

import {
  createBinding,
  normalizeBinding,
  bindingEquals,
  bindingDigest,
  bindingObservability,
  expectedBinding,
  xdrFingerprint,
  BINDING_PAYMENT,
  BINDING_XDR,
  MAX_XDR_CHARS,
} from "../packages/core/src/binding.js";
import { createPaymentIntent, paymentIntentHash } from "../packages/core/src/intent.js";
import { publicKeyToStrKey } from "../packages/core/src/keys.js";
import { createIssuer } from "../packages/core/src/issuer.js";
import { seed } from "./fixtures.js";

const destination = publicKeyToStrKey(createIssuer({ seedHex: seed("binding-dest") }).publicKeyHex);

function intent(overrides = {}) {
  return createPaymentIntent({
    network: "testnet",
    paymentId: "pay_bind_1",
    amount: "1.5",
    destination,
    memo: "m1",
    ...overrides,
  });
}

test("PAYMENT binding hashes the normalized intent", () => {
  const i = intent();
  const binding = createBinding({ network: "testnet", intent: i });
  assert.deepEqual(binding, {
    kind: BINDING_PAYMENT,
    paymentId: "pay_bind_1",
    intentHash: paymentIntentHash(i),
  });
  assert.equal(bindingObservability(binding), "OBSERVABLE");
  assert.equal(bindingEquals(binding, { ...binding }), true);
  assert.match(bindingDigest(binding), /^[0-9a-f]{64}$/);
});

test("PAYMENT binding rejects ambiguous intent/network combinations", () => {
  assert.throws(() => createBinding({ network: "testnet" }), /exactly one/);
  assert.throws(() => createBinding({ network: "testnet", intent: intent(), xdr: "abc" }), /exactly one/);
  assert.throws(() => createBinding({ network: "mainnet", intent: intent() }), /network does not match/);
  assert.throws(() => createBinding({ network: "ethereum", intent: intent() }), /unknown network/);
});

test("XDR binding fingerprints the exact envelope string", () => {
  const xdr = "AAAAAgAAAAA=";
  const binding = createBinding({ network: "testnet", xdr });
  assert.deepEqual(binding, { kind: BINDING_XDR, xdrFingerprint: xdrFingerprint(xdr) });
  assert.equal(bindingObservability(binding), "NOT_OBSERVABLE");
  assert.throws(() => xdrFingerprint(""), /non-empty/);
  assert.throws(() => xdrFingerprint(42), /non-empty/);
  assert.throws(() => xdrFingerprint("a".repeat(MAX_XDR_CHARS + 1)), /unreasonably large/);
  assert.notEqual(xdrFingerprint(xdr), xdrFingerprint(xdr + "A"));
});

test("normalizeBinding is exact about the field set", () => {
  const payment = { kind: "PAYMENT", paymentId: "p1", intentHash: "a".repeat(64) };
  assert.deepEqual(normalizeBinding(payment), payment);
  assert.throws(() => normalizeBinding({ ...payment, extra: 1 }), /exactly/);
  assert.throws(() => normalizeBinding({ kind: "PAYMENT", paymentId: "p1" }), /exactly/);
  assert.throws(() => normalizeBinding({ kind: "PAYMENT", paymentId: "", intentHash: "a".repeat(64) }), /paymentId/);
  assert.throws(() => normalizeBinding({ kind: "PAYMENT", paymentId: "p1", intentHash: "zz" }), /intentHash/);
  assert.throws(() => normalizeBinding({ kind: "XDR", xdrFingerprint: "a".repeat(64), extra: true }), /exactly/);
  assert.throws(() => normalizeBinding({ kind: "XDR", xdrFingerprint: "A".repeat(64) }), /lowercase/);
  assert.throws(() => normalizeBinding({ kind: "OTHER" }), /unknown binding kind/);
  assert.throws(() => normalizeBinding(null), /plain object/);
  assert.equal(bindingEquals(payment, { ...payment }), true);
  assert.equal(bindingEquals(payment, { kind: "OTHER" }), false);
});

test("expectedBinding mirrors createBinding from verifier context", () => {
  const i = intent();
  const payment = expectedBinding({ network: "testnet", intent: i });
  assert.equal(payment.network, "pinet:testnet");
  assert.deepEqual(payment.binding, createBinding({ network: "testnet", intent: i }));
  assert.deepEqual(payment.intent, i);

  const xdr = "AAAAAgAAAAA=";
  const xdrExpected = expectedBinding({ network: "testnet", xdr });
  assert.deepEqual(xdrExpected.binding, createBinding({ network: "testnet", xdr }));

  assert.throws(() => expectedBinding({ network: "testnet" }), /exactly one/);
  assert.throws(() => expectedBinding({ network: "testnet", intent: i, xdr }), /exactly one/);
  assert.throws(() => expectedBinding({ network: "mainnet", intent: i }), /does not match/);
  assert.throws(() => expectedBinding({ network: "nope", intent: i }), /unknown network/);
  assert.throws(() => expectedBinding(null), /plain object/);
});
