#!/usr/bin/env node
// P1 acceptance: two merchants, isolated; records survive a restart; a legacy JSON
// ledger migrates into SQLite without losing evidence.
//
//   node scripts/verify-p1.mjs
//
// What it proves, in order:
//   - a tenant owns a price book, a wallet and the payments against it;
//   - a second tenant cannot read, retire or pay the first tenant's invoices;
//   - the receipt binds the tenant's own payee and seals its tenantId;
//   - /api/metrics and /api/audit are per tenant, and audit is owner-only;
//   - /api/issuer-key publishes a derived kid plus rotated keys' kids;
//   - a restart on the same data directory keeps tenants, payments and receipts;
//   - PI_STORE=sqlite imports an existing JSON ledger (state + evidence) intact.
//
// Throwaway data directories only. Zero dependencies, Node 20+ (SQLite part needs 22+).

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { decodePaymentRequired } from '../x402/packages/core/src/headers.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HAS_SQLITE = Number(process.versions.node.split('.')[0]) >= 22;

const WALLET_A = 'GD22QUCQCGXKBKOXZHPF3BIYQDHPHFIOUMF73IZCM2RLRRAOSEWTDARI';
const WALLET_B = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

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

const section = (title) => console.log(`\n${title}`);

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
  return { status: res.status, json, text, headers: res.headers };
}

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

