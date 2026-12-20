#!/usr/bin/env node
// Postgres backend proof. Optional: it needs `pg`, `@electric-sql/pglite` and
// `@electric-sql/pglite-socket` installed (npm install --no-save ...). The main
// suite stays dependency-free; CI runs this in its own job.
//
// PGlite is a real Postgres engine compiled to WASM, exposed over the Postgres
// wire protocol, so the production `pg` driver is exercised end to end.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

let PGlite;
let PGLiteSocketServer;
let pg;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
  ({ PGLiteSocketServer } = await import('@electric-sql/pglite-socket'));
  pg = (await import('pg')).default;
} catch {
  console.log('SKIP: Postgres test needs pg, @electric-sql/pglite and @electric-sql/pglite-socket');
  console.log('      npm install --no-save pg @electric-sql/pglite @electric-sql/pglite-socket');
  process.exit(0);
}

let pass = 0;
const failures = [];

function ok(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function rmDirBestEffort(dir) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best effort: a concurrent writer can race the removal */
  }
}

function section(title) {
  console.log(`\n${title}`);
}

async function req(base, path, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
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
  return { status: res.status, json, text, headers: res.headers };
}

function startServer(port, env) {
  const child = spawn(process.execPath, [join(ROOT, 'server/index.mjs')], {
    env: {
      ...process.env,
      PI_API_KEY: '',
      PI_MERCHANT_UID: '',
      PI_DATA_DIR: '',
      PORT: String(port),
      HOST: '127.0.0.1',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  child.tail = () => log.trim().split('\n').slice(-2).join(' | ');
  child.all = () => log;
  return child;
}

async function waitForServer(base, tries = 100) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return true;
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
    child.once('exit', resolve);
    child.kill('SIGTERM');
  });
}

function waitExit(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve(child?.exitCode ?? null);
    child.once('exit', (code, signal) => resolve(code ?? signal));
  });
}

