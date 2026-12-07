import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { groth16 } from "snarkjs";

import { verifyAmountBinding } from "../../robot/packages/core/src/robot-zk-binding.js";
import { expectedPublicSignals, samePublicSignals } from "../src/witness.mjs";

const read = (name) => JSON.parse(readFileSync(new URL(`../vectors/${name}`, import.meta.url), "utf8"));

const manifest = read("manifest.json");
const vector = read("vector.json");
const binding = read("binding.json");
const opening = read("opening.json");
const proof = read("proof.json");
const publicSignals = read("public.json");
const vk = read("verification_key.json");

test("the committed manifest is a labelled dev setup, not a trusted ceremony", () => {
  assert.equal(manifest.v, "RZKB/1");
  assert.equal(manifest.protocol, "groth16");
  assert.equal(manifest.curve, "bn-128");
  assert.equal(manifest.setup.status, "DEV_SETUP_NOT_AUDITED");
  assert.match(manifest.setup.warning, /toxic waste/i);
  assert.match(manifest.note, /does not make the setup trusted/i);
  assert.equal(publicSignals.length, manifest.publicSignals);
  assert.equal(publicSignals.length, 65);
  assert.equal(manifest.constraints > 25_000 && manifest.constraints < 40_000, true);
});

test("the proof verifies and its public signals are the signed binding", async () => {
  const verified = await groth16.verify(vk, publicSignals, proof);
  assert.equal(verified, true);
  assert.equal(proof.protocol, "groth16");
  assert.equal(proof.curve, "bn128");
  assert.equal(samePublicSignals(publicSignals, expectedPublicSignals({ binding, ceiling: vector.ceiling })), true);
});

test("the guard signature over the binding verifies against the pinned vector key", () => {
  const verified = verifyAmountBinding({
    binding,
    issuerPublicKeys: [vector.issuerPublicKeyHex],
    nowSeconds: vector.issuedAt + 60,
  });
  assert.equal(verified.decision, "PASS", JSON.stringify(verified.reasons));
});

test("the proof and its public signals never contain the amount or the salt", () => {
  const published = `${JSON.stringify(proof)}${JSON.stringify(publicSignals)}`;
  assert.ok(!published.includes(opening.amountStroops), "amount stroops leaked");
  assert.ok(!published.includes(vector.amount), "decimal amount leaked");
  assert.ok(!published.includes(opening.saltHex), "salt leaked");
  assert.ok(!published.includes(vector.saltHex));
});

test("raising the ceiling in the public signals is refused", async () => {
  const raised = [...publicSignals];
  raised[64] = "600000000";
  assert.equal(await groth16.verify(vk, raised, proof), false);
});

test("swapping the receipt digest in the public signals is refused", async () => {
  const swapped = [...publicSignals];
  swapped[0] = String((Number(swapped[0]) + 1) % 256);
  assert.equal(await groth16.verify(vk, swapped, proof), false);
});

test("tampering with a proof element is refused", async () => {
  const tampered = structuredClone(proof);
  tampered.pi_a[1] = tampered.pi_a[1] === "1" ? "2" : "1";
  assert.equal(await groth16.verify(vk, publicSignals, tampered), false);
});

test("the committed artifact hashes match the manifest", async () => {
  const { createHash } = await import("node:crypto");
  const hash = (name) => createHash("sha256").update(readFileSync(new URL(`../vectors/${name}`, import.meta.url))).digest("hex");
  assert.equal(hash("verification_key.json"), manifest.verificationKeySha256);
  assert.equal(hash("proof.json"), manifest.proofSha256);
  assert.equal(hash("public.json"), manifest.publicSha256);
  assert.equal(hash("binding.json"), manifest.bindingSha256);
});
