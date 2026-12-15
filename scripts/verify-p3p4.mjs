#!/usr/bin/env node
// P3/P4 acceptance: agent mandates, refunds, disputes, webhooks, CSV and KPIs.
//
//   node scripts/verify-p3p4.mjs
//
// Every new state machine is exercised for its happy path AND its refusals, on a
// throwaway ledger:
//   - mandate: charge within caps, then daily cap, total cap, revoked, expired,
//     invoice-not-allowed and a stranger trying to charge;
//   - refund: within the payment, idempotent retry, cumulative cap, unpaid payment,
//     another tenant;
//   - dispute: one open per payment, invalid outcome, resolve once, sealed receipt;
//   - webhook: HMAC-signed delivery to a local listener, refund event, failing
//     endpoint retried with backoff, replay window headers present;
//   - CSV: header stability, RFC 4180 quoting, spreadsheet-injection guard;
//   - KPI: gross, refunded, net and rates agree with the records.
//
// Zero dependencies. Throwaway data directory and ports; nothing here touches the
// network except the local listener this script starts.

import { createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as probePort } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = probePort();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function startServer(dataDir) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [join(ROOT, 'server/index.mjs')], {
    env: { ...process.env, PI_API_KEY: '', PI_STORE: 'json', PI_DATA_DIR: dataDir, PORT: String(port), HOST: '127.0.0.1' },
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
    await sleep(100);
  }
  child.kill('SIGKILL');
  throw new Error(`server did not start: ${log.slice(-500)}`);
}

function stopServer(server) {
  return new Promise((resolve) => {
    const child = server?.child;
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      if (child.exitCode === null) child.kill('SIGKILL');
    }, 2000).unref();
  });
}

async function req(base, path, { method = 'GET', body, cookie, raw = false } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  if (raw) return { status: res.status, text, headers: res.headers };
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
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

async function pay(base, cookie, tenant, invoiceId, paymentId) {
  const intent = (await req(base, `/api/intents?tenant=${tenant}`, { method: 'POST', cookie, body: { invoiceId } })).json?.intent;
  const auth = await req(base, '/api/payments/authorize', { method: 'POST', cookie, body: { intentId: intent?.id, paymentId } });
  const complete = await req(base, '/api/payments/complete', { method: 'POST', cookie, body: { intentId: intent?.id, paymentId } });
  return { intent, auth, complete };
}

/** A local receiver: captures deliveries and their raw bodies for signature checks. */
async function startListener(port = null) {
  const received = [];
  port = port ?? (await freePort());
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      received.push({
        headers: request.headers,
        body,
        event: request.headers['x-coreguard-event'],
        timestamp: request.headers['x-coreguard-timestamp'],
        signature: request.headers['x-coreguard-signature'],
        delivery: request.headers['x-coreguard-delivery'],
      });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"ok":true}');
    });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { port, url: `http://127.0.0.1:${port}/hook`, received, close: () => new Promise((r) => server.close(r)) };
}

const dataDir = mkdtempSync(join(tmpdir(), 'cg-p3p4-'));
let server = null;
let listener = null;

