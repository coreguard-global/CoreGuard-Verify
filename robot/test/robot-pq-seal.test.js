import assert from "node:assert/strict";
import test from "node:test";

test("authorization sealed to the robot hybrid key round-trips and still verifies", async () => {
  const { sealAuthorization, openAuthorization } = await import("../packages/core/src/robot-pq-seal.js");
  const { mlkemKeyGen } = await import("../../pq/src/mlkem.js");
  const { x25519KeyPairFromSeedHex } = await import("../../pq/src/seal.js");
  const { issueCapabilityToken } = await import("../packages/core/src/robot-task.js");
  const { authorizeOperation, verifyAuthorization } = await import("../packages/core/src/robot-guard.js");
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

  // Robot hybrid recipient (ML-KEM-768 + X25519), deterministic for the test.
  const mlkem = mlkemKeyGen({ dHex: "a1".repeat(32), zHex: "b2".repeat(32) });
  const x = x25519KeyPairFromSeedHex("77".repeat(32));
  const recipientPublic = {
    parameterSet: "ML-KEM-768",
    mlkemEncapsulationKeyHex: mlkem.encapsulationKey.toString("hex"),
    x25519PublicKeyHex: x.publicKeyHex,
  };
  const recipientPrivate = {
    mlkemDecapsulationKeyHex: mlkem.decapsulationKey.toString("hex"),
    x25519PrivateSeedHex: "77".repeat(32),
  };

  const sealed = sealAuthorization({ authorization, recipientPublic });
  assert.equal(sealed.ok, true, sealed.error);
  assert.equal(sealed.seal.kind, "PQ_SEALED_AUTHORIZATION");
  // No plaintext field values ride along in the clear.
  assert.equal(JSON.stringify(sealed.seal).includes(authorization.receipt.digest), false);

  const opened = openAuthorization({ sealed: sealed.seal, recipientPrivate, recipientPublic });
  assert.equal(opened.ok, true, opened.error);
  assert.deepEqual(opened.authorization, authorization);

  // The recovered envelope still passes the ordinary guard verification.
  const verified = verifyAuthorization({
    authorization: opened.authorization,
    issuerPublicKeys: keys.guardPublicKeys,
    nowSeconds: NOW + 30,
  });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons ?? verified));

  // Tampered seal: refused, no partial plaintext, no cause distinction.
  const tampered = structuredClone(sealed.seal);
  const ct = Buffer.from(tampered.seal.ciphertextHex, "hex");
  ct[0] ^= 1;
  tampered.seal.ciphertextHex = ct.toString("hex");
  const tamperedResult = openAuthorization({ sealed: tampered, recipientPrivate, recipientPublic });
  assert.equal(tamperedResult.ok, false);
  assert.equal(tamperedResult.code, "UNSEAL_FAILED");
  assert.equal(tamperedResult.authorization, null);

  // Wrong robot ML-KEM key: refused the same way.
  const otherMlkem = mlkemKeyGen({ dHex: "c3".repeat(32), zHex: "d4".repeat(32) });
  const wrongKey = openAuthorization({
    sealed: sealed.seal,
    recipientPrivate: { ...recipientPrivate, mlkemDecapsulationKeyHex: otherMlkem.decapsulationKey.toString("hex") },
  });
  assert.equal(wrongKey.ok, false);
  assert.equal(wrongKey.code, "UNSEAL_FAILED");
});
