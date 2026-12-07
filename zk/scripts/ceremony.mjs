#!/usr/bin/env node
/**
 * DEV trusted setup for the RZKB/1 circuit.
 *
 * This is a single-party local ceremony, not a ceremony: the entropy exists in
 * this process, so the toxic waste is known and anyone who ran it can forge
 * proofs. It exists so the circuit, the prover and the verifier can be exercised
 * end to end, and its transcript records exactly what was produced. A real
 * deployment needs a multi-party ceremony and an external circuit audit; neither
 * is claimed. See docs/ZK-DISCLOSURE.md.
 *
 *   node zk/scripts/ceremony.mjs [--power=16] [--verify]
 */

import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";

import {
  BUILD_DIR,
  R1CS_PATH,
  VK_PATH,
  ZK_DIR,
  ZKEY_PATH,
  argument,
  blake2bFile,
  capture,
  describeFile,
  ensureDir,
  flag,
  readJson,
  requireFile,
  run,
  tool,
  writeJson,
} from "../src/lib.mjs";

ensureDir(BUILD_DIR);
requireFile(R1CS_PATH, "compiled circuit");

const circuit = readJson(join(BUILD_DIR, "circuit.json"));
const needed = Math.ceil(Math.log2((circuit.constraints ?? 0) + 1));
const power = Number(argument("power", process.env.ZK_POWER ?? 0)) || Math.max(15, needed);
if (power < needed) throw new Error(`power ${power} is too small for ${circuit.constraints} constraints`);

const entropy = () => randomBytes(32).toString("hex");
const pot = (suffix) => join(BUILD_DIR, `pot_${power}${suffix}.ptau`);
const transcript = {
  v: "RZKB/1",
  status: "DEV_SETUP_NOT_AUDITED",
  warning:
    "Phase 2 (the circuit-specific zkey) is a single-party contribution: its toxic waste is known to whoever ran it, so forged proofs are possible. Phase 1 is the supplied ptau file, whose provenance and hash are recorded here but not audited. The circuit has not been audited.",
  circuit: circuit.circuit,
  curve: circuit.curve,
  constraints: circuit.constraints,
  power,
  startedAt: new Date().toISOString(),
  steps: [],
};

const step = (name, command, args, file) => {
  const seconds = run(command, args);
  const entry = { step: name, seconds, file: describeFile(file) };
  transcript.steps.push(entry);
  console.log(`[ceremony] ${name} — ${seconds}s`);
  return entry;
};

const setupZkey = join(BUILD_DIR, "setup_0000.zkey");
const externalPtau = argument("ptau");
let preparedPtau;
if (externalPtau) {
  const file = resolve(ZK_DIR, externalPtau);
  requireFile(file, "prepared ptau");
  const blake2b = blake2bFile(file);
  const pinned = argument("ptau-blake2b");
  if (pinned && blake2b !== pinned.toLowerCase()) {
    throw new Error(`the ptau file does not match the pinned blake2b hash: ${blake2b}`);
  }
  preparedPtau = file;
  transcript.power = power;
  transcript.phase1 = {
    type: "prepared-ptau",
    file: describeFile(file),
    blake2b,
    pinned: Boolean(pinned),
    note: "A phase-1 powers-of-tau file supplied by the operator. Verify its provenance and hash before using it.",
  };
  console.log(`[ceremony] using prepared ptau ${file}`);
} else {
  step("powersoftau new", tool("snarkjs"), ["powersoftau", "new", "bn128", String(power), pot("_0000")], pot("_0000"));
  step(
    "powersoftau contribute",
    tool("snarkjs"),
    ["powersoftau", "contribute", pot("_0000"), pot("_0001"), "--name=coreguard-dev-contribution", `-e=${entropy()}`],
    pot("_0001")
  );
  step("powersoftau prepare phase2", tool("snarkjs"), ["powersoftau", "prepare", "phase2", pot("_0001"), pot("_final")], pot("_final"));
  preparedPtau = pot("_final");
  transcript.phase1 = { type: "local-dev-ceremony", power, note: "Single-party; the toxic waste is known." };
}
step("groth16 setup", tool("snarkjs"), ["groth16", "setup", R1CS_PATH, preparedPtau, setupZkey], setupZkey);
step(
  "zkey contribute",
  tool("snarkjs"),
  ["zkey", "contribute", setupZkey, ZKEY_PATH, "--name=coreguard-dev-zkey", `-e=${entropy()}`],
  ZKEY_PATH
);
step("export verification key", tool("snarkjs"), ["zkey", "export", "verificationkey", ZKEY_PATH, VK_PATH], VK_PATH);

if (flag("verify")) {
  const verification = capture(tool("snarkjs"), ["zkey", "verify", R1CS_PATH, preparedPtau, ZKEY_PATH]);
  transcript.zkeyVerify = verification.trim().split("\n").slice(-1)[0] ?? "verified";
}

transcript.finishedAt = new Date().toISOString();
transcript.artifacts = {
  r1cs: describeFile(R1CS_PATH),
  zkey: describeFile(ZKEY_PATH),
  verificationKey: describeFile(VK_PATH),
};
writeJson(join(BUILD_DIR, "ceremony.json"), transcript);
console.log(`[ceremony] verification key: ${VK_PATH}`);
console.log("[ceremony] DEV PHASE 2 — toxic waste known, not audited; do not use for production");