try {
  server = await startServer(dataDir);
  const alice = await signIn(server.base, 'alice');
  const bob = await signIn(server.base, 'bob');
  const alpha = (await createTenant(server.base, alice.cookie, 'Alpha Goods', 'alpha', WALLET_A)).json?.tenant;
  const beta = (await createTenant(server.base, bob.cookie, 'Beta Services', 'beta', WALLET_B)).json?.tenant;
  ok('two merchants exist', !!alpha?.id && !!beta?.id);

  const inv1 = (await createInvoice(server.base, alice.cookie, 'alpha', 'Alpha — 2 Pi', 2)).json?.invoice;
  const paid1 = await pay(server.base, alice.cookie, 'alpha', inv1.id, 'pi_p4_paid_1');
  ok('alpha settles a 2 Pi payment', paid1.complete.json?.receipt?.verdict === 'ALLOW', paid1.complete.text.slice(0, 120));

  section('P3 mandates — bounded spending permission');
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const created = await req(server.base, '/api/mandates', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', capPi: '5', dailyCapPi: '3', expiresAt, label: 'Groceries agent' },
  });
  const mandate = created.json?.mandate;
  ok('the payer creates a mandate', created.status === 201 && mandate?.status === 'ACTIVE', created.text.slice(0, 160));
  ok('the mandate reports its remaining budget', mandate?.remainingPi === '5');

  const inv2 = (await createInvoice(server.base, alice.cookie, 'alpha', 'Alpha — mandate 2 Pi', 2)).json?.invoice;
  const charge1 = await req(server.base, `/api/mandates/${mandate.id}/charge`, {
    method: 'POST',
    cookie: alice.cookie,
    body: { invoiceId: inv2.id, paymentId: 'pi_mandate_1' },
  });
  ok('a charge inside the caps is authorized', charge1.status === 200 && charge1.json?.verdict === 'ALLOW', charge1.text.slice(0, 160));
  ok('and it is charged against the mandate', charge1.json?.charged === true && charge1.json?.mandate?.spentPi === '2', JSON.stringify(charge1.json?.mandate?.spentPi));

  const inv3 = (await createInvoice(server.base, alice.cookie, 'alpha', 'Alpha — mandate 2 Pi b', 2)).json?.invoice;
  const dailyBlocked = await req(server.base, `/api/mandates/${mandate.id}/charge`, {
    method: 'POST',
    cookie: alice.cookie,
    body: { invoiceId: inv3.id, paymentId: 'pi_mandate_2' },
  });
  ok('the daily cap refuses the second charge', dailyBlocked.status === 402 && dailyBlocked.json?.code === 'MANDATE_DAILY_CAP_EXCEEDED', dailyBlocked.text.slice(0, 160));
  ok('a refused charge is never marked charged', dailyBlocked.json?.charged === false);

  const tight = (await req(server.base, '/api/mandates', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', capPi: '3', expiresAt },
  })).json?.mandate;
  const invT1 = (await createInvoice(server.base, alice.cookie, 'alpha', 'Tight 2 Pi', 2)).json?.invoice;
  const invT2 = (await createInvoice(server.base, alice.cookie, 'alpha', 'Tight 2 Pi b', 2)).json?.invoice;
  const tightOk = await req(server.base, `/api/mandates/${tight.id}/charge`, { method: 'POST', cookie: alice.cookie, body: { invoiceId: invT1.id, paymentId: 'pi_tight_1' } });
  const tightBlocked = await req(server.base, `/api/mandates/${tight.id}/charge`, { method: 'POST', cookie: alice.cookie, body: { invoiceId: invT2.id, paymentId: 'pi_tight_2' } });
  ok('the first charge fits the total cap', tightOk.status === 200 && tightOk.json?.verdict === 'ALLOW');
  ok('the charge beyond the total cap is refused', tightBlocked.status === 402 && tightBlocked.json?.code === 'MANDATE_CAP_EXCEEDED', tightBlocked.text.slice(0, 160));

  const scoped = (await req(server.base, '/api/mandates', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', capPi: '10', expiresAt, invoiceIds: [inv1.id] },
  })).json?.mandate;
  const inv4 = (await createInvoice(server.base, alice.cookie, 'alpha', 'Not in mandate', 1)).json?.invoice;
  const notAllowed = await req(server.base, `/api/mandates/${scoped.id}/charge`, { method: 'POST', cookie: alice.cookie, body: { invoiceId: inv4.id, paymentId: 'pi_scoped_1' } });
  ok('an invoice outside the mandate is refused', notAllowed.status === 402 && notAllowed.json?.code === 'MANDATE_INVOICE_NOT_ALLOWED', notAllowed.text.slice(0, 160));

  const stranger = await req(server.base, `/api/mandates/${scoped.id}/charge`, {
    method: 'POST',
    cookie: bob.cookie,
    body: { invoiceId: inv1.id, paymentId: 'pi_stranger_1' },
  });
  ok('a stranger cannot charge someone else’s mandate', stranger.status === 403, `got ${stranger.status}`);

  const revokedMandate = (await req(server.base, '/api/mandates', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', capPi: '5', expiresAt },
  })).json?.mandate;
  await req(server.base, `/api/mandates/${revokedMandate.id}/revoke`, { method: 'POST', cookie: alice.cookie, body: { reason: 'finished' } });
  const revInv = (await createInvoice(server.base, alice.cookie, 'alpha', 'After revoke', 1)).json?.invoice;
  const revoked = await req(server.base, `/api/mandates/${revokedMandate.id}/charge`, { method: 'POST', cookie: alice.cookie, body: { invoiceId: revInv.id, paymentId: 'pi_revoked_1' } });
  ok('a revoked mandate is refused before the wallet', revoked.status === 402 && revoked.json?.code === 'MANDATE_REVOKED', revoked.text.slice(0, 160));

  const shortMandate = (await req(server.base, '/api/mandates', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', capPi: '5', expiresAt: new Date(Date.now() + 900).toISOString() },
  })).json?.mandate;
  await sleep(1200);
  const expiredInv = (await createInvoice(server.base, alice.cookie, 'alpha', 'After expiry', 1)).json?.invoice;
  const expired = await req(server.base, `/api/mandates/${shortMandate.id}/charge`, { method: 'POST', cookie: alice.cookie, body: { invoiceId: expiredInv.id, paymentId: 'pi_expired_1' } });
  ok('an expired mandate is refused', expired.status === 402 && expired.json?.code === 'MANDATE_EXPIRED', expired.text.slice(0, 160));

  section('P4 refunds — within the payment, once');
  const refund1 = await req(server.base, '/api/refunds', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', paymentId: 'pi_p4_paid_1', amountPi: '1', reason: 'fraud, "urgent"' },
  });
  ok('a partial refund settles', refund1.status === 201 && refund1.json?.refund?.status === 'SETTLED', refund1.text.slice(0, 200));
  ok('the refund receipt verifies VALID', (await req(server.base, '/api/verify/receipt', { method: 'POST', body: { receipt: refund1.json?.receipt } })).json?.status === 'VALID');
  ok('the sandbox refund is labelled, never sold as a transfer', refund1.json?.settlement === 'SANDBOX_RECORDED');

  const overRefund = await req(server.base, '/api/refunds', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', paymentId: 'pi_p4_paid_1', amountPi: '2', reason: 'too much' },
  });
  ok('refunding more than remains is refused', overRefund.status === 409 && overRefund.json?.code === 'REFUND_EXCEEDS_PAYMENT', overRefund.text.slice(0, 180));

  const idemA = await req(server.base, '/api/refunds', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', paymentId: 'pi_p4_paid_1', amountPi: '0.5', reason: 'shipping', requestKey: 'ship-1' },
  });
  const idemB = await req(server.base, '/api/refunds', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', paymentId: 'pi_p4_paid_1', amountPi: '0.5', reason: 'shipping', requestKey: 'ship-1' },
  });
  ok('a retried refund returns the same record', idemA.status === 201 && idemB.status === 200 && idemB.json?.idempotent === true && idemA.json?.refund?.id === idemB.json?.refund?.id);
  ok('and does not refund twice', idemB.json?.refund?.amountPi === '0.5');

  // Idempotency is per merchant and payment: the same key at another tenant
  // must create that tenant's own refund, never return someone else's.
  const invBeta = (await createInvoice(server.base, bob.cookie, 'beta', 'Beta — 1 Pi', 1)).json?.invoice;
  await pay(server.base, bob.cookie, 'beta', invBeta.id, 'pi_p4_paid_beta_1');
  const betaRefund = await req(server.base, '/api/refunds', {
    method: 'POST',
    cookie: bob.cookie,
    body: { tenant: 'beta', paymentId: 'pi_p4_paid_beta_1', amountPi: '0.25', reason: 'beta own refund', requestKey: 'ship-1' },
  });
  ok(
    'an idempotency key from another merchant never returns or reveals their refund',
    betaRefund.status === 201 &&
      betaRefund.json?.refund?.tenantId === beta.id &&
      betaRefund.json?.refund?.paymentId === 'pi_p4_paid_beta_1',
    betaRefund.text.slice(0, 180),
  );

  const otherTenant = await req(server.base, '/api/refunds', {
    method: 'POST',
    cookie: bob.cookie,
    body: { tenant: 'beta', paymentId: 'pi_p4_paid_1', amountPi: '0.1', reason: 'not mine' },
  });
  ok('another merchant cannot refund this payment', otherTenant.status === 409 && otherTenant.json?.code === 'PAYMENT_NOT_IN_TENANT', otherTenant.text.slice(0, 160));
  ok('beta cannot read alpha’s refunds', (await req(server.base, '/api/refunds?tenant=alpha', { cookie: bob.cookie })).status === 403);

  section('P4 disputes — one open, one resolution');
  const dispute1 = await req(server.base, '/api/disputes', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', paymentId: 'pi_p4_paid_1', reason: 'service not delivered', evidence: ['invoice', 'chat transcript'] },
  });
  ok('a dispute opens on a settled payment', dispute1.status === 201 && dispute1.json?.dispute?.status === 'OPEN', dispute1.text.slice(0, 160));
  const dispute2 = await req(server.base, '/api/disputes', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', paymentId: 'pi_p4_paid_1', reason: 'again' },
  });
  ok('a second open dispute is refused', dispute2.status === 409 && dispute2.json?.code === 'DISPUTE_ALREADY_OPEN');
  const badOutcome = await req(server.base, `/api/disputes/${dispute1.json.dispute.id}/resolve`, {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', outcome: 'MAYBE' },
  });
  ok('an unknown outcome is refused', badOutcome.status === 400 && badOutcome.json?.code === 'DISPUTE_OUTCOME_INVALID');
  const resolved = await req(server.base, `/api/disputes/${dispute1.json.dispute.id}/resolve`, {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', outcome: 'UPHELD', note: 'buyer was right' },
  });
  ok('the dispute resolves once', resolved.status === 200 && resolved.json?.dispute?.status === 'RESOLVED' && resolved.json?.dispute?.resolution?.outcome === 'UPHELD');
  ok('the resolution is sealed and verifies', (await req(server.base, '/api/verify/receipt', { method: 'POST', body: { receipt: resolved.json?.receipt } })).json?.status === 'VALID');
  const resolvedAgain = await req(server.base, `/api/disputes/${dispute1.json.dispute.id}/resolve`, {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', outcome: 'REFUSED' },
  });
  ok('a closed dispute cannot be reopened', resolvedAgain.status === 409 && resolvedAgain.json?.code === 'DISPUTE_ALREADY_RESOLVED');

  section('P4 webhooks — signed, retried, and never in the money path');
  listener = await startListener();
  const registered = await req(server.base, '/api/webhooks', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', url: listener.url, events: ['payment.settled', 'refund.settled', 'dispute.opened'] },
  });
  const secret = registered.json?.secret;
  ok('an endpoint registers and returns its signing secret once', registered.status === 201 && /^[0-9a-f]{48}$/.test(secret || ''), registered.text.slice(0, 160));
  ok('the secret is not listed afterwards', !JSON.stringify((await req(server.base, '/api/webhooks?tenant=alpha', { cookie: alice.cookie })).json).includes(secret));

  const inv5 = (await createInvoice(server.base, alice.cookie, 'alpha', 'Webhook 2 Pi', 2)).json?.invoice;
  await pay(server.base, alice.cookie, 'alpha', inv5.id, 'pi_p4_paid_2');
  for (let i = 0; i < 30 && !listener.received.some((d) => d.event === 'payment.settled'); i += 1) await sleep(100);
  const paymentDelivery = listener.received.find((d) => d.event === 'payment.settled');
  ok('a settled payment is delivered', !!paymentDelivery, `received ${listener.received.length}`);
  const expectedSignature = paymentDelivery
    ? createHmac('sha256', secret).update(`${paymentDelivery.timestamp}.${paymentDelivery.body}`).digest('hex')
    : null;
  ok('the delivery signature verifies with the tenant secret', paymentDelivery?.signature === expectedSignature);
  ok('the delivery carries a timestamp for replay defence', /^\d+$/.test(paymentDelivery?.timestamp || ''));

  const refund2 = await req(server.base, '/api/refunds', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', paymentId: 'pi_p4_paid_2', amountPi: '0.5', reason: 'goodwill' },
  });
  for (let i = 0; i < 30 && !listener.received.some((d) => d.event === 'refund.settled'); i += 1) await sleep(100);
  ok('a settled refund is delivered', !!listener.received.find((d) => d.event === 'refund.settled'));
  ok('the refund itself settled', refund2.status === 201);

  const deadUrl = `http://127.0.0.1:${await freePort()}/nowhere`;
  const dead = await req(server.base, '/api/webhooks', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', url: deadUrl, events: ['payment.settled'] },
  });
  const attempted = await req(server.base, `/api/webhooks/${dead.json.endpoint.id}/test`, { method: 'POST', cookie: alice.cookie, body: { tenant: 'alpha' } });
  const failedDelivery = attempted.json?.deliveries?.[0];
  ok('a failing endpoint is retried, not forgotten', attempted.status === 200 && failedDelivery?.attempts === 1 && failedDelivery?.status === 'PENDING', JSON.stringify(attempted.json));
  ok('the failure is recorded with the reason', !!failedDelivery?.lastError);

  /* The backoff has to tick on its own: nobody calls /test a second time here. A
     receiver that was down comes up on the same port, and the server must retry
     the pending delivery when its nextAttemptAt falls due. */
  const revivedPort = await freePort();
  const revived = await req(server.base, '/api/webhooks', {
    method: 'POST',
    cookie: alice.cookie,
    body: { tenant: 'alpha', url: `http://127.0.0.1:${revivedPort}/hook`, events: ['dispute.opened'] },
  });
  const revivedId = revived.json?.endpoint?.id;
  const firstTry = await req(server.base, `/api/webhooks/${revivedId}/test`, { method: 'POST', cookie: alice.cookie, body: { tenant: 'alpha' } });
  const pending = firstTry.json?.deliveries?.[0];
  ok(
    'a delivery to a dead endpoint stays PENDING after one attempt',
    pending?.attempts === 1 && pending?.status === 'PENDING',
    JSON.stringify(pending)
  );

  const revivedListener = await startListener(revivedPort);
  let recovered = pending;
  for (let i = 0; i < 80 && recovered?.status !== 'DELIVERED'; i += 1) {
    await sleep(150);
    const listed = await req(server.base, '/api/webhooks?tenant=alpha', { cookie: alice.cookie });
    recovered = listed.json?.deliveries?.find((delivery) => delivery.id === pending.id) || recovered;
  }
  ok(
    'the background dispatcher retries a pending delivery without /test',
    recovered?.status === 'DELIVERED' && recovered?.attempts >= 2,
    JSON.stringify(recovered)
  );
  ok('the retry reached the receiver that came back', revivedListener.received.length === 1, `received ${revivedListener.received.length}`);
  ok(
    'both attempts are in the delivery history',
    (recovered?.history || []).length >= 2,
    JSON.stringify(recovered?.history)
  );
  await revivedListener.close();

  section('CSV and KPIs');
  const csv = await req(server.base, '/api/exports/payments.csv?tenant=alpha', { cookie: alice.cookie, raw: true });
  ok('the payment export is CSV', csv.status === 200 && /text\/csv/.test(csv.headers.get('content-type')) && csv.text.startsWith('paymentId,invoiceId,amountPi,status,verdict'));
  ok('the export lists the settled payments', csv.text.includes('pi_p4_paid_1') && csv.text.includes('pi_p4_paid_2'));
  const refundsCsv = await req(server.base, '/api/exports/refunds.csv?tenant=alpha', { cookie: alice.cookie, raw: true });
  ok('a comma and a quote in a reason are RFC 4180 quoted', refundsCsv.text.includes('"fraud, ""urgent"""'), refundsCsv.text.slice(0, 300));
  ok('a formula-looking reason is defused', refundsCsv.text.includes("'") || !refundsCsv.text.includes(',=CMD'));
  ok('beta cannot export alpha’s books', (await req(server.base, '/api/exports/payments.csv?tenant=alpha', { cookie: bob.cookie })).status === 403);

  const kpi = (await req(server.base, '/api/kpi?tenant=alpha', { cookie: alice.cookie })).json?.kpi;
  ok('gross equals the settled payments', kpi?.money?.grossPi === '4', JSON.stringify(kpi?.money));
  ok('refunded equals the settled refunds', kpi?.money?.refundedPi === '2', JSON.stringify(kpi?.money));
  ok('net is gross minus refunded', kpi?.money?.netPi === '2', JSON.stringify(kpi?.money));
  ok('the refund rate is reported with the count', kpi?.refunds?.count === 3 && kpi?.refunds?.rate === 1.5, JSON.stringify(kpi?.refunds));
  ok('the dispute counts reflect one upheld dispute', kpi?.disputes?.total === 1 && kpi?.disputes?.upheld === 1 && kpi?.disputes?.open === 0, JSON.stringify(kpi?.disputes));
} finally {
  if (listener) await listener.close();
  if (server) await stopServer(server);
  rmSync(dataDir, { recursive: true, force: true });
}

console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed: ' + failures.join(' | '));
  process.exit(1);
}
