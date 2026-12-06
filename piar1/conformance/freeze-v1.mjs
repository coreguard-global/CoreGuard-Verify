#!/usr/bin/env node
// Freeze PIAR/1 v1.
//
//   node piar1/conformance/freeze-v1.mjs           # show the current fingerprint
//   node piar1/conformance/freeze-v1.mjs --check   # fail if v1 drifted
//   node piar1/conformance/freeze-v1.mjs --write   # confirm the freeze (no drift only)
//   node piar1/conformance/freeze-v1.mjs --write --new-version=PIAR/2
//                                                  # re-freeze after declaring a new version
//
// The fingerprint hashes the frozen spec, the committed vectors and the exact
// bytes of every source file that defines v1 semantics. Editing any of them
// without re-freezing fails --check, which is the whole point: a receipt issued
// under v1 means one thing, forever. A new behaviour needs a new version, not a
// quiet edit.
//
// --write is deliberately not an escape hatch. When the fingerprint has moved,
// --write refuses unless the protocol version itself has moved: the version is
// read from the code (`PIAR_VERSION`), `--new-version` must name exactly that
// version, and it must be greater than the frozen one. So re-freezing a drifted
// tree requires editing the version the receipts carry — a visible, reviewable
// change — and the vectors must already be regenerated and committed, because
// they are part of what a v1 receipt means.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const VECTORS = new URL('./v1/vectors.json', import.meta.url);
const SPEC = new URL('./v1/FREEZE.md', import.meta.url);
const FROZEN = new URL('./v1/frozen.json', import.meta.url);
const INTENT = new URL('../packages/core/src/intent.js', import.meta.url);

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
const arg = (name) => {
  const hit = process.argv.find((value) => value.startsWith(`${name}=`));
  return hit ? hit.slice(name.length + 1) : null;
};

/**
 * The protocol version is read from the code, never passed in out of nowhere: a
 * new version only exists once the sources that issue receipts announce it.
 */
export function protocolVersion() {
  const match = readFileSync(INTENT, 'utf8').match(/export const PIAR_VERSION = "(PIAR\/\d+)"/);
  if (!match) throw new Error('cannot read PIAR_VERSION from packages/core/src/intent.js');
  return match[1];
}

const major = (version) => Number(String(version).split('/')[1]);

export function fingerprint() {
  const version = protocolVersion();
  const sources = {};
  for (const rel of SOURCES) sources[rel] = sha256(read(rel));
  const spec = sha256(readFileSync(SPEC));
  // Behaviour, not just bytes: the committed vectors are part of the freeze, so a
  // re-freeze is only accepted when the implementation still produces them.
  const vectors = sha256(readFileSync(VECTORS));
  const combined = sha256(
    JSON.stringify({ version, spec, vectors, sources: Object.fromEntries(Object.entries(sources).sort()) })
  );
  return { version, spec, vectors, sources, combined };
}

/** Every difference between a recorded freeze and the tree on disk, named. */
function drift(frozen, current) {
  const changed = [];
  if (frozen.version !== current.version) changed.push({ file: 'protocol version', from: frozen.version, to: current.version });
  if (frozen.spec !== current.spec) changed.push({ file: 'v1/FREEZE.md' });
  if (frozen.vectors !== current.vectors) changed.push({ file: 'v1/vectors.json' });
  for (const [rel, hash] of Object.entries(current.sources)) {
    if (frozen.sources?.[rel] !== hash) changed.push({ file: rel });
  }
  return changed;
}

const current = fingerprint();

if (process.argv.includes('--write')) {
  const frozen = existsSync(FROZEN) ? JSON.parse(readFileSync(FROZEN, 'utf8')) : null;
  const changed = frozen ? drift(frozen, current) : [];
  const declared = arg('--new-version');

  if (changed.length) {
    if (!declared) {
      console.error('cannot re-freeze: the tree no longer matches the freeze.');
      for (const entry of changed) console.error(`  - ${entry.file}`);
      console.error(
        `A v${major(frozen.version)} receipt must keep meaning one thing. Revert the edit, or declare a new ` +
          `version and pass --new-version=<version> (the code currently announces ${current.version}).`
      );
      process.exit(1);
    }
    if (!/^PIAR\/\d+$/.test(declared)) {
      console.error(`cannot re-freeze: "${declared}" is not a PIAR version (expected PIAR/<number>).`);
      process.exit(1);
    }
    if (declared !== current.version) {
      console.error(
        `cannot re-freeze: --new-version=${declared} but the code still announces ${current.version}. ` +
          'Change PIAR_VERSION in packages/core/src/intent.js first — a version that only exists in a flag is not a version.'
      );
      process.exit(1);
    }
    if (major(declared) <= major(frozen.version)) {
      console.error(
        `cannot re-freeze: ${declared} is not greater than the frozen ${frozen.version}. ` +
          'Pick the next version number.'
      );
      process.exit(1);
    }
  } else if (declared && declared !== current.version) {
    console.error(`cannot re-freeze: --new-version=${declared} but the code announces ${current.version}.`);
    process.exit(1);
  }

  // The vectors are part of the freeze: whatever the version, the committed file
  // must be the one this implementation produces right now. That rejects a stale
  // vector file and a quiet semantic change in the same step.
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
    console.error('cannot re-freeze: the implementation now produces different vectors than the committed file.');
    console.error('Regenerate and commit them (`npm run vectors`) — the vectors are part of what this version means.');
    process.exit(1);
  }

  const next = fingerprint();
  if (frozen && frozen.combined === next.combined && !declared) {
    console.log(`PIAR/1 v1 already frozen and unchanged — ${next.combined}`);
    process.exit(0);
  }
  writeFileSync(FROZEN, JSON.stringify(next, null, 2) + '\n');
  const what = frozen && frozen.version !== next.version ? `${frozen.version} -> ${next.version}` : next.version;
  console.log(`frozen ${what} -> ${next.combined}`);
  process.exit(0);
}

if (process.argv.includes('--check')) {
  if (!existsSync(FROZEN)) {
    console.error('PIAR/1 is not frozen: run `node piar1/conformance/freeze-v1.mjs --write`');
    process.exit(1);
  }
  const frozen = JSON.parse(readFileSync(FROZEN, 'utf8'));
  const changed = drift(frozen, current);
  if (changed.length) {
    console.error('PIAR/1 v1 drifted — these files changed after the freeze:');
    for (const entry of changed) {
      console.error(`  - ${entry.file}${entry.from ? ` (${entry.from} -> ${entry.to})` : ''}`);
    }
    console.error('A v1 receipt must keep meaning one thing: revert the edit, or add a new version.');
    process.exit(1);
  }
  console.log(`PIAR/1 v1 frozen and unchanged — ${current.combined}`);
  process.exit(0);
}

console.log(JSON.stringify(current, null, 2));
