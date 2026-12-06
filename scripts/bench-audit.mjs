#!/usr/bin/env node
// What does the audit write cost on the payment path?
//
//   node scripts/bench-audit.mjs            (CYCLES=40 by default)
//   CYCLES=100 node scripts/bench-audit.mjs
//
// Starts three servers that differ only in how the audit trail is written, then
// runs the same authorize + complete cycle on each, interleaved and with the
// order swapped every round so a noisy machine hits all three equally:
//
//   sync              write + fsync before the response, the original behaviour
//   batched (default) buffer, flush every 25ms / 200 lines, fsync on flush
//   sync, fsync off   write every line, skip the fsync (upper bound on the fsync cost)
//
// It prints median/p95 for each leg. It does not decide anything: the numbers are
// the claim. Throwaway ledgers, zero dependencies, Node 20+.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CYCLES = Math.max(5, Number(process.env.CYCLES || 40));

const MODES = [
  { name: 'sync', env: { PI_AUDIT_MODE: 'sync' } },
  { name: 'batched (default)', env: {} },
  { name: 'sync, fsync off', env: { PI_AUDIT_MODE: 'sync', PI_AUDIT_FSYNC: '0' } },
];

const now = () => Number(process.hrtime.bigint()) / 1e6;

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

function startServer(port, dataDir, env) {
  const child = spawn(process.execPath, [join(ROOT, 'server/index.mjs')], {
    env: { ...process.env, PI_API_KEY: '', PI_MERCHANT_UID: '', PI_DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  child.tail = () => log.trim().split('\n').slice(-2).join(' | ');
  return child;
}

async function waitForServer(base, tries = 120) {
  for (let i = 0; i < tries; i += 1) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) return true;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 3000).unref();
  });
}

async function req(base, path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, headers: res.headers };
}

