#!/usr/bin/env node
/**
 * Prove the RZKB/1 statement for a guard-signed binding.
 *
 *   node zk/scripts/prove.mjs \
 *     --binding=vectors/binding.json \
 *     --opening=vectors/opening.json \
 *     --ceiling=500000000 \
 *     --out=build
 *
 * The witness is preflighted: a wrong opening or an amount over the ceiling is
 * refused before a proof is attempted. The proof is verified immediately, and
 * the amount and salt are never written into the public artifacts.
 */

import { join, resolve } from "node:path";
import { groth16 } from "snarkjs";

import {
  BUILD_DIR,
  VK_PATH,
  ZK_DIR,
  WASM_PATH,
  ZKEY_PATH,
  argument,
  ensureDir,
  readJson,
  requireFile,
  writeJson,
} from "../src/lib.mjs";
import { buildCircuitInput, expectedPublicSignals, samePublicSignals } from "../src/witness.mjs";

const bindingPath = resolve(ZK_DIR, argument("binding", "vectors/binding.json"));
const openingPath = resolve(ZK_DIR, argument("opening", "vectors/opening.json"));
const ceiling = argument("ceiling");
const outDir = resolve(ZK_DIR, argument("out", BUILD_DIR));
if (!ceiling) throw new Error("--ceiling is required (decimal stroops)");

requireFile(WASM_PATH, "circuit wasm");
requireFile(ZKEY_PATH, "proving key");

const binding = readJson(bindingPath);
const opening = readJson(openingPath);
const input = buildCircuitInput({ binding, opening, ceiling });

ensureDir(outDir);
const inputPath = join(outDir, "input.json");
const proofPath = join(outDir, "proof.json");
const publicPath = join(outDir, "public.json");
writeJson(inputPath, input);

console.log(`[prove] witness ready (amount hidden): ${binding.bindingDigest.slice(0, 16)}…`);
const { proof, publicSignals } = await groth16.fullProve(input, WASM_PATH, ZKEY_PATH);
writeJson(proofPath, proof);
writeJson(publicPath, publicSignals);

const expected = expectedPublicSignals({ binding, ceiling });
if (!samePublicSignals(publicSignals, expected)) {
  throw new Error("the prover produced public signals that do not match the signed binding");
}

const vk = readJson(VK_PATH);
const verified = await groth16.verify(vk, publicSignals, proof);
console.log(`[prove] self-verify: ${verified ? "PASS" : "BLOCK"}`);
if (!verified) process.exit(1);
console.log(`[prove] proof:  ${proofPath}`);
console.log(`[prove] public: ${publicPath}`);

// snarkjs leaves worker handles open after proving/verifying; exit cleanly.
process.exit(0);
