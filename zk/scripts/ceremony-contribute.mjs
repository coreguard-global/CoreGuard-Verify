#!/usr/bin/env node
/**
 * Multi-party ceremony contribution step (Phase 1 ptau or Phase 2 zkey).
 *
 * A real Groth16 ceremony is many independent contributors updating the
 * same files in sequence; security comes from at least one honest
 * contribution whose entropy nobody else knows. This tool is that one
 * step, run by each participant on their own machine:
 *
 *   # Phase 1 (powers of tau)
 *   node zk/scripts/ceremony-contribute.mjs --phase=1 \
 *     --in=build/pot_16_0003.ptau --out=build/pot_16_0004.ptau \
 *     --name=alice --verify
 *
 *   # Phase 2 (circuit zkey)
 *   node zk/scripts/ceremony-contribute.mjs --phase=2 \
 *     --in=build/setup_0003.zkey --out=build/receipt_amount_binding.zkey \
 *     --ptau=build/pot16_final.ptau --name=alice --verify
 *
 * Entropy: supply ZK_CONTRIBUTION_ENTROPY (64 hex chars) from a source only
 * you control (hardware RNG / dice) — it is never printed. Without it the
 * tool generates 32 random bytes and warns; that is fine for rehearsals,
 * not for a production ceremony. The contribution is appended to a
 * hash-chained transcript (build/ceremony-contributions.json) recording
 * input/output file hashes, so anyone can audit the chain afterwards.
 *
 * This tooling does NOT make the current dev setup production-safe: the
 * shipped zkey still comes from the single-party dev ceremony in
 * ceremony.mjs until an external multi-party run replaces it and the
 * circuit is audited. See docs/ARCHITECTURE-DECISIONS.md (ADR-002) and
 * docs/ZK-DISCLOSURE.md.
 */

import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  BUILD_DIR,
  R1CS_PATH,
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

const phase = argument("phase", "1");
const inFile = argument("in");
const outFile = argument("out");
const name = argument("name");
if (!["1", "2"].includes(phase)) throw new Error("--phase must be 1 (ptau) or 2 (zkey)");
if (!inFile) throw new Error("--in=<previous ptau/zkey> is required");
if (!outFile) throw new Error("--out=<next ptau/zkey> is required");
if (!name) throw new Error("--name=<contributor label> is required");
const inPath = resolve(inFile);
const outPath = resolve(outFile);
requireFile(inPath, "contribution input");
if (existsSync(outPath)) throw new Error(`output already exists (refusing to overwrite): ${outPath}`);

let entropy = String(process.env.ZK_CONTRIBUTION_ENTROPY || "").trim().toLowerCase();
if (!entropy) {
  entropy = randomBytes(32).toString("hex");
  console.log("[contribute] no ZK_CONTRIBUTION_ENTROPY set — generated locally (rehearsal-grade entropy)");
} else if (!/^[0-9a-f]{64}$/.test(entropy)) {
  throw new Error("ZK_CONTRIBUTION_ENTROPY must be 64 lowercase hex chars (32 bytes)");
}

ensureDir(BUILD_DIR);
const inBefore = describeFile(inPath);
let verifyNote = null;
if (phase === "1") {
  run(tool("snarkjs"), ["powersoftau", "contribute", inPath, outPath, `--name=${name}`, `-e=${entropy}`]);
  if (flag("verify")) {
    verifyNote = capture(tool("snarkjs"), ["powersoftau", "verify", outPath]).trim().split("\n").slice(-1)[0] ?? null;
  }
} else {
  run(tool("snarkjs"), ["zkey", "contribute", inPath, outPath, `--name=${name}`, `-e=${entropy}`]);
  if (flag("verify")) {
    const ptau = argument("ptau");
    if (!ptau) throw new Error("--ptau=<final ptau> is required to verify a phase 2 contribution");
    const ptauPath = resolve(ptau);
    requireFile(ptauPath, "ptau for zkey verify");
    requireFile(R1CS_PATH, "compiled circuit");
    verifyNote = capture(tool("snarkjs"), ["zkey", "verify", R1CS_PATH, ptauPath, outPath]).trim().split("\n").slice(-1)[0] ?? null;
  }
}
const outAfter = describeFile(outPath);

const transcriptPath = join(BUILD_DIR, "ceremony-contributions.json");
let chain = [];
try {
  const existing = readJson(transcriptPath);
  if (Array.isArray(existing)) chain = existing;
} catch {
  chain = [];
}
const entry = {
  seq: chain.length + 1,
  phase: Number(phase),
  contributor: name,
  at: new Date().toISOString(),
  inFile: inBefore,
  outFile: outAfter,
  inBlake2b: blake2bFile(inPath),
  outBlake2b: blake2bFile(outPath),
  prevEntryHash: chain.length ? chain[chain.length - 1].entryHash : null,
  verified: verifyNote,
  entropySource: process.env.ZK_CONTRIBUTION_ENTROPY ? "operator-supplied" : "locally generated (rehearsal)",
};
entry.entryHash = createHash("sha256")
  .update(JSON.stringify({ ...entry, entryHash: undefined }))
  .digest("hex");
chain.push(entry);
writeJson(transcriptPath, chain);
console.log(`[contribute] phase ${phase} contribution by ${name} recorded (seq ${entry.seq}, hash ${entry.entryHash.slice(0, 16)}…)`);
console.log(`[contribute] transcript: ${transcriptPath}`);
