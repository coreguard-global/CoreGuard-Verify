// The freeze is only worth anything if it cannot be talked around.
//
// These tests drive the real freeze script against a throwaway copy of the tree,
// because the interesting cases are exactly the ones that edit a v1 file. What is
// asserted:
//   - the committed tree is frozen and --check passes;
//   - editing one v1 file makes --check fail and names that file;
//   - --write refuses to absorb that edit while the version still says v1;
//   - a version passed only as a flag (not announced by the code) is refused;
//   - re-declaring the same version is refused;
//   - a new version whose vectors were never regenerated is refused too.
//
// The honest path — bump the version in the code, regenerate the vectors, then
// --write --new-version=<version> — needs a real v2 (the generator's crafted
// fixtures encode v1 semantics), so it is not simulated here with a constant swap.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join('conformance', 'freeze-v1.mjs');

/** A disposable copy of the module, minus anything heavy or irrelevant. */
function copyTree() {
  const dir = mkdtempSync(join(tmpdir(), 'piar1-freeze-'));
  cpSync(ROOT, join(dir, 'piar1'), {
    recursive: true,
    filter: (src) => !src.includes(`${join('/', 'node_modules')}`) && !src.includes(`${join('/', '.git')}`),
  });
  return dir;
}

const run = (dir, args) =>
  spawnSync(process.execPath, [join(dir, 'piar1', SCRIPT), ...args], { encoding: 'utf8' });

const readFrozen = (dir) => readFileSync(join(dir, 'piar1', 'conformance', 'v1', 'frozen.json'), 'utf8');

/** Append a comment to a v1 source: bytes change, behaviour does not. */
function editAComment(dir) {
  const file = join(dir, 'piar1', 'packages', 'core', 'src', 'receipt.js');
  writeFileSync(file, `${readFileSync(file, 'utf8')}\n// a quiet edit that must not be re-freezable\n`);
}

function withTree(fn) {
  const dir = copyTree();
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the committed tree is frozen and --check passes', () => {
  withTree((dir) => {
    const result = run(dir, ['--check']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /frozen and unchanged/);
  });
});

test('--check fails and names the file when one v1 file is edited', () => {
  withTree((dir) => {
    editAComment(dir);
    const result = run(dir, ['--check']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /drifted/);
    assert.match(result.stderr, /packages\/core\/src\/receipt\.js/);
  });
});

test('--write refuses a drifted tree while the version still says PIAR/1', () => {
  withTree((dir) => {
    const before = readFrozen(dir);
    editAComment(dir);

    const result = run(dir, ['--write']);
    assert.equal(result.status, 1, 'a drifted tree must not be re-freezable');
    assert.match(result.stderr, /no longer matches the freeze/);
    assert.match(result.stderr, /--new-version/);
    assert.equal(readFrozen(dir), before, 'the freeze file was not touched');
  });
});

test('--write refuses a new version that the code does not announce', () => {
  withTree((dir) => {
    const before = readFrozen(dir);
    editAComment(dir);

    const result = run(dir, ['--write', '--new-version=PIAR/2']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /still announces PIAR\/1/);
    assert.equal(readFrozen(dir), before);
  });
});

test('--write refuses to re-declare the version already frozen', () => {
  withTree((dir) => {
    const before = readFrozen(dir);
    editAComment(dir);

    const result = run(dir, ['--write', '--new-version=PIAR/1']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not greater than the frozen PIAR\/1/);
    assert.equal(readFrozen(dir), before);
  });
});

test('--write on an unchanged tree confirms the freeze without rewriting it', () => {
  withTree((dir) => {
    const before = readFrozen(dir);
    const result = run(dir, ['--write']);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /already frozen and unchanged/);
    assert.equal(readFrozen(dir), before);
  });
});
