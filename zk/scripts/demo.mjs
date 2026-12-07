#!/usr/bin/env node
/**
 * End-to-end walkthrough with a fresh issuer (requires the dev ceremony):
 *
 *   guard binds the receipt amount -> holder proves range in zero knowledge ->
 *   verifier checks the guard signature and the proof -> a raised ceiling and a
 *   swapped receipt digest are refused.
 */

import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { groth16 } from "snarkjs";

import { createAmountBinding, verifyAmountBinding } from "../../robot/packages/core/src/robot-zk-binding.js";
import { VK_PATH, WASM_PATH, ZKEY_PATH, readJson, requireFile } from "../src/lib.mjs";
import { buildCircuitInput, expectedPublicSignals, samePublicSignals } from "../src/witness.mjs";

requireFile(WASM_PATH, "circuit wasm");
requireFile(ZKEY_PATH, "proving key");
requireFile(VK_PATH, "verification key");

const NOW = 1_800_000_000;
const CEILING = "500000000";
const RECEIPT = createHash("sha256").update("coreguard-zk-demo-receipt").digest("hex");

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const issuer = {
  publicKeyHex: Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex"),
  sign: (bytes) => cryptoSign(null, Buffer.from(bytes), privateKey).toString("hex"),
};

const issued = createAmountBinding({
  authorization: { kind: "AUTHORIZATION", amount: "1.5", receipt: { digest: RECEIPT } },
  issuer,
  nowSeconds: NOW,
});
if (!issued.ok) throw new Error(`${issued.code}: ${issued.error}`);
console.log(`1. guard bound ${issued.opening.amountStroops} stroops to receipt ${RECEIPT.slice(0, 12)}…`);
console.log(`   binding digest ${issued.binding.bindingDigest.slice(0, 24)}…`);

const bindingCheck = verifyAmountBinding({ binding: issued.binding, issuerPublicKeys: [issuer.publicKeyHex], nowSeconds: NOW + 30 });
console.log(`2. guard signature: ${bindingCheck.decision}`);
if (bindingCheck.decision !== "PASS") process.exit(1);

const input = buildCircuitInput({ binding: issued.binding, opening: issued.opening, ceiling: CEILING });
const { proof, publicSignals } = await groth16.fullProve(input, WASM_PATH, ZKEY_PATH);
const vk = readJson(VK_PATH);
console.log(`3. proof generated; public signals: ${publicSignals.length}; proof bytes: ${JSON.stringify(proof).length}`);

const ok = await groth16.verify(vk, publicSignals, proof);
console.log(`4. proof: ${ok ? "PASS" : "BLOCK"} (amount ${issued.opening.amountStroops} is in [0, ${CEILING}] and hidden)`);
if (!ok) process.exit(1);
if (JSON.stringify(proof).includes(issued.opening.amountStroops) || JSON.stringify(proof).includes(issued.opening.saltHex)) {
  throw new Error("the proof leaked the opening");
}

const raised = [...publicSignals];
raised[64] = "600000000";
console.log(`5. verifier-supplied ceiling 600000000: ${(await groth16.verify(vk, raised, proof)) ? "PASS" : "BLOCK"}`);
if (await groth16.verify(vk, raised, proof)) process.exit(1);

const swapped = [...publicSignals];
swapped[0] = String((Number(swapped[0]) + 1) % 256);
console.log(`6. swapped receipt digest: ${(await groth16.verify(vk, swapped, proof)) ? "PASS" : "BLOCK"}`);
if (await groth16.verify(vk, swapped, proof)) process.exit(1);

const expected = expectedPublicSignals({ binding: issued.binding, ceiling: CEILING });
if (!samePublicSignals(publicSignals, expected)) throw new Error("public signals do not match the binding");
console.log("7. public signals equal the guard-signed binding; amount and salt never left the holder");

// snarkjs leaves worker handles open after proving/verifying; exit cleanly.
process.exit(0);
