#!/usr/bin/env node
// Smoke the seven public pages over real HTTP.
//
//   node scripts/smoke.mjs
//
// Starts its own throwaway server (no Pi credentials, temporary ledger), then asks
// for every page and the assets they need. This is the check that the site a
// visitor actually receives is the English default with the accessibility hooks in
// place — not the Arabic one, and not a page missing its boot script.
//
// The static half (translation coverage, budget, per-file a11y rules) lives in
// scripts/check-p5.mjs and runs before this in CI.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PAGES = ['/', '/index.html', '/app.html', '/attack.html', '/merchant.html', '/verify.html', '/developers.html', '/privacy.html'];

let pass = 0;
const failures = [];
const ok = (name, condition, detail = '') => {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

const waitForServer = async (base, tries = 120) => {
  for (let i = 0; i < tries; i += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return true;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

const dataDir = mkdtempSync(join(tmpdir(), 'cg-smoke-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, [join(ROOT, 'server/index.mjs')], {
  env: { ...process.env, PI_API_KEY: '', PI_MERCHANT_UID: '', PI_DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', (d) => (log += d));
child.stderr.on('data', (d) => (log += d));

try {
  console.log(`smoke — ${base} (throwaway ledger ${dataDir})\n`);
  if (!(await waitForServer(base))) {
    console.error('smoke — the server did not answer');
    console.error(log);
    process.exit(1);
  }

  const health = await (await fetch(`${base}/api/health`)).json();
  ok('health is ok', health?.ok === true, health?.mode);
  ok('the sandbox lane is announced', health?.mode === 'sandbox');
  ok('the audit mode is published', typeof health?.audit?.mode === 'string', health?.audit?.mode);

  for (const page of PAGES) {
    const res = await fetch(base + page);
    const html = await res.text();
    ok(`${page} answers 200`, res.status === 200, String(res.status));
    ok(`${page} is html`, /text\/html/.test(res.headers.get('content-type') || ''));
    ok(`${page} defaults to English`, /<html lang="en">/.test(html));
    ok(`${page} does not ship a baked-in RTL document`, !/<html[^>]*dir="rtl"/.test(html));
    ok(`${page} has the boot script`, /\/js\/site\.js/.test(html));
    ok(`${page} has a skip link and main landmark`, /class="skip-link" href="#main"/.test(html) && /<main id="main"/.test(html));
  }

  for (const asset of ['/css/coreguard.css', '/js/i18n.js', '/js/site.js', '/js/common.js']) {
    const res = await fetch(base + asset);
    const body = await res.text();
    ok(`${asset} is served`, res.status === 200 && body.length > 100, `${res.status} ${(body.length / 1024).toFixed(1)}KB`);
  }

  const css = await (await fetch(`${base}/css/coreguard.css`)).text();
  ok('the served stylesheet carries the RTL rules', /html\[dir="rtl"\]/.test(css));
  const i18n = await (await fetch(`${base}/js/i18n.js`)).text();
  ok('the served i18n bundle carries Arabic', /[\u0600-\u06FF]/.test(i18n));
  ok('the served i18n bundle defaults to English', /stored \|\| 'en'/.test(i18n));

  // A visitor who asks for Arabic still receives the English document: the switch
  // is applied in the browser, so the server stays cacheable and honest.
  const ar = await fetch(`${base}/?lang=ar`);
  const arHtml = await ar.text();
  ok('?lang=ar still serves the English document for the client to translate', ar.status === 200 && /<html lang="en">/.test(arHtml));
} finally {
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    child.once('exit', resolve);
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve();
    }, 3000).unref();
  });
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed: ' + failures.join(' | '));
  process.exit(1);
}
