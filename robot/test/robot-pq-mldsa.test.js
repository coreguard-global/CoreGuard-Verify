import assert from "node:assert/strict";
import test from "node:test";

test("ML-DSA hybrid attestation over a guard authorization (Ed25519 AND ML-DSA)", async () => {
  const { attestAuthorizationPqHybridMlDsa, verifyAuthorizationPqHybridMlDsa } = await import("../packages/core/src/robot-pq.js");
  const { mldsaKeyGen } = await import("../../pq/src/mldsa.js");
  const { issueCapabilityToken } = await import("../packages/core/src/robot-task.js");
  const { authorizeOperation } = await import("../packages/core/src/robot-guard.js");
  const { NOW, makeRobotKeys, makeTask, signMeasurement } = await import("./fixtures.js");

  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
  const authorized = authorizeOperation({
    token,
    issuerPublicKeys: keys.operatorPublicKeys,
    request: { operation: "deliver.parcel", amount: "1.5", destination: keys.destination, measurement, sensorSignature: signMeasurement(keys.sensor, task, measurement) },
    issuer: keys.guard,
    nowSeconds: NOW + 20,
  });
  assert.equal(authorized.ok, true, authorized.error);
  const authorization = authorized.authorization;

  const mldsaKeys = mldsaKeyGen({ seedHex: "55".repeat(32) });
  const attested = attestAuthorizationPqHybridMlDsa({
    authorization,
    classicalIssuer: keys.guard,
    mldsaSecretKey: mldsaKeys.secretKey,
    nowSeconds: NOW + 30,
  });
  assert.equal(attested.ok, true, attested.error);
  assert.equal(attested.attestation.hybrid.algorithm, "Ed25519+ML-DSA-65");

  const verify = (overrides = {}) => verifyAuthorizationPqHybridMlDsa({
    attestation: attested.attestation,
    authorization,
    classicalPublicKeys: keys.guardPublicKeys,
    mldsaPublicKey: mldsaKeys.publicKey,
    nowSeconds: NOW + 40,
    ...overrides,
  });
  assert.equal(verify().decision, "PASS", JSON.stringify(verify().reasons));

  const otherAuthorization = structuredClone(authorization);
  otherAuthorization.receipt.digest = "00".repeat(32);
  assert.equal(verify({ authorization: otherAuthorization }).decision, "BLOCK");
  assert.equal(verify({ nowSeconds: attested.attestation.expiresAt + 1 }).decision, "BLOCK");

  const forgedClassical = structuredClone(attested.attestation);
  forgedClassical.hybrid.classical.signatureHex = "00".repeat(64);
  assert.equal(verify({ attestation: forgedClassical }).decision, "BLOCK");

  const forgedPq = structuredClone(attested.attestation);
  const sig = Buffer.from(forgedPq.hybrid.mldsa.signatureHex, "hex");
  sig[300] ^= 0xff;
  forgedPq.hybrid.mldsa.signatureHex = sig.toString("hex");
  assert.equal(verify({ attestation: forgedPq }).decision, "BLOCK");

  const otherKeys = mldsaKeyGen({ seedHex: "66".repeat(32) });
  assert.equal(verify({ mldsaPublicKey: otherKeys.publicKey }).decision, "BLOCK");
});
