#!/usr/bin/env node
/**
 * Claims guard.
 *
 * The repository must not claim live mainnet, an audit, production readiness,
 * customers or revenue. STATUS.md must keep its explicit NOT_EXERCISED / DEMO
 * markers. This runs in CI and before release.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const FORBIDDEN = [
  { re: /\bmainnet\s+(is\s+)?live\b/i, label: "claims live mainnet" },
  { re: /\bproduction[- ]ready\b/i, label: "claims production readiness" },
  { re: /\bfully\s+audited\b/i, label: "claims a completed audit" },
  { re: /\bsecurity\s+audit(ed)?\s+(passed|complete)\b/i, label: "claims a passed audit" },
  { re: /\bguaranteed\s+(safe|secure|payment)\b/i, label: "guarantees safety" },
  { re: /\b100%\s+(safe|secure)\b/i, label: "claims 100% safety" },
  { re: /\bsk_live_[A-Za-z0-9]+/, label: "looks like a live secret key" },
  { re: /AUTHORIZATION:\s*Key\s+[A-Za-z0-9]{16,}/i, label: "hardcoded Pi API key" },
];

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if ([".git", "node_modules", ".data", "coverage"].includes(entry)) continue;
      walk(full, out);
    } else if (/\.(md|html|js|mjs|json|txt)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

const files = [
  resolve(ROOT, "README.md"),
  resolve(ROOT, "SECURITY.md"),
  resolve(ROOT, "NOTICE"),
  ...walk(resolve(ROOT, "docs")),
  ...walk(resolve(ROOT, "apps")),
];

let failures = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  for (const rule of FORBIDDEN) {
    const match = text.match(rule.re);
    if (match) {
      console.error(`FAIL ${relative(ROOT, file)}: ${rule.label} — ${JSON.stringify(match[0])}`);
      failures++;
    }
  }
}

const status = readFileSync(resolve(ROOT, "docs/STATUS.md"), "utf8");
for (const marker of ["NOT_EXERCISED", "DEMO", "NOT_INCLUDED"]) {
  if (!status.includes(marker)) {
    console.error(`FAIL docs/STATUS.md: missing required honesty marker ${marker}`);
    failures++;
  }
}

if (failures > 0) {
  console.error(`\nclaims check failed: ${failures} issue(s)`);
  process.exit(1);
}
console.log(`claims check passed: ${files.length} files scanned`);
