import assert from "node:assert/strict";
import test from "node:test";

test("issuer-attested PQ hybrid over a guard authorization (Ed25519 AND XMSS)", async () => {
  const { attestAuthorizationPqHybrid, verifyAuthorizationPqHybrid } = await import("../packages/core/src/robot-pq.js");
  const { generateXmssKeyPair } = await import("../../pq/src/xmss.js");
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

  const { state: pqState, publicKey: pqPublicKey } = generateXmssKeyPair({
    h: 4,
    seeds: { secretSeedHex: "11".repeat(32), skPrfHex: "22".repeat(32), publicSeedHex: "33".repeat(32) },
  });

  const attested = attestAuthorizationPqHybrid({
    authorization,
    classicalIssuer: keys.guard,
    pqState,
    nowSeconds: NOW + 30,
  });
  assert.equal(attested.ok, true, attested.error);
  assert.equal(attested.attestation.hybrid.pq.idx, 0, "one XMSS one-time key burned");
  assert.equal(pqState.idx, 1);

  const verify = (overrides = {}) => verifyAuthorizationPqHybrid({
    attestation: attested.attestation,
    authorization,
    classicalPublicKeys: keys.guardPublicKeys,
    pqPublicKey,
    nowSeconds: NOW + 40,
    ...overrides,
  });

  const passed = verify();
  assert.equal(passed.decision, "PASS", JSON.stringify(passed.reasons));

  // A different authorization (receipt digest differs) is refused.
  const otherAuthorization = structuredClone(authorization);
  otherAuthorization.receipt.digest = "00".repeat(32);
  assert.equal(verify({ authorization: otherAuthorization }).decision, "BLOCK");

  // An expired attestation is refused.
  assert.equal(verify({ nowSeconds: attested.attestation.expiresAt + 1 }).decision, "BLOCK");

  // A forged classical signature is refused even though the PQ half is real.
  const forgedClassical = structuredClone(attested.attestation);
  forgedClassical.hybrid.classical.signatureHex = "00".repeat(64);
  assert.equal(verify({ attestation: forgedClassical }).decision, "BLOCK");

  // A forged PQ signature is refused even though the classical half is real.
  const forgedPq = structuredClone(attested.attestation);
  const pqSig = Buffer.from(forgedPq.hybrid.pq.signatureHex, "hex");
  pqSig[200] ^= 0xff;
  forgedPq.hybrid.pq.signatureHex = pqSig.toString("hex");
  assert.equal(verify({ attestation: forgedPq }).decision, "BLOCK");

  // Tampering with the attestation core breaks its digest.
  const tampered = structuredClone(attested.attestation);
  tampered.receiptDigest = "ff".repeat(32);
  assert.equal(verify({ attestation: tampered }).decision, "BLOCK");

  // An unpinned PQ key is refused.
  const otherPq = generateXmssKeyPair({
    h: 4,
    seeds: { secretSeedHex: "11".repeat(32), skPrfHex: "22".repeat(32), publicSeedHex: "66".repeat(32) },
  });
  assert.equal(verify({ pqPublicKey: otherPq.publicKey }).decision, "BLOCK");
});
