import assert from "node:assert/strict";
import test from "node:test";

import { ed25519IssuerFromSeedHex, signHybridMlDsa, verifyHybridMlDsa } from "../src/hybrid.js";
import { mldsaKeyGen } from "../src/mldsa.js";

function setup() {
  const classical = ed25519IssuerFromSeedHex("44".repeat(32));
  const keys = mldsaKeyGen({ seedHex: "55".repeat(32) });
  const envelope = signHybridMlDsa({ classicalIssuer: classical, mldsaSecretKey: keys.secretKey, message: "receipt-123" });
  return { classical, keys, envelope };
}

test("Ed25519+ML-DSA hybrid PASS requires and accepts both signatures", () => {
  const { classical, keys, envelope } = setup();
  assert.equal(envelope.algorithm, "Ed25519+ML-DSA-65");
  assert.equal(envelope.mldsa.publicKeyHex, keys.publicKey.toString("hex"));
  const result = verifyHybridMlDsa({
    envelope,
    message: "receipt-123",
    classicalPublicKeys: [classical.publicKeyHex],
    mldsaPublicKey: keys.publicKey,
  });
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
});

test("hybrid BLOCKs when the classical half is forged or unpinned", () => {
  const { classical, keys, envelope } = setup();
  const forged = structuredClone(envelope);
  forged.classical.signatureHex = "00".repeat(64);
  const r = verifyHybridMlDsa({ envelope: forged, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], mldsaPublicKey: keys.publicKey });
  assert.equal(r.decision, "BLOCK");
  assert.ok(r.reasons.some((x) => x.code === "CLASSICAL_SIGNATURE_VALID"));

  const stranger = ed25519IssuerFromSeedHex("66".repeat(32));
  const unpinned = verifyHybridMlDsa({ envelope, message: "receipt-123", classicalPublicKeys: [stranger.publicKeyHex], mldsaPublicKey: keys.publicKey });
  assert.equal(unpinned.decision, "BLOCK");
});

test("hybrid BLOCKs when the ML-DSA half is forged or its key is unpinned", () => {
  const { classical, keys, envelope } = setup();
  const forged = structuredClone(envelope);
  const sig = Buffer.from(forged.mldsa.signatureHex, "hex");
  sig[200] ^= 0xff;
  forged.mldsa.signatureHex = sig.toString("hex");
  const r = verifyHybridMlDsa({ envelope: forged, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], mldsaPublicKey: keys.publicKey });
  assert.equal(r.decision, "BLOCK");
  assert.ok(r.reasons.some((x) => x.code === "PQ_SIGNATURE_VALID"));

  const other = mldsaKeyGen({ seedHex: "77".repeat(32) });
  const wrongPin = verifyHybridMlDsa({ envelope, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], mldsaPublicKey: other.publicKey });
  assert.equal(wrongPin.decision, "BLOCK");
  assert.ok(wrongPin.reasons.some((x) => x.code === "PQ_PUBLIC_KEY_PINNED"));
});

test("hybrid BLOCKs a different message and malformed envelopes (never throws)", () => {
  const { classical, keys, envelope } = setup();
  assert.equal(verifyHybridMlDsa({ envelope, message: "receipt-124", classicalPublicKeys: [classical.publicKeyHex], mldsaPublicKey: keys.publicKey }).decision, "BLOCK");
  for (const bad of [null, {}, { v: 99 }, "junk"]) {
    assert.equal(verifyHybridMlDsa({ envelope: bad, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], mldsaPublicKey: keys.publicKey }).decision, "BLOCK");
  }
});
