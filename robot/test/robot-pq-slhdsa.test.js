import assert from "node:assert/strict";
import test from "node:test";

test("SLH-DSA hybrid attestation over a guard authorization (Ed25519 AND SLH-DSA)", async () => {
  const { attestAuthorizationPqHybridSlhDsa, verifyAuthorizationPqHybridSlhDsa } = await import("../packages/core/src/robot-pq.js");
  const { slhdsaKeyGen } = await import("../../pq/src/slhdsa.js");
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

  const SET = "SLH-DSA-SHA2-128f";
  const slhKeys = slhdsaKeyGen({ parameterSet: SET, skSeedHex: "11".repeat(16), skPrfHex: "22".repeat(16), pkSeedHex: "33".repeat(16) });
  const attested = attestAuthorizationPqHybridSlhDsa({
    authorization,
    classicalIssuer: keys.guard,
    slhdsaSecretKey: slhKeys.secretKey,
    slhdsaParameterSet: SET,
    nowSeconds: NOW + 30,
  });
  assert.equal(attested.ok, true, attested.error);
  assert.equal(attested.attestation.hybrid.algorithm, `Ed25519+${SET}`);

  const verify = (overrides = {}) => verifyAuthorizationPqHybridSlhDsa({
    attestation: attested.attestation,
    authorization,
    classicalPublicKeys: keys.guardPublicKeys,
    slhdsaPublicKey: slhKeys.publicKey,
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
  const sig = Buffer.from(forgedPq.hybrid.slhdsa.signatureHex, "hex");
  sig[1000] ^= 0xff;
  forgedPq.hybrid.slhdsa.signatureHex = sig.toString("hex");
  assert.equal(verify({ attestation: forgedPq }).decision, "BLOCK");

  const otherKeys = slhdsaKeyGen({ parameterSet: SET, skSeedHex: "44".repeat(16), skPrfHex: "55".repeat(16), pkSeedHex: "66".repeat(16) });
  assert.equal(verify({ slhdsaPublicKey: otherKeys.publicKey }).decision, "BLOCK");
});
