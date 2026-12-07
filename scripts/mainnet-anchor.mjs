#!/usr/bin/env node
/**
 * Prepare a Pi-mainnet anchor bundle from a CoreGuard daily anchor.
 *
 * The daily anchor (GET /api/anchor) already folds the day's receipts into
 * one signed Merkle root and can be pushed to an independent witness
 * today (POST /api/anchor/publish). What "prepared for Pi mainnet opening"
 * means operationally:
 *
 *   1. Produce this bundle (root + date + count, machine-readable).
 *   2. When Pi mainnet opens for this app and the owner wallet is
 *      configured, post the root to Pi mainnet (see
 *      docs/MAINNET-ANCHOR.md for the wallet step and its checks).
 *   3. Record the mainnet txid back into the bundle addendum.
 *
 * This script does step 1 only. It never claims the root was posted:
 * `mainnet.status` stays "PREPARED_NOT_POSTED" until a human completes
 * step 2 and records the txid deliberately.
 *
 * Usage:
 *   node scripts/mainnet-anchor.mjs --input anchor.json [--out bundle.json]
 *   node scripts/mainnet-anchor.mjs --fetch http://127.0.0.1:3000 [--out bundle.json]
 */

import { readFileSync, writeFileSync } from "node:fs";

function parseArgs(argv) {
  const args = { input: null, fetch: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--input") args.input = argv[++i];
    else if (flag === "--fetch") args.fetch = argv[++i];
    else if (flag === "--out") args.out = argv[++i];
    else if (flag === "--help" || flag === "-h") args.help = true;
    else throw new Error(`unknown argument: ${flag}`);
  }
  return args;
}

function extractAnchor(payload) {
  const anchor = payload && typeof payload === "object" && "anchor" in payload ? payload.anchor : payload;
  if (!anchor || typeof anchor !== "object") throw new Error("no anchor object found (expected { anchor } or a bare anchor)");
  return anchor;
}

function validateAnchor(anchor) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(anchor.date ?? ""))) throw new Error("anchor.date must be YYYY-MM-DD");
  if (!/^[0-9a-f]{64}$/.test(String(anchor.root ?? ""))) throw new Error("anchor.root must be 64 lowercase hex chars");
  if (!Number.isSafeInteger(anchor.count) || anchor.count < 0) throw new Error("anchor.count must be a non-negative integer");
  return anchor;
}

async function loadAnchor(args) {
  if (args.input) return extractAnchor(JSON.parse(readFileSync(args.input, "utf8")));
  const base = String(args.fetch || "http://127.0.0.1:3000").replace(/\/$/, "");
  const res = await fetch(`${base}/api/anchor`);
  if (!res.ok) throw new Error(`anchor fetch failed: HTTP ${res.status}`);
  return extractAnchor(await res.json());
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || (!args.input && !args.fetch)) {
    console.log("usage: node scripts/mainnet-anchor.mjs (--input anchor.json | --fetch BASE_URL) [--out bundle.json]");
    if (!args.help) process.exit(2);
    return;
  }
  const anchor = validateAnchor(await loadAnchor(args));
  const bundle = {
    kind: "COREGUARD_MAINNET_ANCHOR_BUNDLE",
    version: 1,
    anchor: {
      date: anchor.date,
      root: anchor.root,
      count: anchor.count,
      ...(Array.isArray(anchor.leaves) ? { leafCount: anchor.leaves.length } : {}),
    },
    mainnet: {
      status: "PREPARED_NOT_POSTED",
      network: "pi-mainnet",
      rootToPost: anchor.root,
      nextSteps: [
        "Confirm Pi mainnet is open for this app and the owner wallet is configured (docs/MAINNET-ANCHOR.md).",
        "Post rootToPost to Pi mainnet from the owner wallet, verifying current memo/amount limits first.",
        "Record the resulting txid in this bundle (mainnet.txid) and keep the bundle with the day's evidence.",
      ],
      txid: null,
    },
  };
  const text = `${JSON.stringify(bundle, null, 2)}\n`;
  if (args.out) {
    writeFileSync(args.out, text);
    console.log(`bundle written: ${args.out} (root ${anchor.root.slice(0, 12)}…, ${anchor.count} receipts, status PREPARED_NOT_POSTED)`);
  } else {
    process.stdout.write(text);
  }
}

main().catch((err) => {
  console.error(`mainnet-anchor: ${err.message}`);
  process.exit(1);
});
