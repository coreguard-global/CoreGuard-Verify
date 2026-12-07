import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { createPaymentIntent } from "../../piar1/packages/core/src/intent.js";
import { createPaymentPolicy } from "../../piar1/packages/core/src/policy.js";
import { issueReceipt } from "../../piar1/packages/core/src/receipt.js";

import { issueAttestation, replayAttestationVerification, verifyAttestation } from "../src/index.js";

const NOW = 1_800_000_000;
const seed = (label) => createHash("sha256").update(`coreguard-attestation-test:${label}`).digest("hex");

function makeEntry(issuer, merchant, paymentId, amount) {
  const destination = publicKeyToStrKey(merchant.publicKeyHex);
  const intent = createPaymentIntent({ network: "testnet", paymentId, amount, destination, memo: `order-${paymentId}` });
  const policy = createPaymentPolicy({ amountMax: "10", destination, maxTtlSeconds: "600" });
  const issued = issueReceipt({ network: "testnet", intent, policy, issuer, nowSeconds: NOW, ttlSeconds: 600 });
  assert.equal(issued.ok, true, issued.error);
  return { receipt: issued.receipt, intent };
}

function setup() {
  const receiptIssuer = createIssuer({ seedHex: seed("receipt-issuer") });
  const attestationIssuer = createIssuer({ seedHex: seed("attestation-issuer") });
  const merchant = createIssuer({ seedHex: seed("merchant") });
  const entries = [
    makeEntry(receiptIssuer, merchant, "pay_att_1", "1.5"),
    makeEntry(receiptIssuer, merchant, "pay_att_2", "2.5"),
  ];
  return {
    receiptIssuer,
    attestationIssuer,
    merchant,
    entries,
    receiptIssuerPublicKeys: [receiptIssuer.publicKeyHex],
    subject: { kind: "merchant", id: "store-42", destination: publicKeyToStrKey(merchant.publicKeyHex) },
  };
}

const issue = (overrides = {}) => {
  const s = setup();
  return {
    s,
    result: issueAttestation({
      issuer: s.attestationIssuer,
      subject: s.subject,
      entries: s.entries,
      receiptIssuerPublicKeys: s.receiptIssuerPublicKeys,
      anchorRoot: "ab".repeat(32),
      nowSeconds: NOW + 60,
      ttlSeconds: 86400,
      ...overrides,
    }),
  };
};

test("issue + verify PASS over two verified receipts, replay deterministic", () => {
  const { s, result } = issue();
  assert.equal(result.ok, true, result.error);
  assert.equal(result.attestation.receiptCount, 2);
  assert.equal(result.attestation.anchorRoot, "ab".repeat(32));

  const verified = verifyAttestation({
    attestation: result.attestation,
    issuerPublicKeys: [s.attestationIssuer.publicKeyHex],
    nowSeconds: NOW + 120,
  });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons));

  const replay = replayAttestationVerification({
    attestation: result.attestation,
    issuerPublicKeys: [s.attestationIssuer.publicKeyHex],
    nowSeconds: NOW + 120,
  });
  assert.equal(replay.decision, "PASS");
  assert.equal(replay.deterministic, true);
});

test("issuance is deterministic: same set + window = byte-identical attestation", () => {
  const first = issue().result.attestation;
  const second = issue().result.attestation;
  assert.deepEqual(second, first);
});

test("issuance refuses a set containing an unverified receipt, and empty sets", () => {
  const { s, result } = issue();
  assert.equal(result.ok, true);

  const tampered = structuredClone(s.entries[0].receipt);
  tampered.policy.amountMax = "999";
  const refused = issue({ entries: [{ receipt: tampered, intent: s.entries[0].intent }, s.entries[1]] });
  assert.equal(refused.result.ok, false);
  assert.equal(refused.result.code, "RECEIPT_NOT_VERIFIED");
  assert.equal(refused.result.attestation, null);

  const empty = issue({ entries: [] });
  assert.equal(empty.result.ok, false);
  assert.equal(empty.result.code, "INSUFFICIENT_EVIDENCE");

  const duplicated = issue({ entries: [s.entries[0], s.entries[0]] });
  assert.equal(duplicated.result.ok, false);
  assert.equal(duplicated.result.code, "DUPLICATE_RECEIPT");
});

test("verification BLOCKs tampered, forged, expired and unpinned attestations", () => {
  const { s, result } = issue();
  const attestation = result.attestation;
  const verify = (overrides = {}) => verifyAttestation({
    attestation,
    issuerPublicKeys: [s.attestationIssuer.publicKeyHex],
    nowSeconds: NOW + 120,
    ...overrides,
  });
  assert.equal(verify().decision, "PASS");

  const tamperedSubject = structuredClone(attestation);
  tamperedSubject.subject.id = "store-999";
  assert.equal(verify({ attestation: tamperedSubject }).decision, "BLOCK");

  const forgedSig = structuredClone(attestation);
  forgedSig.signature = "00".repeat(64);
  const forgedResult = verify({ attestation: forgedSig });
  assert.equal(forgedResult.decision, "BLOCK");
  assert.ok(forgedResult.reasons.some((r) => r.code === "SIGNATURE_VALID"));

  assert.equal(verify({ nowSeconds: attestation.expiresAt + 1 }).decision, "BLOCK");

  const stranger = createIssuer({ seedHex: seed("stranger") });
  assert.equal(verify({ issuerPublicKeys: [stranger.publicKeyHex] }).decision, "BLOCK");

  const tamperedRefs = structuredClone(attestation);
  tamperedRefs.receiptRefs[0].digest = "00".repeat(32);
  assert.equal(verify({ attestation: tamperedRefs }).decision, "BLOCK");

  assert.equal(verifyAttestation({ attestation: null, issuerPublicKeys: [], nowSeconds: NOW }).decision, "BLOCK");
  assert.equal(verifyAttestation({}).decision, "BLOCK");
});