async function signIn(base, handle) {
  const r = await req(base, '/api/session', { method: 'POST', body: { accessToken: `sandbox.${handle}` } });
  return { user: r.json?.user, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const fmt = (n) => `${n.toFixed(2)}ms`;

const servers = [];
try {
  for (const mode of MODES) {
    const dir = mkdtempSync(join(tmpdir(), `cg-bench-audit-${mode.name.replace(/[^a-z0-9]+/gi, '-')}-`));
    const port = await freePort();
    const base = `http://127.0.0.1:${port}`;
    const child = startServer(port, dir, {
      ...mode.env,
      PI_AUDIT_FLUSH_MS: process.env.PI_AUDIT_FLUSH_MS || '25',
      // A benchmark publishes one invoice per cycle; the demo limits would stop it
      // halfway and measure 429s instead of the audit write.
      PI_RATE_LIMITS: JSON.stringify({
        write: { ip: 100000, session: 100000 },
        money: { ip: 100000, session: 100000 },
        read: { ip: 100000, session: 0 },
        session: { ip: 100000, session: 0 },
        attack: { ip: 100000, session: 100000 },
      }),
    });
    const record = { ...mode, dir, child, base, invoices: [], payer: '', declared: null, auth: [], complete: [], auditBefore: 0 };
    servers.push(record); // registered before setup, so a failed setup still cleans up
    if (!(await waitForServer(base))) {
      console.error(`bench: ${mode.name} did not start — ${child.tail()}`);
      process.exit(1);
    }
    const health = (await req(base, '/api/health')).json;
    const merchant = await signIn(base, 'bench_merchant');
    await req(base, '/api/merchant/claim', { method: 'POST', cookie: merchant.cookie });
    const invoices = [];
    for (let i = 0; i < CYCLES; i += 1) {
      const created = await req(base, '/api/invoices', {
        method: 'POST',
        cookie: merchant.cookie,
        body: { label: `Audit bench ${i}`, amountPi: 1 },
      });
      const invoice = created.json?.invoice;
      if (!invoice?.id) {
        console.error(`bench: ${mode.name} could not publish an invoice — ${JSON.stringify(created.json)}`);
        process.exit(1);
      }
      invoices.push(invoice);
    }
    const payer = await signIn(base, 'bench_payer');
    record.invoices = invoices;
    record.payer = payer.cookie;
    record.declared = health?.audit;
    record.statsAtStart = health?.audit?.stats || null;
    record.auditBefore = existsSync(join(dir, 'audit.ndjson'))
      ? readFileSync(join(dir, 'audit.ndjson'), 'utf8').split('\n').filter(Boolean).length
      : 0;
  }

  console.log(`bench:audit — ${CYCLES} authorize+complete cycles × ${servers.length} modes, interleaved\n`);

  for (let i = 0; i < CYCLES; i += 1) {
    // Swapping the order each round keeps one mode from always running after a GC
    // or always first on a cold page cache.
    const order = i % 2 === 0 ? servers : [...servers].reverse();
    for (const s of order) {
      const invoice = s.invoices[i];
      const intentRes = await req(s.base, '/api/intents', { method: 'POST', cookie: s.payer, body: { invoiceId: invoice.id } });
      const intent = intentRes.json?.intent;
      if (!intent?.id) {
        console.error(`bench: ${s.name} could not open an intent — ${intentRes.status} ${intentRes.json?.error || ''}`);
        process.exit(1);
      }

      const paymentId = `pi_bench_${i}_${Math.random().toString(16).slice(2, 8)}`;
      const a0 = now();
      await req(s.base, '/api/payments/authorize', { method: 'POST', cookie: s.payer, body: { intentId: intent.id, paymentId } });
      const a1 = now();
      await req(s.base, '/api/payments/complete', { method: 'POST', cookie: s.payer, body: { intentId: intent.id, paymentId } });
      const a2 = now();

      s.auth.push(a1 - a0);
      s.complete.push(a2 - a1);
    }
  }

  // Give a batched writer its window, then read the writer's own counters.
  await new Promise((r) => setTimeout(r, 120));
  for (const s of servers) {
    s.statsAtEnd = (await req(s.base, '/api/health')).json?.audit?.stats || null;
  }
  for (const s of servers) {
    await stopServer(s.child);
    const file = join(s.dir, 'audit.ndjson');
    s.auditAfter = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
  }

  const baseline = servers.find((s) => s.name === 'sync');
  const sortedAuthSync = [...baseline.auth].sort((a, b) => a - b);
  const medSync = quantile(sortedAuthSync, 0.5);
  const medSyncDone = quantile([...baseline.complete].sort((a, b) => a - b), 0.5);

  const auditCost = (s) => {
    if (!s.statsAtStart || !s.statsAtEnd) return null;
    const write = (s.statsAtEnd.writeUs - s.statsAtStart.writeUs) / 1000;
    const fsync = (s.statsAtEnd.fsyncUs - s.statsAtStart.fsyncUs) / 1000;
    return { write, fsync, perCycle: (write + fsync) / CYCLES, flushes: s.statsAtEnd.flushes - s.statsAtStart.flushes };
  };

  console.log('mode                 authorize mean/p50/p95        complete mean/p50/p95         audit ms/cycle');
  console.log('─────────────────────────────────────────────────────────────────────────────────────────────────────');
  for (const s of servers) {
    const auth = [...s.auth].sort((a, b) => a - b);
    const done = [...s.complete].sort((a, b) => a - b);
    const label = s.name.padEnd(20);
    const authCell = `${fmt(mean(auth))} / ${fmt(quantile(auth, 0.5))} / ${fmt(quantile(auth, 0.95))}`;
    const doneCell = `${fmt(mean(done))} / ${fmt(quantile(done, 0.5))} / ${fmt(quantile(done, 0.95))}`;
    const cost = auditCost(s);
    const costCell = cost ? `${cost.perCycle.toFixed(3)} (fsync ${(cost.fsync / CYCLES).toFixed(3)}, ${cost.flushes} flushes)` : 'n/a';
    console.log(`${label} ${authCell.padEnd(28)} ${doneCell.padEnd(28)} ${costCell}`);
  }

  console.log('\ndelta in p50 against sync (negative = faster, this run only):');
  for (const s of servers) {
    const auth = quantile([...s.auth].sort((a, b) => a - b), 0.5);
    const done = quantile([...s.complete].sort((a, b) => a - b), 0.5);
    const pct = (value, base) => `${(((value - base) / base) * 100).toFixed(1)}%`;
    console.log(`  ${s.name.padEnd(20)} authorize ${pct(auth, medSync).padStart(7)}   complete ${pct(done, medSyncDone).padStart(7)}   declared ${JSON.stringify(s.declared)}`);
  }

  const expectedEvents = CYCLES * 4; // intent, receipt.issued ×2, payment events; only a floor is asserted
  for (const s of servers) {
    const wrote = s.auditAfter - s.auditBefore;
    console.log(`  ${s.name.padEnd(20)} wrote ${wrote} audit lines for ${CYCLES} cycles (${(wrote / CYCLES).toFixed(1)}/cycle)${wrote < CYCLES ? '  ← too few, check the writer' : ''}`);
  }
  console.log(`\nEVIDENCE: audit is observability, not the source of truth. In batched mode a SIGKILL can lose the last flush window (${process.env.PI_AUDIT_FLUSH_MS || 25}ms); evidence receipts are already on disk.`);
} finally {
  for (const s of servers) {
    await stopServer(s.child);
    rmSync(s.dir, { recursive: true, force: true });
  }
}
