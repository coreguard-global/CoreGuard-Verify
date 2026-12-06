#!/usr/bin/env node
// Freeze PIAR/1 v1.
//
//   node piar1/conformance/freeze-v1.mjs           # show the current fingerprint
//   node piar1/conformance/freeze-v1.mjs --check   # fail if v1 drifted
//   node piar1/conformance/freeze-v1.mjs --write   # re-freeze (only for a new version)
//
// The fingerprint hashes the frozen spec plus the exact bytes of every source
// file that defines v1 semantics. Editing any of them without re-freezing fails
// --check, which is the whole point: a receipt issued under v1 means one thing,
// forever. A new behaviour needs a new version, not a quiet edit.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const VECTORS = new URL('./v1/vectors.json', import.meta.url);
const SPEC = new URL('./v1/FREEZE.md', import.meta.url);
const FROZEN = new URL('./v1/frozen.json', import.meta.url);

// Every file whose bytes define what a v1 receipt means. Order is fixed so the
// fingerprint is stable.
const SOURCES = [
  'packages/core/src/receipt.js',
  'packages/core/src/canonical.js',
  'packages/core/src/intent.js',
  'packages/core/src/policy.js',
  'packages/core/src/binding.js',
  'packages/core/src/networks.js',
  'packages/core/src/sha256.js',
  'packages/core/src/ed25519.js',
];

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const read = (path) => readFileSync(new URL(path, new URL('../', import.meta.url)), 'utf8');

export function fingerprint() {
  const sources = {};
  for (const rel of SOURCES) sources[rel] = sha256(read(rel));
  const spec = sha256(readFileSync(SPEC));
  // Behaviour, not just bytes: the committed vectors are part of the freeze, so a
  // re-freeze is only accepted when the implementation still produces them.
  const vectors = sha256(readFileSync(VECTORS));
  const combined = sha256(
    JSON.stringify({ version: 'PIAR/1', spec, vectors, sources: Object.fromEntries(Object.entries(sources).sort()) })
  );
  return { version: 'PIAR/1', spec, vectors, sources, combined };
}

const current = fingerprint();

if (process.argv.includes('--write')) {
  // Re-freezing is only honest if the observable behaviour is unchanged: regenerate
  // the vectors and require the committed file byte-for-byte. A comment or an
  // additive injection point passes; a changed decision does not.
  const before = readFileSync(VECTORS, 'utf8');
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('./gen-vectors.mjs', import.meta.url))], {
    encoding: 'utf8',
  });
  if (run.status !== 0) {
    console.error('cannot re-freeze: the vector generator failed');
    console.error(run.stderr || run.stdout);
    process.exit(1);
  }
  const after = readFileSync(VECTORS, 'utf8');
  if (after !== before) {
    console.error('cannot re-freeze: the implementation now produces different vectors.');
    console.error('That is a semantic change to v1 — revert it, or declare a new version.');
    process.exit(1);
  }
  const next = fingerprint();
  writeFileSync(FROZEN, JSON.stringify(next, null, 2) + '\n');
  console.log(`frozen PIAR/1 -> ${next.combined}`);
  process.exit(0);
}

if (process.argv.includes('--check')) {
  if (!existsSync(FROZEN)) {
    console.error('PIAR/1 is not frozen: run `node piar1/conformance/freeze-v1.mjs --write`');
    process.exit(1);
  }
  const frozen = JSON.parse(readFileSync(FROZEN, 'utf8'));
  const drift = [];
  if (frozen.spec !== current.spec) drift.push('v1/FREEZE.md');
  if (frozen.vectors !== current.vectors) drift.push('v1/vectors.json');
  for (const [rel, hash] of Object.entries(current.sources)) {
    if (frozen.sources?.[rel] !== hash) drift.push(rel);
  }
  if (drift.length) {
    console.error('PIAR/1 v1 drifted — these files changed after the freeze:');
    for (const rel of drift) console.error(`  - ${rel}`);
    console.error('A v1 receipt must keep meaning one thing: revert the edit, or add a new version.');
    process.exit(1);
  }
  console.log(`PIAR/1 v1 frozen and unchanged — ${current.combined}`);
  process.exit(0);
}

console.log(JSON.stringify(current, null, 2));
