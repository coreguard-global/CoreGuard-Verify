#!/usr/bin/env node
/**
 * Verify an RZKB/1 proof.
 *
 *   node zk/scripts/verify.mjs --proof=... --public=... --vk=... \
 *     [--binding=...] [--ceiling=...]
 *
 * With a binding, the public signals must name that binding's receipt digest and
 * binding digest, and the ceiling must be the one the verifier enforces — a
 * prover choosing its own ceiling cannot pass. Exit code 0 means PASS, 1 BLOCK.
 */

import { resolve } from "node:path";
import { groth16 } from "snarkjs";

import { VK_PATH, ZK_DIR, argument, readJson, requireFile } from "../src/lib.mjs";
import { expectedPublicSignals, samePublicSignals } from "../src/witness.mjs";

const proofPath = resolve(ZK_DIR, argument("proof", "build/proof.json"));
const publicPath = resolve(ZK_DIR, argument("public", "build/public.json"));
const vkPath = resolve(ZK_DIR, argument("vk", VK_PATH));
const bindingPath = argument("binding") ? resolve(ZK_DIR, argument("binding")) : null;
const ceiling = argument("ceiling");

requireFile(proofPath, "proof");
requireFile(publicPath, "public signals");
requireFile(vkPath, "verification key");

const proof = readJson(proofPath);
const publicSignals = readJson(publicPath);
const vk = readJson(vkPath);

const verified = await groth16.verify(vk, publicSignals, proof);
const problems = [];
if (!verified) problems.push("the proof does not verify against the key");

if (bindingPath || ceiling) {
  if (!bindingPath || !ceiling) throw new Error("--binding and --ceiling must be supplied together");
  const binding = readJson(bindingPath);
  const expected = expectedPublicSignals({ binding, ceiling });
  if (!samePublicSignals(publicSignals, expected)) {
    problems.push("the public signals do not match the signed binding and ceiling");
  }
}

if (problems.length) {
  console.error(`BLOCK — ${problems.join("; ")}`);
  process.exit(1);
}
console.log("PASS — proof verifies; amount and salt were not revealed");

// snarkjs leaves worker handles open after proving/verifying; exit cleanly.
process.exit(0);
