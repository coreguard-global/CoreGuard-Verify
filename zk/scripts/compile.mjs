#!/usr/bin/env node
/**
 * Compile the circuit and report its exact shape.
 *
 * `--check` compares the compiled shape and the R1CS digest against
 * vectors/manifest.json, so a circuit edit without a matching vector fails.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";

import {
  BUILD_DIR,
  CIRCUIT_SOURCE,
  R1CS_PATH,
  ZK_DIR,
  capture,
  describeFile,
  ensureDir,
  flag,
  parseR1csInfo,
  readJson,
  run,
  sha256File,
  tool,
  writeJson,
} from "../src/lib.mjs";

ensureDir(BUILD_DIR);
if (!existsSync(CIRCUIT_SOURCE)) throw new Error(`circuit source is missing: ${CIRCUIT_SOURCE}`);

const seconds = run(tool("circom2"), [
  CIRCUIT_SOURCE,
  "--r1cs",
  "--wasm",
  "--sym",
  "--O2",
  "-o",
  BUILD_DIR,
  "-l",
  join(ZK_DIR, "node_modules"),
]);

const info = parseR1csInfo(capture(tool("snarkjs"), ["r1cs", "info", R1CS_PATH]));
const shape = {
  circuit: "receipt_amount_binding",
  version: "RZKB/1",
  curve: info.curve,
  constraints: info.constraints,
  wires: info.wires,
  publicSignals: (info.publicInputs ?? 0) + (info.outputs ?? 0),
  privateInputs: info.privateInputs,
  r1csSha256: sha256File(R1CS_PATH),
  compiledInSeconds: seconds,
  artifacts: [describeFile(R1CS_PATH), describeFile(join(BUILD_DIR, "receipt_amount_binding_js", "receipt_amount_binding.wasm"))],
};
writeJson(join(BUILD_DIR, "circuit.json"), shape);
console.log(JSON.stringify(shape, null, 2));

if (flag("check")) {
  const manifest = readJson(join(ZK_DIR, "vectors", "manifest.json"));
  const mismatches = [];
  if (manifest.constraints !== shape.constraints) mismatches.push(`constraints ${manifest.constraints} != ${shape.constraints}`);
  if (manifest.publicSignals !== shape.publicSignals) mismatches.push(`publicSignals ${manifest.publicSignals} != ${shape.publicSignals}`);
  if (manifest.r1csSha256 !== shape.r1csSha256) mismatches.push(`r1csSha256 ${manifest.r1csSha256} != ${shape.r1csSha256}`);
  if (mismatches.length) {
    console.error(`the circuit drifted from the committed vector:\n  ${mismatches.join("\n  ")}`);
    process.exit(1);
  }
  console.log("circuit shape matches vectors/manifest.json");
}
