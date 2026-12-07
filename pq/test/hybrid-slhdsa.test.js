import assert from "node:assert/strict";
import test from "node:test";

import { ed25519IssuerFromSeedHex, signHybridSlhDsa, verifyHybridSlhDsa } from "../src/hybrid.js";
import { slhdsaKeyGen } from "../src/slhdsa.js";

const SET = "SLH-DSA-SHA2-128f"; // fast-signing set for tests; 128s is covered by ACVP vectors

function setup() {
  const classical = ed25519IssuerFromSeedHex("44".repeat(32));
  const keys = slhdsaKeyGen({ parameterSet: SET, skSeedHex: "11".repeat(16), skPrfHex: "22".repeat(16), pkSeedHex: "33".repeat(16) });
  const envelope = signHybridSlhDsa({
    classicalIssuer: classical,
    slhdsaSecretKey: keys.secretKey,
    slhdsaParameterSet: SET,
    message: "receipt-123",
  });
  return { classical, keys, envelope };
}

test("Ed25519+SLH-DSA hybrid PASS requires and accepts both signatures", () => {
  const { classical, keys, envelope } = setup();
  assert.equal(envelope.algorithm, `Ed25519+${SET}`);
  assert.equal(envelope.slhdsa.publicKeyHex, keys.publicKey.toString("hex"));
  const result = verifyHybridSlhDsa({
    envelope,
    message: "receipt-123",
    classicalPublicKeys: [classical.publicKeyHex],
    slhdsaPublicKey: keys.publicKey,
  });
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
});

test("hybrid BLOCKs when the classical half is forged", () => {
  const { classical, keys, envelope } = setup();
  const forged = structuredClone(envelope);
  forged.classical.signatureHex = "00".repeat(64);
  const r = verifyHybridSlhDsa({ envelope: forged, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], slhdsaPublicKey: keys.publicKey });
  assert.equal(r.decision, "BLOCK");
  assert.ok(r.reasons.some((x) => x.code === "CLASSICAL_SIGNATURE_VALID"));
});

test("hybrid BLOCKs when the SLH-DSA half is forged or its key is unpinned", () => {
  const { classical, keys, envelope } = setup();
  const forged = structuredClone(envelope);
  const sig = Buffer.from(forged.slhdsa.signatureHex, "hex");
  sig[500] ^= 0xff;
  forged.slhdsa.signatureHex = sig.toString("hex");
  const r = verifyHybridSlhDsa({ envelope: forged, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], slhdsaPublicKey: keys.publicKey });
  assert.equal(r.decision, "BLOCK");
  assert.ok(r.reasons.some((x) => x.code === "PQ_SIGNATURE_VALID"));

  const other = slhdsaKeyGen({ parameterSet: SET, skSeedHex: "55".repeat(16), skPrfHex: "66".repeat(16), pkSeedHex: "77".repeat(16) });
  const wrongPin = verifyHybridSlhDsa({ envelope, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], slhdsaPublicKey: other.publicKey });
  assert.equal(wrongPin.decision, "BLOCK");
  assert.ok(wrongPin.reasons.some((x) => x.code === "PQ_PUBLIC_KEY_PINNED"));
});

test("hybrid BLOCKs a different message and malformed envelopes (never throws)", () => {
  const { classical, keys, envelope } = setup();
  assert.equal(verifyHybridSlhDsa({ envelope, message: "receipt-124", classicalPublicKeys: [classical.publicKeyHex], slhdsaPublicKey: keys.publicKey }).decision, "BLOCK");
  for (const bad of [null, {}, { v: 99 }, "junk"]) {
    assert.equal(verifyHybridSlhDsa({ envelope: bad, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], slhdsaPublicKey: keys.publicKey }).decision, "BLOCK");
  }
});
