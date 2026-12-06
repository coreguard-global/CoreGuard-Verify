import { test } from "node:test";
import assert from "node:assert/strict";

import {
  proveAmountWithinCeiling,
  verifyAmountWithinCeiling,
  pedersenCommit,
  commitmentHex,
} from "../packages/core/src/robot-zkp.js";
import { encodePoint } from "../packages/core/src/ed25519-group.js";

const STROOPS = 10_000_000n; // 1 PI

test("a real range proof verifies and does not reveal the amount", () => {
  const amount = String(1_500_000_000n); // 150 PI
  const ceiling = String(5_000_000_000n); // 500 PI
  const proved = proveAmountWithinCeiling({ amount, ceiling, bits: 40, context: "a".repeat(64) });
  assert.equal(proved.ok, true, proved.error);
  const serialized = JSON.stringify(proved.proof);
  assert.ok(!serialized.includes(amount), "the amount must not appear in the proof");
  assert.ok(!serialized.includes("0.0000"), "no amount digits leak");
  const verified = verifyAmountWithinCeiling({ proof: proved.proof });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons));
});

test("an amount equal to the ceiling is provable (boundary)", () => {
  const ceiling = String(500n * STROOPS);
  const proved = proveAmountWithinCeiling({ amount: ceiling, ceiling, bits: 40, context: "ctx" });
  assert.equal(proved.ok, true, proved.error);
  assert.equal(verifyAmountWithinCeiling({ proof: proved.proof }).decision, "PASS");
});

test("an amount over the ceiling has no proof", () => {
  const refused = proveAmountWithinCeiling({ amount: "500000001", ceiling: "500000000" });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "OUT_OF_RANGE");
});

test("zero is provable", () => {
  const proved = proveAmountWithinCeiling({ amount: "0", ceiling: "1000", context: "ctx" });
  assert.equal(proved.ok, true, proved.error);
  assert.equal(verifyAmountWithinCeiling({ proof: proved.proof }).decision, "PASS");
});

test("tampering with a bit commitment breaks the proof", () => {
  const proved = proveAmountWithinCeiling({ amount: "42", ceiling: "1000", context: "ctx" });
  const tampered = structuredClone(proved.proof);
  tampered.range.bitCommitments[0] = tampered.range.bitCommitments[1];
  assert.equal(verifyAmountWithinCeiling({ proof: tampered }).decision, "BLOCK");
});

test("tampering with a bit challenge or response breaks the proof", () => {
  const proved = proveAmountWithinCeiling({ amount: "42", ceiling: "1000", context: "ctx" });
  for (const mutate of [
    (proof) => (proof.range.bitProofs[0].c0 = "0".repeat(64)),
    (proof) => (proof.range.bitProofs[0].z1 = "0".repeat(64)),
    (proof) => (proof.range.blindingResidual = "0".repeat(64)),
  ]) {
    const tampered = structuredClone(proved.proof);
    mutate(tampered);
    assert.equal(verifyAmountWithinCeiling({ proof: tampered }).decision, "BLOCK");
  }
});

test("swapping in a commitment for another amount breaks the complement link", () => {
  const proved = proveAmountWithinCeiling({ amount: "42", ceiling: "1000", context: "ctx" });
  const tampered = structuredClone(proved.proof);
  tampered.amountCommitment = encodePoint(pedersenCommit(43n, 7n));
  assert.equal(verifyAmountWithinCeiling({ proof: tampered }).decision, "BLOCK");
});

test("the ceiling is bound into the proof", () => {
  const proved = proveAmountWithinCeiling({ amount: "42", ceiling: "1000", context: "ctx" });
  const raised = { ...proved.proof, ceiling: "2000" };
  assert.equal(verifyAmountWithinCeiling({ proof: raised }).decision, "BLOCK");
});

test("the context is required and carried", () => {
  const withoutContext = proveAmountWithinCeiling({ amount: "1", ceiling: "10" });
  assert.equal(withoutContext.ok, true);
  assert.equal(verifyAmountWithinCeiling({ proof: withoutContext.proof }).code, "CONTEXT_PRESENT");
  const withContext = proveAmountWithinCeiling({ amount: "1", ceiling: "10", context: "abc" });
  assert.equal(withContext.proof.context, "abc");
});

