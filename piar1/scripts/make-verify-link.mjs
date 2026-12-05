#!/usr/bin/env node
/**
 * Build a #v1. verification link from a receipt and a context file.
 *
 * Usage:
 *   node scripts/make-verify-link.mjs --receipt <file> --context <file> \
 *     [--issuer <hex>] [--base https://verify.example/] [--out <file>]
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildBundle, encodeBundle } from "../packages/verify/src/bundle.js";

function parse(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const key = argv[i].slice(2);
    const value = argv[i + 1];
    if (value !== undefined && !value.startsWith("--")) {
      opts[key] = value;
      i++;
    }
  }
  return opts;
}

const opts = parse(process.argv.slice(2));
if (!opts.receipt || !opts.context) {
  console.error("usage: make-verify-link.mjs --receipt <file> --context <file> [--issuer <hex>] [--base <url>] [--out <file>]");
  process.exit(2);
}

const receipt = JSON.parse(readFileSync(resolve(opts.receipt), "utf8"));
const context = JSON.parse(readFileSync(resolve(opts.context), "utf8"));
const bundle = buildBundle({ receipt, context, issuerPublicKey: opts.issuer });
const encoded = encodeBundle(bundle);
const base = opts.base ? opts.base.replace(/#.*$/, "") : "";
const link = base ? `${base}#${encoded}` : `#${encoded}`;

if (opts.out) {
  writeFileSync(resolve(opts.out), link + "\n");
  console.log(`written: ${resolve(opts.out)}`);
} else {
  console.log(link);
}
