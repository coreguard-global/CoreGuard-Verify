import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify as cryptoVerify } from "node:crypto";

import { issueReceipt, verifyReceipt } from "../packages/core/src/receipt.js";
import { makeFixture } from "./fixtures.js";

const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function nativeVerify(publicKeyHex, message, signatureHex) {
  try {
    const key = createPublicKey({
      key: Buffer.concat([SPKI_PREFIX, Buffer.from(publicKeyHex, "hex")]),
      format: "der",
      type: "spki",
    });
    return cryptoVerify(null, Buffer.from(message), key, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

test("a receipt issued and verified with a native verifier passes", () => {
  const fixture = makeFixture();
  const issued = issueReceipt({
    network: fixture.context.network,
    intent: fixture.intent,
    policy: fixture.policy,
    issuer: fixture.issuer,
    nowSeconds: fixture.nowSeconds,
    ttlSeconds: fixture.ttlSeconds,
    signatureVerifier: nativeVerify,
  });
  assert.equal(issued.ok, true, issued.error);
  const verified = verifyReceipt({
    receipt: issued.receipt,
    context: fixture.context,
    issuerPublicKeys: fixture.issuerPublicKeys,
    nowSeconds: fixture.nowSeconds + 10,
    signatureVerifier: nativeVerify,
  });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons));
});

test("the native verifier makes the same decision as the pure-JS one", () => {
  const fixture = makeFixture();
  const tampered = structuredClone(fixture.receipt);
  tampered.signature = "0".repeat(128);
  for (const signatureVerifier of [undefined, nativeVerify]) {
    const result = verifyReceipt({
      receipt: tampered,
      context: fixture.context,
      issuerPublicKeys: fixture.issuerPublicKeys,
      nowSeconds: fixture.nowSeconds + 10,
      signatureVerifier,
    });
    assert.equal(result.decision, "BLOCK");
    assert.equal(result.code, "BAD_SIGNATURE");
  }
});

test("a verifier that always says no still BLOCKs (never a pass)", () => {
  const fixture = makeFixture();
  const result = verifyReceipt({
    receipt: fixture.receipt,
    context: fixture.context,
    issuerPublicKeys: fixture.issuerPublicKeys,
    nowSeconds: fixture.nowSeconds + 10,
    signatureVerifier: () => false,
  });
  assert.equal(result.decision, "BLOCK");
});
