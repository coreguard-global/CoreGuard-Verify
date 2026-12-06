import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, verify as cryptoVerify } from "node:crypto";

import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation } from "../packages/core/src/robot-guard.js";
import { createRedactedAuthorization, verifyRedactedAuthorization, verifyFullReveal, createMerkleDisclosure, verifyMerkleDisclosure, verifyMerkleReveal } from "../packages/core/src/robot-disclosure.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

function setup() {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const authorized = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: {
      operation: "deliver.parcel",
      amount: "1.5",
      destination: keys.destination,
      measurement,
      sensorSignature: signMeasurement(keys.sensor, task, measurement),
    },
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  assert.equal(authorized.ok, true, authorized.error);
  return { keys, authorization: authorized.authorization };
}

const saltFor = (field) => Buffer.from(`salt-for-${field}`).toString("hex").padEnd(32, "0").slice(0, 32);

test("a redacted copy verifies and hides the sensitive fields", () => {
  const { keys, authorization } = setup();
  const created = createRedactedAuthorization({
    authorization,
    discloseFields: ["robotId", "operation", "amount", "issuedAt"],
    holder: keys.guard,
    issuedAt: NOW + 300,
    saltFor,
  });
  assert.equal(created.ok, true, created.error);
  const serialized = JSON.stringify(created.redacted);
  assert.ok(!serialized.includes(keys.destination), "destination must be hidden");
  assert.ok(!serialized.includes('"42"'), "measurement value must be hidden");
  assert.equal(created.redacted.destination.commitment.length, 64);

  const verified = verifyRedactedAuthorization({
    redacted: created.redacted,
    manifest: created.manifest,
    holderPublicKeys: [keys.guard.publicKeyHex],
  });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons));
});

test("tampering a disclosed field BLOCKs (commitment mismatch)", () => {
  const { keys, authorization } = setup();
  const created = createRedactedAuthorization({
    authorization,
    holder: keys.guard,
    issuedAt: NOW + 300,
    saltFor,
  });
  const tampered = structuredClone(created.redacted);
  tampered.amount = "0.1";
  const result = verifyRedactedAuthorization({
    redacted: tampered,
    manifest: created.manifest,
    holderPublicKeys: [keys.guard.publicKeyHex],
  });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.checks.some((check) => !check.ok && check.id === "DISCLOSED_MATCHES_COMMITMENT"));
});

test("a forged manifest signature BLOCKs", () => {
  const { keys, authorization } = setup();
  const created = createRedactedAuthorization({
    authorization,
    holder: keys.guard,
    issuedAt: NOW + 300,
    saltFor,
  });
  const forged = structuredClone(created.manifest);
  forged.signature = "0".repeat(128);
  const result = verifyRedactedAuthorization({
    redacted: created.redacted,
    manifest: forged,
    holderPublicKeys: [keys.guard.publicKeyHex],
  });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.checks.some((check) => !check.ok && check.id === "SIGNATURE_VALID"));
});

test("full reveal proves every hidden field; a wrong salt BLOCKs", () => {
  const { keys, authorization } = setup();
  const created = createRedactedAuthorization({
    authorization,
    holder: keys.guard,
    issuedAt: NOW + 300,
    saltFor,
  });
  const revealed = verifyFullReveal({
    authorization,
    redacted: created.redacted,
    manifest: created.manifest,
    salts: created.reveal.salts,
  });
  assert.equal(revealed.decision, "PASS", JSON.stringify(revealed.reasons));

  const wrong = verifyFullReveal({
    authorization,
    redacted: created.redacted,
    manifest: created.manifest,
    salts: { ...created.reveal.salts, destination: "f".repeat(32) },
  });
  assert.equal(wrong.decision, "BLOCK");
});

test("hiding fields without a salt source is refused", () => {
  const { keys, authorization } = setup();
  const refused = createRedactedAuthorization({
    authorization,
    holder: keys.guard,
    issuedAt: NOW + 300,
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "SALT_SOURCE_REQUIRED");
});

test("a native verifier makes the same decision", () => {
  const { keys, authorization } = setup();
  const created = createRedactedAuthorization({
    authorization,
    holder: keys.guard,
    issuedAt: NOW + 300,
    saltFor,
  });
  const nativeVerify = (publicKeyHex, message, signatureHex) => {
    try {
      const key = createPublicKey({
        key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKeyHex, "hex")]),
        format: "der",
        type: "spki",
      });
      return cryptoVerify(null, Buffer.from(message), key, Buffer.from(signatureHex, "hex"));
    } catch {
      return false;
    }
  };
  const result = verifyRedactedAuthorization({
    redacted: created.redacted,
    manifest: created.manifest,
    holderPublicKeys: [keys.guard.publicKeyHex],
    signatureVerifier: nativeVerify,
  });
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
});

test("merkle disclosure verifies and hides sensitive fields", () => {
  const { keys, authorization } = setup();
  const created = createMerkleDisclosure({
    authorization,
    holder: keys.guard,
    issuedAt: NOW + 300,
    saltFor,
  });
  assert.equal(created.ok, true, created.error);
  const serialized = JSON.stringify(created.disclosure);
  assert.ok(!serialized.includes(keys.destination), "destination must be hidden");
  assert.ok(!serialized.includes('"42"'), "measurement value must be hidden");

  const verified = verifyMerkleDisclosure({
    disclosure: created.disclosure,
    holderPublicKeys: [keys.guard.publicKeyHex],
  });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons));
});

test("merkle disclosure: tampering a disclosed value breaks its proof", () => {
  const { keys, authorization } = setup();
  const created = createMerkleDisclosure({ authorization, holder: keys.guard, issuedAt: NOW + 300, saltFor });
  const tampered = structuredClone(created.disclosure);
  tampered.disclosed.amount.value = "0.1";
  const result = verifyMerkleDisclosure({
    disclosure: tampered,
    holderPublicKeys: [keys.guard.publicKeyHex],
  });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.checks.some((check) => !check.ok && check.id === "PROOF_MATCH"));
});

test("merkle disclosure: a forged signature BLOCKs", () => {
  const { keys, authorization } = setup();
  const created = createMerkleDisclosure({ authorization, holder: keys.guard, issuedAt: NOW + 300, saltFor });
  const forged = structuredClone(created.disclosure);
  forged.signature = "0".repeat(128);
  const result = verifyMerkleDisclosure({
    disclosure: forged,
    holderPublicKeys: [keys.guard.publicKeyHex],
  });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.checks.some((check) => !check.ok && check.id === "SIGNATURE_VALID"));
});

test("merkle reveal proves hidden fields; a wrong salt BLOCKs", () => {
  const { keys, authorization } = setup();
  const created = createMerkleDisclosure({ authorization, holder: keys.guard, issuedAt: NOW + 300, saltFor });
  const revealed = verifyMerkleReveal({
    authorization,
    disclosure: created.disclosure,
    salts: created.reveal.salts,
  });
  assert.equal(revealed.decision, "PASS", JSON.stringify(revealed.reasons));

  const wrong = verifyMerkleReveal({
    authorization,
    disclosure: created.disclosure,
    salts: { ...created.reveal.salts, destination: "f".repeat(32) },
  });
  assert.equal(wrong.decision, "BLOCK");
});

test("merkle disclosure without a salt source is refused", () => {
  const { keys, authorization } = setup();
  const refused = createMerkleDisclosure({ authorization, holder: keys.guard, issuedAt: NOW + 300 });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "SALT_SOURCE_REQUIRED");
});
