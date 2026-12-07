import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { BUILD_DIR, WASM_PATH, ZK_DIR, readJson, tool } from "../src/lib.mjs";
import { buildCircuitInput } from "../src/witness.mjs";

const binding = readJson(join(ZK_DIR, "vectors", "binding.json"));
const opening = readJson(join(ZK_DIR, "vectors", "opening.json"));
const vector = readJson(join(ZK_DIR, "vectors", "vector.json"));

test("the circuit compiles and still matches the committed shape", () => {
  const result = spawnSync(process.execPath, [join(ZK_DIR, "scripts", "compile.mjs"), "--check"], {
    cwd: ZK_DIR,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /matches vectors\/manifest\.json/);
  const circuit = readJson(join(BUILD_DIR, "circuit.json"));
  assert.equal(circuit.publicSignals, 65);
  assert.equal(circuit.constraints > 25_000 && circuit.constraints < 40_000, true);
});

function witness(input, label) {
  const inputPath = join(BUILD_DIR, `input-${label}.json`);
  const witnessPath = join(BUILD_DIR, `witness-${label}.wtns`);
  writeFileSync(inputPath, JSON.stringify(input));
  return spawnSync(tool("snarkjs"), ["wtns", "calculate", WASM_PATH, inputPath, witnessPath], { encoding: "utf8" });
}

test("the honest witness is accepted", () => {
  const input = buildCircuitInput({ binding, opening, ceiling: vector.ceiling });
  const result = witness(input, "honest");
  assert.equal(result.status, 0, result.stderr);
});

test("the circuit itself refuses an amount over the ceiling, not only the preflight", () => {
  const input = buildCircuitInput({ binding, opening, ceiling: vector.ceiling });
  const over = { ...input, ceiling: String(BigInt(opening.amountStroops) - 1n) };
  assert.notEqual(witness(over, "over-ceiling").status, 0);
});

test("the circuit itself refuses a different amount, because the hash stops matching", () => {
  const input = buildCircuitInput({ binding, opening, ceiling: vector.ceiling });
  const other = { ...input, amount: String(BigInt(opening.amountStroops) + 1n) };
  assert.notEqual(witness(other, "other-amount").status, 0);
});

test("the circuit itself refuses a different receipt digest", () => {
  const input = buildCircuitInput({ binding, opening, ceiling: vector.ceiling });
  const other = { ...input, receiptDigest: input.receiptDigest.map((value, index) => (index === 0 ? (value + 1) % 256 : value)) };
  assert.notEqual(witness(other, "other-receipt").status, 0);
});
