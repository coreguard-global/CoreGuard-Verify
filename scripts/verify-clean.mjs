#!/usr/bin/env node
// Runs the demo-facing suite against a throwaway ledger.
//
// `npm run verify` talks to whatever server answers on BASE, and its attack and
// price-book sections write real receipts and invoices. Pointed at the demo store
// that means every run leaves attack receipts and spent temp invoices behind. This
// wrapper starts a server on its own PI_DATA_DIR and port, runs the same suite
// against it, then deletes the ledger — the demo store is never touched.

import { spawn } from 'node:child_process';
import { seedSandboxReserve } from './sandbox-reserve-fixture.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function startServer(port, dataDir) {
  const child = spawn(process.execPath, [join(ROOT, 'server/index.mjs')], {
    // A scratch ledger starts empty, so no Pi credentials and no live lane.
    env: { ...process.env, PI_API_KEY: '', PI_DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  child.log = () => log.trim();
  return child;
}

async function waitForServer(base, tries = 100) {
  for (let i = 0; i < tries; i += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return true;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 3000).unref();
  });
}

const dataDir = mkdtempSync(join(tmpdir(), 'cg-verify-clean-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
// Explicit test capital: creating unpaid plans no longer funds the reserve.
seedSandboxReserve(dataDir, '100000');
const server = startServer(port, dataDir);

let code = 1;
try {
  if (!(await waitForServer(base))) {
    console.error('verify:clean — the scratch server did not answer on ' + base);
    console.error(server.log());
    throw new Error('scratch server failed to start');
  }
  console.log(`verify:clean — scratch ledger ${dataDir}`);
  console.log(`verify:clean — BASE ${base}\n`);

  const suite = spawn(process.execPath, [join(ROOT, 'scripts/verify-all.mjs')], {
    env: { ...process.env, BASE: base },
    stdio: 'inherit',
  });
  code = await new Promise((resolve) => suite.on('exit', (c) => resolve(c ?? 1)));
} finally {
  await stopServer(server);
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(`\nverify:clean — scratch ledger removed, demo store untouched`);
process.exit(code);