test("malformed inputs are refused, never thrown", () => {
  assert.equal(proveAmountWithinCeiling({ amount: "1.5", ceiling: "10" }).code, "MALFORMED_INPUT");
  assert.equal(proveAmountWithinCeiling({ amount: "1", ceiling: "-1" }).code, "MALFORMED_INPUT");
  assert.equal(proveAmountWithinCeiling({ amount: "1", ceiling: String(2 ** 40), bits: 8 }).code, "OUT_OF_RANGE");
  assert.equal(verifyAmountWithinCeiling({ proof: null }).decision, "BLOCK");
  assert.equal(verifyAmountWithinCeiling({ proof: { v: "RPG/1", kind: "PEDERSEN_RANGE_PROOF", bits: 32, ceiling: "10" } }).decision, "BLOCK");
});

test("a commitment is hiding and binding in practice", () => {
  const blindA = "0a".repeat(32);
  const blindB = "0b".repeat(32);
  const c1 = commitmentHex(100, blindA);
  const c2 = commitmentHex(100, blindB);
  const c3 = commitmentHex(101, blindA);
  assert.notEqual(c1, c2, "same value, different blinding -> different commitment");
  assert.notEqual(c1, c3, "different value, same blinding -> different commitment");
  assert.equal(c1, commitmentHex(100, blindA), "deterministic for the same opening");
});

test("issuer-attested ZK amount proof: the guard signs the commitment", async () => {
  const { attestAmountCommitment, verifyAmountAttestation, proveAmountWithinCeiling } = await import("../packages/core/src/robot-zkp.js");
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

  // Holder: opening for the real amount (1.5 PI = 15000000 stroops).
  const blinding = "0a".repeat(32);
  const commitment = commitmentHex(15_000_000, blinding);

  const attested = attestAmountCommitment({ authorization, commitment, blinding, issuer: keys.guard, nowSeconds: NOW + 30 });
  assert.equal(attested.ok, true, attested.error);

  const proved = proveAmountWithinCeiling({ amount: "15000000", ceiling: "500000000", bits: 32, context: authorization.receipt.digest, blindingHex: blinding });
  assert.equal(proved.ok, true, proved.error);

  const verified = verifyAmountAttestation({
    attestation: attested.attestation,
    rangeProof: proved.proof,
    issuerPublicKeys: keys.guardPublicKeys,
    nowSeconds: NOW + 40,
  });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons.filter((r) => !["RANGE_CONTEXT_PRESENT"].includes(r.code)).slice(0, 6)));

  // The issuer refuses a commitment that does not open to the authorized amount.
  const wrong = attestAmountCommitment({ authorization, commitment: commitmentHex(14_999_999, blinding), blinding, issuer: keys.guard, nowSeconds: NOW + 30 });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.code, "OPENING_MISMATCH");

  // A proof about another commitment is refused.
  const other = proveAmountWithinCeiling({ amount: "42", ceiling: "500000000", bits: 32, context: authorization.receipt.digest });
  const mismatched = verifyAmountAttestation({
    attestation: attested.attestation,
    rangeProof: other.proof,
    issuerPublicKeys: keys.guardPublicKeys,
    nowSeconds: NOW + 40,
  });
  assert.equal(mismatched.decision, "BLOCK");

  // An expired attestation is refused.
  const expired = verifyAmountAttestation({
    attestation: attested.attestation,
    rangeProof: proved.proof,
    issuerPublicKeys: keys.guardPublicKeys,
    nowSeconds: attested.attestation.expiresAt + 1,
  });
  assert.equal(expired.decision, "BLOCK");

  // A forged issuer signature is refused.
  const forged = { ...attested.attestation, signature: "0".repeat(128) };
  const forgedResult = verifyAmountAttestation({
    attestation: forged,
    rangeProof: proved.proof,
    issuerPublicKeys: keys.guardPublicKeys,
    nowSeconds: NOW + 40,
  });
  assert.equal(forgedResult.decision, "BLOCK");
});
