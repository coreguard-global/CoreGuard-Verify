#!/usr/bin/env node
/**
 * Regenerate the committed proof vector from a deterministic dev issuer.
 *
 * Run after `npm run setup` has produced build/verification_key.json and
 * build/receipt_amount_binding.zkey. The opening is committed with the vector on
 * purpose: it is a TEST vector, and a reviewer must be able to see exactly what
 * the proof is hiding. Real openings stay with the holder.
 */

import { createHash } from "node:crypto";
import { copyFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { groth16 } from "snarkjs";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { createAmountBinding, verifyAmountBinding } from "../../robot/packages/core/src/robot-zk-binding.js";
import {
  BUILD_DIR,
  VECTORS_DIR,
  VK_PATH,
  WASM_PATH,
  ZKEY_PATH,
  ensureDir,
  readJson,
  requireFile,
  sha256File,
  writeJson,
} from "../src/lib.mjs";
import { buildCircuitInput, expectedPublicSignals, samePublicSignals } from "../src/witness.mjs";

const NOW = 1_800_000_000;
const CEILING = "500000000"; // 50 PI
const AMOUNT = "1.5"; // 15,000,000 stroops
const SALT = "0c".repeat(15);
const RECEIPT = createHash("sha256").update("coreguard-zk-binding-vector-receipt").digest("hex");

requireFile(WASM_PATH, "circuit wasm");
requireFile(ZKEY_PATH, "proving key");
requireFile(VK_PATH, "verification key");

const issuer = createIssuer({ seedHex: createHash("sha256").update("coreguard-zk-vector-issuer").digest("hex") });
const issued = createAmountBinding({
  authorization: { kind: "AUTHORIZATION", amount: AMOUNT, receipt: { digest: RECEIPT } },
  issuer,
  nowSeconds: NOW,
  ttlSeconds: 900,
  saltHex: SALT,
});
if (!issued.ok) throw new Error(`binding: ${issued.code} ${issued.error}`);

const input = buildCircuitInput({ binding: issued.binding, opening: issued.opening, ceiling: CEILING });
const { proof, publicSignals } = await groth16.fullProve(input, WASM_PATH, ZKEY_PATH);
const vk = readJson(VK_PATH);
const verified = await groth16.verify(vk, publicSignals, proof);
if (!verified) throw new Error("the generated vector does not verify — refusing to commit it");
const expected = expectedPublicSignals({ binding: issued.binding, ceiling: CEILING });
if (!samePublicSignals(publicSignals, expected)) throw new Error("public signals do not match the binding");

const check = verifyAmountBinding({ binding: issued.binding, issuerPublicKeys: [issuer.publicKeyHex], nowSeconds: NOW + 60 });
if (check.decision !== "PASS") throw new Error(`binding does not verify: ${JSON.stringify(check.reasons)}`);

ensureDir(VECTORS_DIR);
copyFileSync(VK_PATH, join(VECTORS_DIR, "verification_key.json"));
writeJson(join(VECTORS_DIR, "binding.json"), issued.binding);
writeJson(join(VECTORS_DIR, "opening.json"), issued.opening);
writeJson(join(VECTORS_DIR, "proof.json"), proof);
writeJson(join(VECTORS_DIR, "public.json"), publicSignals);
writeJson(join(VECTORS_DIR, "vector.json"), {
  v: "RZKB/1",
  kind: "ZK_PROOF_VECTOR",
  testOnly: "This opening is public because it is a test vector. A real opening stays with the holder.",
  issuerPublicKeyHex: issuer.publicKeyHex,
  receiptDigest: RECEIPT,
  bindingDigest: issued.binding.bindingDigest,
  ceiling: CEILING,
  amount: AMOUNT,
  amountStroops: issued.opening.amountStroops,
  saltHex: issued.opening.saltHex,
  issuedAt: NOW,
  expiresAt: issued.binding.expiresAt,
});

const circuit = readJson(join(BUILD_DIR, "circuit.json"));
const ceremony = readJson(join(BUILD_DIR, "ceremony.json"));
const manifest = {
  v: "RZKB/1",
  circuit: circuit.circuit,
  curve: circuit.curve,
  protocol: "groth16",
  constraints: circuit.constraints,
  publicSignals: circuit.publicSignals,
  r1csSha256: circuit.r1csSha256,
  verificationKeySha256: sha256File(join(VECTORS_DIR, "verification_key.json")),
  proofSha256: sha256File(join(VECTORS_DIR, "proof.json")),
  publicSha256: sha256File(join(VECTORS_DIR, "public.json")),
  bindingSha256: sha256File(join(VECTORS_DIR, "binding.json")),
  setup: {
    status: ceremony.status,
    warning: ceremony.warning,
    power: ceremony.power,
    phase1: ceremony.phase1,
    phase2: "single-party local zkey contribution (not a ceremony)",
    contribution: ceremony.steps?.find((entry) => entry.step === "zkey contribute")?.file?.sha256,
  },
  regeneratedAt: new Date().toISOString(),
  note: "A dev-setup vector. It proves the circuit and the verifier work; it does not make the setup trusted.",
};
writeJson(join(VECTORS_DIR, "manifest.json"), manifest);
console.log(JSON.stringify(manifest, null, 2));

// snarkjs leaves worker handles open after proving/verifying; exit cleanly.
process.exit(0);