const main = async () => {
  // Full WHATWG bad-port list; see scripts/verify-all.mjs.
  const blocked = new Set([
    2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668,
    6669, 6697, 10080,
  ]);
  const safePort = (port) => {
    let candidate = port;
    while (blocked.has(candidate)) candidate += 1;
    return candidate;
  };
  const pgPort = safePort(5500 + (process.pid % 400));
  const serverPort = safePort(5900 + (process.pid % 400));
  const serverPort2 = safePort(serverPort + 1);
  const base = `http://127.0.0.1:${serverPort}`;
  const base2 = `http://127.0.0.1:${serverPort2}`;
  const databaseUrl = `postgres://postgres@127.0.0.1:${pgPort}/postgres`;
  const dataDir = mkdtempSync(join(tmpdir(), 'cg-pg-'));

  const engine = new PGlite();
  await engine.waitReady;
  const socket = new PGLiteSocketServer({ db: engine, port: pgPort, host: '127.0.0.1', maxConnections: 20 });
  await socket.start();
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 });
  let child = null;

  try {
    section('Postgres boot');
    child = startServer(serverPort, { PI_STORE: 'postgres', PI_DATABASE_URL: databaseUrl, PI_DATA_DIR: dataDir });
    ok('the Postgres store starts', await waitForServer(base), child.tail());
    const health = await req(base, '/api/health');
    ok(
      'the backend and lease are announced',
      health.json?.storage?.backend === 'postgres' && !!health.json?.storage?.lease?.owner,
      JSON.stringify(health.json?.storage)
    );
    const config = await req(base, '/api/config');
    ok('the config states active/passive', config.json?.storage?.multiInstance === 'ACTIVE_PASSIVE');

    section('Durability before the response');
    const attack = await req(base, '/api/attack/amount_tamper', { method: 'POST' });
    const receiptId = attack.json?.receipt?.receiptId;
    const row = receiptId ? await pool.query('SELECT receipt_id FROM receipts WHERE receipt_id = $1', [receiptId]) : { rowCount: 0 };
    ok(
      'a receipt returned to the client is already committed',
      !!receiptId && row.rowCount === 1,
      `receiptId=${receiptId} rows=${row.rowCount}`
    );
    const statsBefore = await req(base, '/api/stats');
    ok('the API counts it', statsBefore.json?.receipts === 1 && statsBefore.json?.evidenceFormat === 'postgres/1', JSON.stringify(statsBefore.json));

    const stored = receiptId ? (await pool.query('SELECT json FROM receipts WHERE receipt_id = $1', [receiptId])).rows[0] : null;
    const storedReceipt = stored ? JSON.parse(stored.json) : null;
    ok(
      'a Postgres receipt carries schema v2 and a Merkle root',
      storedReceipt?.schemaVersion === 'cg-pi-receipt/2' && /^[0-9a-f]{64}$/.test(storedReceipt?.merkle?.root || ''),
      storedReceipt?.schemaVersion
    );

    section('Append-only triggers (Postgres)');
    const triggerNames = (
      await pool.query("SELECT tgname FROM pg_trigger WHERE tgrelid = 'receipts'::regclass AND NOT tgisinternal")
    ).rows.map((row) => row.tgname);
    ok('the receipts table has an append-only trigger', triggerNames.includes('receipts_append_only_guard'), triggerNames.join(','));
    let pgUpdateRefused = false;
    let pgDeleteRefused = false;
    try {
      await pool.query("UPDATE receipts SET json = '{}' WHERE receipt_id = $1", [receiptId]);
    } catch (err) {
      pgUpdateRefused = /append-only/i.test(String(err.message));
    }
    try {
      await pool.query('DELETE FROM receipts WHERE receipt_id = $1', [receiptId]);
    } catch (err) {
      pgDeleteRefused = /append-only/i.test(String(err.message));
    }
    const intact = receiptId ? (await pool.query('SELECT json FROM receipts WHERE receipt_id = $1', [receiptId])).rows[0] : null;
    ok('Postgres refuses a direct UPDATE of sealed evidence', pgUpdateRefused);
    ok('Postgres refuses a direct DELETE of sealed evidence', pgDeleteRefused);
    ok('the refused writes left the receipt byte-identical', intact?.json === stored?.json);

    section('Restart keeps state');
    await stopServer(child);
    child = null;
    child = startServer(serverPort, { PI_STORE: 'postgres', PI_DATABASE_URL: databaseUrl, PI_DATA_DIR: dataDir, PI_LEASE_TTL_MS: '3000' });
    ok('the Postgres store restarts', await waitForServer(base), child.tail());
    const statsAfter = await req(base, '/api/stats');
    ok('receipts survive a restart', statsAfter.json?.receipts === statsBefore.json?.receipts, `${statsBefore.json?.receipts} → ${statsAfter.json?.receipts}`);
    const byId = await req(base, `/api/receipts/${encodeURIComponent(receiptId)}`);
    ok('a receipt is readable by id', byId.status === 200 && byId.json?.receipt?.receiptId === receiptId);

    section('Leadership lease');
    const contender = startServer(serverPort2, {
      PI_STORE: 'postgres',
      PI_DATABASE_URL: databaseUrl,
      PI_DATA_DIR: mkdtempSync(join(tmpdir(), 'cg-pg2-')),
      PI_LEASE_WAIT_MS: '0',
    });
    const contenderCode = await waitExit(contender);
    ok(
      'a second instance refuses without waiting',
      contenderCode !== 0 && /leadership lease is held/.test(contender.all()),
      contender.tail()
    );

    const killed = waitExit(child);
    child.kill('SIGKILL');
    await killed;
    child = null;
    child = startServer(serverPort2, {
      PI_STORE: 'postgres',
      PI_DATABASE_URL: databaseUrl,
      PI_DATA_DIR: mkdtempSync(join(tmpdir(), 'cg-pg3-')),
      PI_LEASE_TTL_MS: '3000',
      PI_LEASE_WAIT_MS: '15000',
    });
    ok('a standby takes over after the lease expires', await waitForServer(base2), child.all().trim().split('\n').slice(-6).join(' | '));
    const takeover = await req(base2, '/api/stats');
    ok('the new leader serves the same database', takeover.json?.receipts === statsAfter.json?.receipts);
    await stopServer(child);
    child = null;

    section('JSON to Postgres migration');
    const legacyDir = mkdtempSync(join(tmpdir(), 'cg-pg-legacy-'));
    let legacy = startServer(serverPort, { PI_DATA_DIR: legacyDir });
    ok('a JSON store seeds the migration', await waitForServer(base), legacy.tail());
    await req(base, '/api/attack/amount_tamper', { method: 'POST' });
    const legacyStats = await req(base, '/api/stats');
    await stopServer(legacy);
    legacy = null;

    // A migration targets a fresh database: reset the schema to prove it.
    await pool.query('DROP TABLE IF EXISTS state');
    await pool.query('DROP TABLE IF EXISTS receipts');
    await pool.query('DROP TABLE IF EXISTS leases');
    child = startServer(serverPort, { PI_STORE: 'postgres', PI_DATABASE_URL: databaseUrl, PI_DATA_DIR: legacyDir });
    ok('the same directory starts on Postgres', await waitForServer(base), child.tail());
    const migratedStats = await req(base, '/api/stats');
    ok(
      'existing receipts are imported, not lost',
      migratedStats.json?.receipts === legacyStats.json?.receipts,
      `${legacyStats.json?.receipts} → ${migratedStats.json?.receipts}`
    );
    ok('the legacy JSON files are left in place', existsSync(join(legacyDir, 'store.json')) && existsSync(join(legacyDir, 'receipts.ndjson')));
    rmDirBestEffort(legacyDir);

    await stopServer(child);
    child = null;
    const leaseRow = await pool.query('SELECT owner FROM leases WHERE name = $1', ['pi-verify-leader']);
    ok('a graceful stop releases the lease', leaseRow.rowCount === 0);

    section('Shared rate limiter (Postgres)');
    const sharedLimits = JSON.stringify({ read: { ip: 3, session: 0 } });
    const sharedDirA = mkdtempSync(join(tmpdir(), 'cg-pg-rate-a-'));
    const sharedDirB = mkdtempSync(join(tmpdir(), 'cg-pg-rate-b-'));
    try {
      child = startServer(serverPort, {
        PI_STORE: 'postgres',
        PI_DATABASE_URL: databaseUrl,
        PI_DATA_DIR: sharedDirA,
        PI_RATE_SHARED: '1',
        PI_RATE_LIMITS: sharedLimits,
      });
      ok('the first shared-limiter instance starts', await waitForServer(base), child.tail());
      const sharedConfig = await req(base, '/api/config');
      ok('the shared limiter is announced', sharedConfig.json?.rateLimits?.shared === true);
      const hits = [];
      for (let i = 0; i < 2; i += 1) hits.push((await req(base, '/api/invoices')).status);
      ok('three reads pass on the first instance', hits.every((status) => status === 200), hits.join(','));
      const fourth = await req(base, '/api/invoices');
      ok('the fourth read is refused (429)', fourth.status === 429 && fourth.json?.code === 'RATE_LIMITED', `got ${fourth.status}`);
      await stopServer(child);
      child = null;

      child = startServer(serverPort2, {
        PI_STORE: 'postgres',
        PI_DATABASE_URL: databaseUrl,
        PI_DATA_DIR: sharedDirB,
        PI_RATE_SHARED: '1',
        PI_RATE_LIMITS: sharedLimits,
      });
      ok('a second instance takes over on the same database', await waitForServer(base2), child.tail());
      const carried = await req(base2, '/api/invoices');
      ok(
        'the bucket is fleet-wide: the new instance refuses immediately',
        carried.status === 429 && carried.json?.code === 'RATE_LIMITED',
        `got ${carried.status}`
      );
    } finally {
      await stopServer(child);
      child = null;
      rmDirBestEffort(sharedDirA);
      rmDirBestEffort(sharedDirB);
    }

    section('Active-active multi-instance (optimistic concurrency)');
    const aaDirA = mkdtempSync(join(tmpdir(), 'cg-pg-aa-a-'));
    const aaDirB = mkdtempSync(join(tmpdir(), 'cg-pg-aa-b-'));
    const receiptsBefore = (await pool.query('SELECT COUNT(*)::int AS n FROM receipts')).rows[0].n;
    try {
      child = startServer(serverPort, {
        PI_STORE: 'postgres',
        PI_DATABASE_URL: databaseUrl,
        PI_DATA_DIR: aaDirA,
        PI_MULTIINSTANCE: '1',
      });
      ok('the first active-active instance starts', await waitForServer(base), child.tail());
      const aaSecond = startServer(serverPort2, {
        PI_STORE: 'postgres',
        PI_DATABASE_URL: databaseUrl,
        PI_DATA_DIR: aaDirB,
        PI_MULTIINSTANCE: '1',
      });
      ok('a second active-active instance starts without a lease', await waitForServer(base2), aaSecond.tail());

      const aaConfig = await req(base, '/api/config');
      ok('active-active mode is announced', aaConfig.json?.storage?.multiInstance === 'ACTIVE_ACTIVE_OPTIMISTIC', JSON.stringify(aaConfig.json?.storage));

      const hitA = await req(base, '/api/attack/amount_tamper', { method: 'POST' });
      const hitB = await req(base2, '/api/attack/amount_tamper', { method: 'POST' });
      ok('both instances serve and write receipts', hitA.status === 200 && hitB.status === 200, `${hitA.status},${hitB.status}`);

      const receiptsAfter = (await pool.query('SELECT COUNT(*)::int AS n FROM receipts')).rows[0].n;
      ok(
        'receipts from both instances land in the shared database',
        receiptsAfter >= receiptsBefore + 2,
        `${receiptsBefore} -> ${receiptsAfter}`
      );
      // Assurance cases live in the same shared Postgres: a case authorized
      // on instance A executes on instance B and verifies back on A.
      const assuranceSession = await req(base, '/api/session', {
        method: 'POST',
        body: { accessToken: 'sandbox.assurance_pg_user' },
      });
      const assuranceCookie = assuranceSession.headers.get('set-cookie')?.split(';')[0] || '';
      const assuranceItem = await req(base, '/api/store/items', {
        method: 'POST',
        headers: { Cookie: assuranceCookie },
        body: { title: 'Assurance PG', description: 'flow', amountPi: 3, kind: 'text', secret: 'PG-SECRET' },
      });
      const pgIntent = await req(base, '/api/intents', {
        method: 'POST',
        headers: { Cookie: assuranceCookie },
        body: { invoiceId: assuranceItem.json?.invoiceId },
      });
      const pgAuthorized = await req(base, '/api/assurance/authorize', {
        method: 'POST',
        headers: { Cookie: assuranceCookie },
        body: { intentId: pgIntent.json?.intent?.id, paymentId: 'sbx_pg_assure_1' },
      });
      const pgCaseId = pgAuthorized.json?.case?.caseId;
      ok('assurance authorizes on the first Postgres instance', pgAuthorized.status === 201 && Boolean(pgCaseId), `got ${pgAuthorized.status}`);
      const pgExecuted = await req(base2, '/api/assurance/execute', {
        method: 'POST',
        headers: { Cookie: assuranceCookie },
        body: { caseId: pgCaseId },
      });
      ok('the case executes on the second instance (shared Postgres store)', pgExecuted.json?.executed === true, `got ${pgExecuted.status}`);
      // Settlement completes on the executing instance: in sandbox the Pi
      // transport ledger is per-process, while in live mode it is the shared
      // Platform API. The assurance *case* is the shared part (Postgres), and
      // the verification below reads it back from the other instance.
      const pgSettled = await req(base2, '/api/assurance/settle', {
        method: 'POST',
        headers: { Cookie: assuranceCookie },
        body: { caseId: pgCaseId },
      });
      ok('settlement completes on the executing instance', pgSettled.json?.settled === true && pgSettled.json?.case?.state === 'SETTLED', `got ${pgSettled.status}`);
      const pgVerified = await req(base, '/api/assurance/verify', { method: 'POST', body: { caseId: pgCaseId } });
      ok('the settled case verifies on the first instance', pgVerified.json?.valid === true && pgVerified.json?.settled === true, JSON.stringify(pgVerified.json?.failures));

      // Concurrent intent creation on sibling instances must never clobber
      // each other's intents before /api/payments/authorize runs.
      const payA = await req(base, '/api/session', { method: 'POST', body: { accessToken: 'sandbox.aa_buyer_a' } });
      const payB = await req(base2, '/api/session', { method: 'POST', body: { accessToken: 'sandbox.aa_buyer_b' } });
      const cookieA = payA.headers.get('set-cookie')?.split(';')[0] || '';
      const cookieB = payB.headers.get('set-cookie')?.split(';')[0] || '';
      const intentA = await req(base, '/api/intents', { method: 'POST', headers: { Cookie: cookieA }, body: { invoiceId: 'inv_badge_30d' } });
      const intentB = await req(base2, '/api/intents', { method: 'POST', headers: { Cookie: cookieB }, body: { invoiceId: 'inv_escrow_12' } });
      const authAonB = await req(base2, '/api/payments/authorize', {
        method: 'POST',
        headers: { Cookie: cookieA },
        body: { intentId: intentA.json?.intent?.id, paymentId: 'sbx_aa_cross_a' },
      });
      const authBonA = await req(base, '/api/payments/authorize', {
        method: 'POST',
        headers: { Cookie: cookieB },
        body: { intentId: intentB.json?.intent?.id, paymentId: 'sbx_aa_cross_b' },
      });
      ok(
        'sibling active-active writes preserve both intents for cross-instance approval',
        authAonB.status === 200 && authAonB.json?.verdict === 'ALLOW' && authBonA.status === 200 && authBonA.json?.verdict === 'ALLOW',
        `A->B=${authAonB.status}/${authAonB.json?.verdict || authAonB.json?.error}, B->A=${authBonA.status}/${authBonA.json?.verdict || authBonA.json?.error}`
      );

      await stopServer(aaSecond);
    } finally {
      rmDirBestEffort(aaDirA);
      rmDirBestEffort(aaDirB);
    }

  } finally {
    await stopServer(child);
    await pool.end();
    await socket.stop();
    await engine.close();
    rmDirBestEffort(dataDir);
  }

  console.log(`\n${pass} checks passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('failed: ' + failures.join(' | '));
    process.exit(1);
  }
};

main().catch((err) => {
  console.error('\npostgres verification crashed:', err);
  process.exit(1);
});
