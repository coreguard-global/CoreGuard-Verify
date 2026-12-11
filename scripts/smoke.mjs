#!/usr/bin/env node
// Smoke every public page shell over real HTTP.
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
const PAGES = [
  '/', '/index.html', '/app.html', '/attack.html', '/merchant.html', '/verify.html',
  '/developers.html', '/privacy.html', '/terms.html', '/docs.html', '/demo.html',
  '/brand.html', '/store.html', '/sanad.html', '/charity.html', '/circle.html',
  '/profile.html', '/partner.html', '/how-it-works.html', '/integrate.html',
];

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

  // React shells: the document is a mount point plus head metadata; the
  // skip link, landmarks and boot logic render from the bundles. Follow the
  // entry chunk's static imports so shared chunks count as served too.
  const bundleTextFor = async (html) => {
    const seen = new Set();
    const queue = [...html.matchAll(/<script\b[^>]*src="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
    let text = '';
    while (queue.length && seen.size < 8) {
      const src = queue.shift();
      if (seen.has(src)) continue;
      seen.add(src);
      const res = await fetch(base + src);
      if (!res.ok) return { text, failed: src };
      const chunk = await res.text();
      text += chunk;
      for (const m of chunk.matchAll(/(?:from|import)\s*["'](\.\/[^"']+\.js)["']/g)) {
        queue.push('/assets/' + m[1].replace(/^\.\//, ''));
      }
    }
    return { text, failed: null };
  };

  for (const page of PAGES) {
    const res = await fetch(base + page);
    const html = await res.text();
    ok(`${page} answers 200`, res.status === 200, String(res.status));
    ok(`${page} is html`, /text\/html/.test(res.headers.get('content-type') || ''));
    ok(`${page} defaults to English`, /<html lang="en">/.test(html));
    ok(`${page} does not ship a baked-in RTL document`, !/<html[^>]*dir="rtl"/.test(html));
    ok(`${page} mounts the React root with a module bundle`, /id="root"/.test(html) && /<script type="module"[^>]*src="\/assets\//.test(html));
    const { text: bundle, failed } = await bundleTextFor(html);
    ok(`${page} bundle serves (with shared chunks)`, !failed && bundle.length > 1000, failed || `${(bundle.length / 1024).toFixed(1)}KB`);
    ok(`${page} carries the skip link in its bundle`, bundle.includes('skip-link') && bundle.includes('#main'));
  }

  const howRes = await fetch(`${base}/how-it-works.html`);
  const howHtml = await howRes.text();
  const { text: howBundle, failed: howFailed } = await bundleTextFor(howHtml);
  ok(
    'how-it-works header and footer links are served',
    howRes.ok && !howFailed && howBundle.includes('/how-it-works.html') && howBundle.includes('#partners'),
    howFailed || `${(howBundle.length / 1024).toFixed(1)}KB`
  );

  const integrateRes = await fetch(`${base}/integrate.html`);
  const integrateHtml = await integrateRes.text();
  const { text: integrateBundle, failed: integrateFailed } = await bundleTextFor(integrateHtml);
  ok(
    'integrate header and footer links are served',
    integrateRes.ok && !integrateFailed && integrateBundle.includes('/integrate.html') && integrateBundle.includes('/how-it-works.html'),
    integrateFailed || `${(integrateBundle.length / 1024).toFixed(1)}KB`
  );

  const llmsRes = await fetch(`${base}/llms.txt`);
  const llmsText = await llmsRes.text();
  ok('llms.txt answers 200', llmsRes.status === 200, String(llmsRes.status));
  ok('llms.txt is plain text', /text\/plain/.test(llmsRes.headers.get('content-type') || ''));
  ok('llms.txt names the project and the integrate page', llmsText.includes('# CoreGuard Verify') && llmsText.includes('/integrate.html'));

  const llmsFullRes = await fetch(`${base}/llms-full.txt`);
  const llmsFullText = await llmsFullRes.text();
  ok('llms-full.txt answers 200', llmsFullRes.status === 200, String(llmsFullRes.status));
  ok('llms-full.txt is plain text', /text\/plain/.test(llmsFullRes.headers.get('content-type') || ''));
  ok('llms-full.txt carries the receipt endpoint', llmsFullText.includes('POST /api/verify/receipt'));

  const cssHref = (await (await fetch(`${base}/`)).text()).match(/href="(\/assets\/[^"]+\.css)"/)?.[1];
  ok('the shell links the built stylesheet', Boolean(cssHref), cssHref || 'none found');
  const css = cssHref ? await (await fetch(base + cssHref)).text() : '';
  ok('the served stylesheet carries the RTL rules', /html\[dir=(?:"rtl"|rtl)\]/.test(css));

  const { text: homeBundle } = await bundleTextFor(await (await fetch(`${base}/`)).text());
  ok('the served bundle carries Arabic', /[\u0600-\u06FF]/.test(homeBundle));
  ok('the served bundle carries the language storage key', homeBundle.includes('cg_lang'));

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
