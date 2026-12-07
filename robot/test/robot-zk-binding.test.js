import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";

import {
  PREIMAGE_BYTES,
  SALT_BYTES,
  bindingDigestOf,
  bindingPreimage,
  createAmountBinding,
  piAmountToStroops,
  verifyAmountBinding,
} from "../packages/core/src/robot-zk-binding.js";

const NOW = 1_800_000_000;
const RECEIPT = "a1".repeat(32);

function makeKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" });
  return {
    publicKeyHex: Buffer.from(jwk.x, "base64url").toString("hex"),
    sign: (bytes) => cryptoSign(null, Buffer.from(bytes), privateKey).toString("hex"),
  };
}

function authorization(overrides = {}) {
  return { kind: "AUTHORIZATION", amount: "1.5", receipt: { digest: RECEIPT }, ...overrides };
}

function issue(key = makeKey(), extra = {}) {
  return createAmountBinding({
    authorization: authorization(),
    issuer: key,
    nowSeconds: NOW,
    saltHex: "0a".repeat(SALT_BYTES),
    ...extra,
  });
}

test("the guard binds the authorization amount to its receipt digest and signs it", () => {
  const guard = makeKey();
  const issued = issue(guard);
  assert.equal(issued.ok, true, issued.error);
  assert.equal(issued.opening.amountStroops, "15000000");
  assert.equal(issued.opening.saltHex, "0a".repeat(SALT_BYTES));
  assert.equal(issued.binding.receiptDigest, RECEIPT);
  assert.equal(issued.binding.bindingDigest, bindingDigestOf({ receiptDigest: RECEIPT, amountStroops: "15000000", saltHex: issued.opening.saltHex }));
  assert.equal(Object.keys(issued.binding).length, 8);
  assert.ok(!JSON.stringify(issued.binding).includes("15000000"), "the binding must not carry the amount");
  assert.ok(!JSON.stringify(issued.binding).includes(issued.opening.saltHex), "the binding must not carry the salt");

  const verified = verifyAmountBinding({ binding: issued.binding, issuerPublicKeys: [guard.publicKeyHex], nowSeconds: NOW + 10 });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons));
  assert.ok(verified.checks.every((check) => check.ok));
});

test("the preimage is exactly one SHA-256 block: digest || amount BE64 || salt", () => {
  const bytes = bindingPreimage({ receiptDigest: RECEIPT, amountStroops: "15000000", saltHex: "0b".repeat(SALT_BYTES) });
  assert.equal(bytes.length, PREIMAGE_BYTES);
  assert.equal(bytes.length, 55);
  assert.equal(bytes.subarray(0, 32).toString("hex"), RECEIPT);
  assert.equal(bytes.readBigUInt64BE(32), 15_000_000n);
  assert.equal(bytes.subarray(40, 55).toString("hex"), "0b".repeat(SALT_BYTES));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), bindingDigestOf({ receiptDigest: RECEIPT, amountStroops: "15000000", saltHex: "0b".repeat(SALT_BYTES) }));
});

test("two issuances of the same amount differ, so the digest is not a dictionary", () => {
  const guard = makeKey();
  const a = createAmountBinding({ authorization: authorization(), issuer: guard, nowSeconds: NOW });
  const b = createAmountBinding({ authorization: authorization(), issuer: guard, nowSeconds: NOW });
  assert.equal(a.ok, true, a.error);
  assert.equal(b.ok, true, b.error);
  assert.notEqual(a.opening.saltHex, b.opening.saltHex);
  assert.notEqual(a.binding.bindingDigest, b.binding.bindingDigest);
});

test("the binding is the authorization's amount, not a caller-supplied one", () => {
  assert.equal(piAmountToStroops("0.0000001"), "1");
  assert.equal(piAmountToStroops("50"), "500000000");
  assert.throws(() => piAmountToStroops("1.00000001"), /canonical/);
  assert.throws(() => piAmountToStroops("-1"), /canonical/);
  assert.throws(() => piAmountToStroops(1.5), /canonical/);

  const guard = makeKey();
  const refused = createAmountBinding({ authorization: authorization({ amount: "not-a-number" }), issuer: guard, nowSeconds: NOW });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "MALFORMED_INPUT");
  const noDigest = createAmountBinding({ authorization: { kind: "AUTHORIZATION", amount: "1" }, issuer: guard, nowSeconds: NOW });
  assert.equal(noDigest.code, "MALFORMED_INPUT");
});

test("tampering, another key and an expired window all BLOCK", () => {
  const guard = makeKey();
  const other = makeKey();
  const issued = issue(guard);

  const tampered = { ...issued.binding, bindingDigest: "ff".repeat(32) };
  assert.equal(verifyAmountBinding({ binding: tampered, issuerPublicKeys: [guard.publicKeyHex], nowSeconds: NOW }).decision, "BLOCK");

  const forged = { ...issued.binding, signature: "0".repeat(128) };
  assert.equal(verifyAmountBinding({ binding: forged, issuerPublicKeys: [guard.publicKeyHex], nowSeconds: NOW }).decision, "BLOCK");

  const wrongKey = verifyAmountBinding({ binding: issued.binding, issuerPublicKeys: [other.publicKeyHex], nowSeconds: NOW });
  assert.equal(wrongKey.decision, "BLOCK");
  assert.equal(wrongKey.code, "SIGNATURE_VALID");

  const expired = verifyAmountBinding({ binding: issued.binding, issuerPublicKeys: [guard.publicKeyHex], nowSeconds: issued.binding.expiresAt + 1 });
  assert.equal(expired.decision, "BLOCK");
  assert.equal(expired.code, "NOT_EXPIRED");

  const missingKey = verifyAmountBinding({ binding: issued.binding, issuerPublicKeys: [], nowSeconds: NOW });
  assert.equal(missingKey.code, "ISSUER_KEY_NOT_PINNED");
  assert.equal(verifyAmountBinding({ binding: null }).decision, "BLOCK");
});

test("an extra field is refused instead of silently ignored", () => {
  const guard = makeKey();
  const issued = issue(guard);
  const extended = { ...issued.binding, amount: "15000000" };
  const verified = verifyAmountBinding({ binding: extended, issuerPublicKeys: [guard.publicKeyHex], nowSeconds: NOW });
  assert.equal(verified.decision, "BLOCK");
  assert.equal(verified.code, "MALFORMED_INPUT");
});
