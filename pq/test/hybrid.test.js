import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { createXmssStateFile, generateXmssKeyPair, loadXmssStateFile } from "../src/xmss.js";
import { ed25519IssuerFromSeedHex, signHybrid, signHybridWithStateFile, verifyHybrid } from "../src/hybrid.js";

const SEEDS = {
  secretSeedHex: "11".repeat(32),
  skPrfHex: "22".repeat(32),
  publicSeedHex: "33".repeat(32),
};

function setup() {
  const classical = ed25519IssuerFromSeedHex("44".repeat(32));
  const { state, publicKey } = generateXmssKeyPair({ h: 4, seeds: SEEDS });
  const envelope = signHybrid({ classicalIssuer: classical, pqState: state, message: "receipt-123" });
  return { classical, state, publicKey, envelope };
}

test("hybrid PASS requires and accepts both signatures", () => {
  const { classical, publicKey, envelope } = setup();
  assert.match(envelope.algorithm, /^Ed25519\+XMSS-SHA2_4_256-custom$/);
  assert.equal(envelope.pq.idx, 0);
  const result = verifyHybrid({
    envelope,
    message: "receipt-123",
    classicalPublicKeys: [classical.publicKeyHex],
    pqPublicKey: publicKey,
  });
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
  assert.equal(result.code, null);
});

test("hybrid BLOCKs when the classical half is forged or its key is unpinned", () => {
  const { classical, publicKey, envelope } = setup();
  const forged = structuredClone(envelope);
  forged.classical.signatureHex = "00".repeat(64);
  const forgedResult = verifyHybrid({ envelope: forged, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], pqPublicKey: publicKey });
  assert.equal(forgedResult.decision, "BLOCK");
  assert.ok(forgedResult.reasons.some((r) => r.code === "CLASSICAL_SIGNATURE_VALID"));

  const stranger = ed25519IssuerFromSeedHex("55".repeat(32));
  const unpinned = verifyHybrid({ envelope, message: "receipt-123", classicalPublicKeys: [stranger.publicKeyHex], pqPublicKey: publicKey });
  assert.equal(unpinned.decision, "BLOCK");
  assert.ok(unpinned.reasons.some((r) => r.code === "CLASSICAL_KEY_PINNED"));
});

test("hybrid BLOCKs when the PQ half is forged, unpinned, or bound to another key", () => {
  const { classical, publicKey, envelope } = setup();

  const forged = structuredClone(envelope);
  const sig = Buffer.from(forged.pq.signatureHex, "hex");
  sig[100] ^= 0xff;
  forged.pq.signatureHex = sig.toString("hex");
  const forgedResult = verifyHybrid({ envelope: forged, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], pqPublicKey: publicKey });
  assert.equal(forgedResult.decision, "BLOCK");
  assert.ok(forgedResult.reasons.some((r) => r.code === "PQ_SIGNATURE_VALID"));

  const otherPq = generateXmssKeyPair({ h: 4, seeds: { ...SEEDS, publicSeedHex: "66".repeat(32) } });
  const wrongPin = verifyHybrid({ envelope, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], pqPublicKey: otherPq.publicKey });
  assert.equal(wrongPin.decision, "BLOCK");
  assert.ok(wrongPin.reasons.some((r) => r.code === "PQ_PUBLIC_KEY_PINNED"));

  const swappedKey = structuredClone(envelope);
  swappedKey.pq.publicKey = otherPq.publicKey;
  const swapped = verifyHybrid({ envelope: swappedKey, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], pqPublicKey: publicKey });
  assert.equal(swapped.decision, "BLOCK");
});

test("hybrid BLOCKs a different message and malformed envelopes (never throws)", () => {
  const { classical, publicKey, envelope } = setup();
  assert.equal(
    verifyHybrid({ envelope, message: "receipt-124", classicalPublicKeys: [classical.publicKeyHex], pqPublicKey: publicKey }).decision,
    "BLOCK",
  );
  for (const bad of [null, {}, { v: 99 }, "junk", { v: 1, classical: {}, pq: {} }]) {
    const result = verifyHybrid({ envelope: bad, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], pqPublicKey: publicKey });
    assert.equal(result.decision, "BLOCK");
  }
  const noPins = verifyHybrid({ envelope, message: "receipt-123", classicalPublicKeys: [], pqPublicKey: null });
  assert.equal(noPins.decision, "BLOCK");
});

test("hybrid with a state file persists the PQ index before releasing the envelope", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cg-pq-hybrid-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "state.json");
  const classical = ed25519IssuerFromSeedHex("44".repeat(32));
  const { publicKey } = createXmssStateFile(file, { h: 4, seeds: SEEDS });

  const first = signHybridWithStateFile({ classicalIssuer: classical, pqStatePath: file, message: "receipt-123" });
  const second = signHybridWithStateFile({ classicalIssuer: classical, pqStatePath: file, message: "receipt-123" });
  assert.equal(first.pq.idx, 0);
  assert.equal(second.pq.idx, 1);
  assert.equal(loadXmssStateFile(file).idx, 2);
  for (const envelope of [first, second]) {
    const result = verifyHybrid({ envelope, message: "receipt-123", classicalPublicKeys: [classical.publicKeyHex], pqPublicKey: publicKey });
    assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
  }
});
