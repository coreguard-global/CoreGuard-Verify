#!/usr/bin/env node
// PIAR/1 v1 conformance: JavaScript and Python must agree, byte for byte.
//
//   node piar1/conformance/run-conformance.mjs
//
// Runs the committed vectors through both verifiers, then compares each result as
// canonical JSON (sorted keys, no whitespace) — the same canonical form the
// receipts themselves are signed over. Any difference in a decision, a code, a
// reason message, a check detail, a receipt id, a policy evaluation or a note is
// a failure: two implementations that "mostly agree" are two specifications.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { verifyReceipt } from '../packages/core/src/receipt.js';

const VECTORS = new URL('./v1/vectors.json', import.meta.url);
const PY = fileURLToPath(new URL('./verify_piar1.py', import.meta.url));

const bundle = JSON.parse(readFileSync(VECTORS, 'utf8'));

/** Deterministic stringification: sorted keys, no whitespace. */
function stable(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
}

function firstDifference(a, b, path = '$') {
  if (stable(a) === stable(b)) return null;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return `${path}: js=${stable(a)} py=${stable(b)}`;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: one side is an array, the other is not`;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${path}: length ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i += 1) {
      const found = firstDifference(a[i], b[i], `${path}[${i}]`);
      if (found) return found;
    }
    return `${path}: arrays differ`;
  }
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const key of keys) {
    if (!(key in a)) return `${path}.${key}: missing in js`;
    if (!(key in b)) return `${path}.${key}: missing in py`;
    const found = firstDifference(a[key], b[key], `${path}.${key}`);
    if (found) return found;
  }
  return `${path}: objects differ`;
}

const jsResults = bundle.vectors.map((vector) => ({
  name: vector.name,
  output: verifyReceipt({
    receipt: vector.receipt,
    context: vector.context,
    issuerPublicKeys: vector.issuerPublicKeys,
    nowSeconds: vector.nowSeconds,
    expectedPolicy: vector.expectedPolicy,
    maxTtlSeconds: vector.maxTtlSeconds,
    clockSkewSeconds: vector.clockSkewSeconds ?? 30,
  }),
}));

const python = spawnSync('python3', [PY, fileURLToPath(VECTORS)], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
if (python.error) {
  console.error(`could not run python3: ${python.error.message}`);
  process.exit(1);
}
if (python.status !== 0) {
  console.error(`python verifier exited ${python.status}`);
  console.error(python.stderr);
  process.exit(1);
}

let pyResults;
try {
  pyResults = JSON.parse(python.stdout);
} catch (err) {
  console.error(`python verifier did not print JSON: ${err.message}`);
  console.error(python.stdout.slice(0, 500));
  process.exit(1);
}

let failures = 0;
console.log(`PIAR/1 v1 conformance — ${bundle.vectors.length} vectors`);
for (let i = 0; i < jsResults.length; i += 1) {
  const name = jsResults[i].name;
  const expected = bundle.vectors[i].expect;
  const js = jsResults[i].output;
  const py = pyResults[i];
  const ownFailure =
    js.decision !== expected.decision || js.code !== expected.code
      ? `js ${js.decision}/${js.code} != expected ${expected.decision}/${expected.code}`
      : null;
  if (!py || py.name !== name) {
    console.log(`  FAIL ${name} — python produced no result for this vector`);
    failures += 1;
    continue;
  }
  const diff = firstDifference(js, py.output);
  if (ownFailure || diff) {
    failures += 1;
    console.log(`  FAIL ${name}${ownFailure ? ` — ${ownFailure}` : ''}${diff ? `\n         ${diff}` : ''}`);
  } else {
    console.log(`  ok   ${name} — ${js.decision}${js.code ? `/${js.code}` : ''} (js == py)`);
  }
}

if (failures) {
  console.log(`\n${failures} of ${jsResults.length} vectors disagree. Two implementations, one specification.`);
  process.exit(1);
}
console.log(`\nall ${jsResults.length} vectors: JavaScript and Python agree byte-for-byte (canonical JSON)`);