async function startServer(dataDir, { store = 'json', env = {} } = {}) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [join(ROOT, 'server/index.mjs')], {
    env: {
      ...process.env,
      PI_API_KEY: '',
      PI_STORE: store,
      PI_DATA_DIR: dataDir,
      PORT: String(port),
      HOST: '127.0.0.1',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 150; i += 1) {
    try {
      if ((await fetch(base + '/api/health')).ok) return { base, child, log: () => log };
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill('SIGKILL');
  throw new Error(`server did not start (${store}): ${log.slice(-600)}`);
}

function stopServer(server) {
  return new Promise((resolve) => {
    const child = server?.child;
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 3000).unref();
  });
}

async function signIn(base, handle) {
  const r = await req(base, '/api/session', { method: 'POST', body: { accessToken: `sandbox.${handle}` } });
  return { user: r.json?.user, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}

async function createTenant(base, cookie, name, slug, wallet) {
  return req(base, '/api/tenants', { method: 'POST', cookie, body: { name, slug, wallet } });
}

async function createInvoice(base, cookie, tenant, label, amountPi) {
  return req(base, `/api/invoices?tenant=${tenant}`, { method: 'POST', cookie, body: { label, amountPi } });
}

/** Open an intent, authorize and settle one payment end to end. */
async function pay(base, cookie, tenant, invoiceId, paymentId) {
  const intentRes = await req(base, `/api/intents?tenant=${tenant}`, { method: 'POST', cookie, body: { invoiceId } });
  const intent = intentRes.json?.intent;
  const auth = await req(base, '/api/payments/authorize', { method: 'POST', cookie, body: { intentId: intent?.id, paymentId } });
  const complete = await req(base, '/api/payments/complete', { method: 'POST', cookie, body: { intentId: intent?.id, paymentId } });
  return { intent, auth, complete };
}

const dataDir = mkdtempSync(join(tmpdir(), 'cg-p1-'));
const dataDirSqlite = mkdtempSync(join(tmpdir(), 'cg-p1-sqlite-'));
let server = null;

try {
  server = await startServer(dataDir);

  section('Tenants exist and are scoped');
  const alice = await signIn(server.base, 'alice');
  const bob = await signIn(server.base, 'bob');
  const alpha = await createTenant(server.base, alice.cookie, 'Alpha Goods', 'alpha', WALLET_A);
  const beta = await createTenant(server.base, bob.cookie, 'Beta Services', 'beta', WALLET_B);
  ok('tenant A is created', alpha.status === 201 && alpha.json?.tenant?.slug === 'alpha', `${alpha.status} ${alpha.text.slice(0, 120)}`);
  ok('tenant B is created', beta.status === 201 && beta.json?.tenant?.slug === 'beta');
  ok('a duplicate slug is refused', (await createTenant(server.base, alice.cookie, 'Alpha again', 'alpha', WALLET_A)).status === 409);
  ok(
    'a tenant cannot be created with a non-Pi wallet',
    (await createTenant(server.base, alice.cookie, 'Bad wallet', 'badwallet', 'GCGUARD7XQK4ZP2M3VJ5T2YHWPNU8LCRCOREGUARDPI2K9M4TA6QXWALLET')).status === 400
  );
  const alphaId = alpha.json?.tenant?.id;
  const betaId = beta.json?.tenant?.id;

  const invA = (await createInvoice(server.base, alice.cookie, 'alpha', 'Alpha — 2 Pi', 2)).json?.invoice;
  const invB = (await createInvoice(server.base, bob.cookie, 'beta', 'Beta — 3 Pi', 3)).json?.invoice;
  ok('alpha owns an invoice', !!invA?.id && invA.tenantId === alphaId);
  ok('beta owns an invoice', !!invB?.id && invB.tenantId === betaId);

  const alphasBook = (await req(server.base, '/api/invoices?tenant=alpha')).json?.invoices || [];
  ok('alpha sees only its own price book', alphasBook.some((i) => i.id === invA.id) && !alphasBook.some((i) => i.id === invB.id));
  const betasBook = (await req(server.base, '/api/invoices?tenant=beta')).json?.invoices || [];
  ok('beta sees only its own price book', betasBook.some((i) => i.id === invB.id) && !betasBook.some((i) => i.id === invA.id));

  section('Isolation fails closed');
  const crossRetire = await req(server.base, `/api/invoices/${invA.id}?tenant=beta`, { method: 'DELETE', cookie: bob.cookie });
  ok('beta cannot retire alpha’s invoice', crossRetire.status === 404, `got ${crossRetire.status}`);
  ok('and the invoice is still open', ((await req(server.base, '/api/invoices?tenant=alpha')).json?.invoices || []).some((i) => i.id === invA.id));
  const crossInvoice = await req(server.base, `/api/invoices/${invB.id}?tenant=alpha`, { method: 'DELETE', cookie: alice.cookie });
  ok('alpha cannot retire beta’s invoice either', crossInvoice.status === 404);
  const crossIntent = await req(server.base, '/api/intents?tenant=alpha', { method: 'POST', cookie: alice.cookie, body: { invoiceId: invB.id } });
  ok('alpha cannot open an intent on beta’s invoice', crossIntent.status === 404, `got ${crossIntent.status}`);

  section('The payment and the receipt belong to one tenant');
  const paid = await pay(server.base, alice.cookie, 'alpha', invA.id, 'pi_p1_alpha_1');
  ok('alpha can pay its own invoice', paid.complete.json?.receipt?.verdict === 'ALLOW', `${paid.complete.status} ${paid.complete.json?.receipt?.verdict}`);
  const receipt = paid.complete.json?.receipt;
  ok('the receipt binds alpha’s wallet as payee', receipt?.subject?.payee === WALLET_A, receipt?.subject?.payee);
  ok('the receipt is sealed with the tenant id', receipt?.subject?.tenantId === alphaId, receipt?.subject?.tenantId);
  ok('the price recorded is the tenant’s price, not another’s', receipt?.subject?.amountPi === 2);
  ok('the receipt still verifies VALID', (await req(server.base, '/api/verify/receipt', { method: 'POST', body: { receipt } })).json?.status === 'VALID');

  const alphaReceipts = (await req(server.base, '/api/receipts?tenant=alpha')).json?.receipts || [];
  const betaReceipts = (await req(server.base, '/api/receipts?tenant=beta')).json?.receipts || [];
  ok('alpha’s evidence lists its payment', alphaReceipts.some((r) => r.receiptId === receipt.receiptId));
  ok('beta’s evidence does not', !betaReceipts.some((r) => r.receiptId === receipt.receiptId));

  const alphaSummary = await req(server.base, '/api/merchant/summary?tenant=alpha', { cookie: alice.cookie });
  ok('alpha’s summary counts one paid payment', alphaSummary.json?.totals?.paid === 1, JSON.stringify(alphaSummary.json?.totals));
  ok('alpha’s summary reports alpha’s wallet', alphaSummary.json?.wallet === WALLET_A);
  ok('beta cannot read alpha’s summary', (await req(server.base, '/api/merchant/summary?tenant=alpha', { cookie: bob.cookie })).status === 403);
  ok('alpha cannot read beta’s summary', (await req(server.base, '/api/merchant/summary?tenant=beta', { cookie: alice.cookie })).status === 403);

  section('Per-tenant metrics and audit');
  const metrics = (await req(server.base, '/api/metrics')).json;
  ok('metrics count alpha’s paid payment', metrics?.tenants?.byTenant?.[alphaId]?.paid === 1, JSON.stringify(metrics?.tenants));
  ok('metrics show beta with no payments', metrics?.tenants?.byTenant?.[betaId]?.paid === 0);
  const alphaAudit = await req(server.base, '/api/audit?tenant=alpha', { cookie: alice.cookie });
  const auditTypes = (alphaAudit.json?.entries || []).map((e) => e.type);
  ok('alpha’s audit records its invoice', auditTypes.includes('invoice.created'), auditTypes.join(','));
  ok('alpha’s audit records its tenant', auditTypes.includes('tenant.created'));
  ok('alpha’s audit records the receipt', auditTypes.includes('receipt.issued'));
  ok('client-bob cannot read alpha’s audit', (await req(server.base, '/api/audit?tenant=alpha', { cookie: bob.cookie })).status === 403);
  ok('anonymous cannot read any audit', (await req(server.base, '/api/audit?tenant=alpha')).status >= 400);

  section('Global-looking surfaces are tenant-scoped or say so');
  const alphaStats = (await req(server.base, '/api/stats?tenant=alpha')).json;
  const betaStats = (await req(server.base, '/api/stats?tenant=beta')).json;
  ok('stats are scoped to the requested tenant', alphaStats?.scope === 'tenant' && alphaStats?.tenant?.id === alphaId, JSON.stringify(alphaStats?.tenant));
  ok('alpha’s stats count alpha’s paid volume', alphaStats?.paidPi === 2 && alphaStats?.allow >= 1, JSON.stringify({ paidPi: alphaStats?.paidPi, allow: alphaStats?.allow }));
  ok('beta’s stats do not see alpha’s payment', betaStats?.paidPi === 0 && betaStats?.receipts === 0, JSON.stringify(betaStats));
  ok('stats with no tenant are the default tenant, not the whole store', (await req(server.base, '/api/stats')).json?.tenant?.slug === 'default');
  ok('an unknown tenant is a 404, not a quiet fallback', (await req(server.base, '/api/stats?tenant=nope')).status === 404);
  ok('the one shared number is labelled global', /global/.test((await req(server.base, '/api/stats')).json?.evidenceBytesScope || ''));

  const alphaBadge = await req(server.base, `/api/badge/${invA.id}?tenant=alpha`);
  ok(
    'the badge is public and scoped to the invoice’s tenant',
    alphaBadge.status === 200 && alphaBadge.json?.tenant === 'alpha' && alphaBadge.json?.verified === true && alphaBadge.json?.amountPi === 2,
    JSON.stringify(alphaBadge.json)
  );
  ok('beta cannot probe alpha’s badge (404)', (await req(server.base, `/api/badge/${invA.id}?tenant=beta`)).status === 404);
  ok('an unknown badge id is a 404, never a false badge', (await req(server.base, '/api/badge/inv_does_not_exist')).status === 404);

  const alphaReceiptsBefore = (await req(server.base, '/api/stats?tenant=alpha')).json?.receipts;
  const labRefused = await req(server.base, '/api/attack/amount_tamper?tenant=alpha', { method: 'POST' });
  ok('the attack lab refuses another tenant (400)', labRefused.status === 400 && labRefused.json?.code === 'ATTACK_LAB_DEFAULT_ONLY', `got ${labRefused.status}`);
  const labScenarios = (await req(server.base, '/api/attack/scenarios')).json;
  ok(
    'the attack lab says it is default-tenant-only',
    labScenarios?.scope === 'default-tenant-only' && labScenarios?.tenant === 'tnt_default',
    JSON.stringify({ scope: labScenarios?.scope, tenant: labScenarios?.tenant })
  );
  const defaultWallet = (await req(server.base, '/api/me')).json?.wallet;
  const labRun = await req(server.base, '/api/attack/amount_tamper', { method: 'POST' });
  ok('a lab run is sealed into the default tenant', labRun.status === 200 && labRun.json?.receipt?.subject?.tenantId === 'tnt_default', JSON.stringify(labRun.json?.receipt?.subject?.tenantId));
  ok('and binds the default tenant’s wallet, never a second merchant’s', labRun.json?.receipt?.subject?.payee === defaultWallet, `${labRun.json?.receipt?.subject?.payee} vs ${defaultWallet}`);
  ok('the lab receipt does not land in alpha’s counters', (await req(server.base, '/api/stats?tenant=alpha')).json?.receipts === alphaReceiptsBefore);
  ok('it lands in the default tenant’s counters', (await req(server.base, '/api/stats')).json?.receipts >= 1);

  section('x402 pays the invoice’s tenant wallet');
  const x402Dir = mkdtempSync(join(tmpdir(), 'cg-p1-x402-'));
  let x402Server = null;
  try {
    x402Server = await startServer(x402Dir, { env: { PI_X402: '1', PI_KMS_PROVIDER: 'store' } });
    const gammaUser = await signIn(x402Server.base, 'gamma_owner');
    await createTenant(x402Server.base, gammaUser.cookie, 'Gamma Pay', 'gamma', WALLET_A);
    const gammaInv = (await createInvoice(x402Server.base, gammaUser.cookie, 'gamma', 'Gamma — 4 Pi', 4)).json?.invoice;
    ok('gamma owns a priced invoice', gammaInv?.tenantId && gammaInv?.amountPi === 4);

    ok('x402 says the payee is resolved per invoice', (await req(x402Server.base, '/api/x402')).json?.scope === 'per invoice');
    const challenge = await req(x402Server.base, `/api/x402/requirements/${gammaInv?.id}?tenant=gamma`);
    const decoded = decodePaymentRequired(challenge.headers.get('payment-required') || '');
    const payTo = decoded.ok ? decoded.value.accepts[0]?.payTo : null;
    ok('the challenge pays gamma’s wallet, not the store default', challenge.status === 402 && payTo === WALLET_A, `${challenge.status} ${payTo}`);
    ok('another tenant cannot request payment for that invoice (404)', (await req(x402Server.base, `/api/x402/requirements/${gammaInv?.id}?tenant=default`)).status === 404);
  } finally {
    if (x402Server) await stopServer(x402Server);
    rmSync(x402Dir, { recursive: true, force: true });
  }

  section('kid and rotation are published, not guessed');
  const keyInfo = (await req(server.base, '/api/issuer-key')).json;
  ok('the active key has a derived kid', /^[0-9a-f]{16}$/.test(keyInfo?.kid || ''), keyInfo?.kid);
  ok('the receipt carries that kid', receipt?.seal?.kid === keyInfo?.kid, `${receipt?.seal?.kid} vs ${keyInfo?.kid}`);
  ok('rotated keys, if any, carry kids too', (keyInfo?.history || []).every((k) => /^[0-9a-f]{16}$/.test(k.kid || '')));

  section('A restart keeps tenants, payments and evidence');
  await stopServer(server);
  server = await startServer(dataDir);
  const aliceAgain = await signIn(server.base, 'alice');
  const tenantsAfter = (await req(server.base, '/api/tenants')).json?.tenants || [];
  ok('both tenants survive the restart', tenantsAfter.some((t) => t.slug === 'alpha') && tenantsAfter.some((t) => t.slug === 'beta'));
  const receiptsAfter = (await req(server.base, '/api/receipts?tenant=alpha')).json?.receipts || [];
  ok('the receipt survives the restart', receiptsAfter.some((r) => r.receiptId === receipt.receiptId));
  const summaryAfter = await req(server.base, '/api/merchant/summary?tenant=alpha', { cookie: aliceAgain.cookie });
  ok('the payment is still counted as paid', summaryAfter.json?.totals?.paid === 1, JSON.stringify(summaryAfter.json?.totals));
  const reread = (await req(server.base, `/api/receipts/${receipt.receiptId}`)).json?.receipt;
  ok('the stored receipt still verifies after restart', (await req(server.base, '/api/verify/receipt', { method: 'POST', body: { receipt: reread } })).json?.status === 'VALID');
  await stopServer(server);
  server = null;

  section('A JSON ledger migrates into SQLite without losing evidence');
  if (!HAS_SQLITE) {
    console.log('  skip node:sqlite is unavailable on this Node (needs 22+) — JSON backend verified above');
  } else {
    const legacyDir = dataDirSqlite;
    let legacy = await startServer(legacyDir, { store: 'json' });
    const legacyUser = await signIn(legacy.base, 'alice');
    const legacyTenant = await createTenant(legacy.base, legacyUser.cookie, 'Legacy Co', 'legacy', WALLET_A);
    const legacyInv = (await createInvoice(legacy.base, legacyUser.cookie, 'legacy', 'Legacy — 1 Pi', 1)).json?.invoice;
    const legacyPay = await pay(legacy.base, legacyUser.cookie, 'legacy', legacyInv.id, 'pi_legacy_1');
    const legacyReceiptId = legacyPay.complete.json?.receipt?.receiptId;
    ok('the JSON ledger has a settled payment', legacyPay.complete.json?.receipt?.verdict === 'ALLOW');
    await stopServer(legacy);

    // Add a row the way an older ledger would have it: no tenant id at all. It
    // must land in the default tenant, not vanish and not be guessed elsewhere.
    const statePath = join(legacyDir, 'store.json');
    const legacyState = JSON.parse(readFileSync(statePath, 'utf8'));
    legacyState.invoices.unshift({ id: 'inv_from_old_ledger', label: 'Old ledger row', memo: 'old', amountPi: 1, kind: 'custom', active: true });
    writeFileSync(statePath, JSON.stringify(legacyState, null, 2));
    ok('the JSON ledger has a row with no tenant id', !JSON.parse(readFileSync(statePath, 'utf8')).invoices.find((i) => i.id === 'inv_from_old_ledger').tenantId);
    ok('evidence exists before migration', existsSync(join(legacyDir, 'receipts.ndjson')));

    legacy = await startServer(legacyDir, { store: 'sqlite' });
    const health = (await req(legacy.base, '/api/health')).json;
    ok('the server runs on SQLite', health?.storage?.backend === 'sqlite', JSON.stringify(health?.storage));
    const migratedTenants = (await req(legacy.base, '/api/tenants')).json?.tenants || [];
    ok('the legacy price book gets a default tenant', migratedTenants.some((t) => t.id === 'tnt_default'));
    ok('the created tenant survives migration', migratedTenants.some((t) => t.slug === 'legacy'));
    const defaultBook = (await req(legacy.base, '/api/invoices?tenant=default')).json?.invoices || [];
    const backfilled = defaultBook.find((i) => i.id === 'inv_from_old_ledger');
    ok('a row with no tenant id is backfilled into the default tenant', backfilled?.tenantId === 'tnt_default', JSON.stringify(backfilled));
    const migratedReceipt = (await req(legacy.base, `/api/receipts/${legacyReceiptId}`)).json?.receipt;
    ok('the evidence receipt survives migration', !!migratedReceipt?.receiptId);
    ok(
      'and still verifies VALID',
      (await req(legacy.base, '/api/verify/receipt', { method: 'POST', body: { receipt: migratedReceipt } })).json?.status === 'VALID'
    );
    const legacyUser2 = await signIn(legacy.base, 'alice');
    const migratedSummary = await req(legacy.base, '/api/merchant/summary?tenant=legacy', { cookie: legacyUser2.cookie });
    ok('the settled payment is still counted after migration', migratedSummary.json?.totals?.paid === 1, JSON.stringify(migratedSummary.json?.totals));
    await stopServer(legacy);
  }
} finally {
  if (server) await stopServer(server);
  rmSync(dataDir, { recursive: true, force: true });
  rmSync(dataDirSqlite, { recursive: true, force: true });
}

console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed: ' + failures.join(' | '));
  process.exit(1);
}
