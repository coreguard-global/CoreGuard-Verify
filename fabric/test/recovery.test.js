import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPrivateKey } from "node:crypto";

import { buildRecoveryMessage, signRecoveryMessage, verifyRecoverySignature } from "../packages/core/src/recovery.js";

const vectors = JSON.parse(readFileSync(new URL("../conformance/official-vectors.json", import.meta.url), "utf8"));

function officialPrivateKey() {
  const seed = Buffer.from(vectors.recovery.privateKeySeedHex, "hex");
  return createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
    format: "der",
    type: "pkcs8",
  });
}

test("the recovery message matches the official SDK", () => {
  assert.equal(buildRecoveryMessage(vectors.recovery.challengeId, vectors.recovery.nonce), vectors.recovery.message);
});

test("our signature matches the official SDK byte for byte", () => {
  const signature = signRecoveryMessage(vectors.recovery.message, officialPrivateKey(), "base64");
  assert.equal(signature, vectors.recovery.signatureBase64);
});

test("the official signature verifies against the official public key", () => {
  assert.equal(
    verifyRecoverySignature({
      message: vectors.recovery.message,
      signature: vectors.recovery.signatureBase64,
      publicKeyHex: vectors.recovery.publicKeyHex,
    }),
    true
  );
});

test("a tampered message, signature or key is refused", () => {
  const { message, signatureBase64, publicKeyHex } = vectors.recovery;
  assert.equal(verifyRecoverySignature({ message: message + "x", signature: signatureBase64, publicKeyHex }), false);
  assert.equal(verifyRecoverySignature({ message, signature: "A".repeat(88), publicKeyHex }), false);
  assert.equal(verifyRecoverySignature({ message, signature: signatureBase64, publicKeyHex: "0".repeat(64) }), false);
  assert.equal(verifyRecoverySignature({ message, signature: signatureBase64, publicKeyHex: "not-hex" }), false);
});

test("hex encoding round-trips", () => {
  const signature = signRecoveryMessage(vectors.recovery.message, officialPrivateKey(), "hex");
  assert.equal(
    verifyRecoverySignature({ message: vectors.recovery.message, signature, publicKeyHex: vectors.recovery.publicKeyHex, encoding: "hex" }),
    true
  );
});

test("an empty challenge is refused", () => {
  assert.throws(() => buildRecoveryMessage("", "n"), /challengeId/);
  assert.throws(() => buildRecoveryMessage("ch", ""), /nonce/);
});
