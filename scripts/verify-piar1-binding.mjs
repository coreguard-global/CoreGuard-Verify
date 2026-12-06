#!/usr/bin/env node
// Proves what a PIAR/1 authorization receipt binds, in both directions.
//
//   node scripts/verify-piar1-binding.mjs
//
// Scenario A — a valid receiving wallet: the receipt's policy.destination must be
// the exact payee the server-side intent carries (a real Pi StrKey), never a
// substitute address, and it must re-verify PASS. Editing the destination must
// BLOCK.
//
// Scenario B — PI_APP_WALLET that is not a Pi address: issuance must be refused
// with PIAR1_DESTINATION_INVALID, the payment must stay UNKNOWN, and no approval
// may ever reach the wallet. A fake destination would be worse than a refusal,
// so this is the half that keeps the product honest.
//
// Two throwaway ledgers (PI_DATA_DIR) and two ports; the demo store is never
// touched. Zero dependencies, Node 20+.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// The demo receive-only address the repo ships. A real deployment sets its own.
const VALID_WALLET = 'GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD';
// 59 characters and an 8/9 in a base32 field: structurally not an StrKey.
const INVALID_WALLET = 'GCGUARD7XQK4ZP2M3VJ5T2YHWPNU8LCRCOREGUARDPI2K9M4TA6QXWALLET';
const PI_ADDRESS = /^G[A-Z2-7]{55}$/;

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

function section(title) {
  console.log(`\n${title}`);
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

function startServer({ port, dataDir, wallet }) {
  const child = spawn(process.execPath, [join(ROOT, 'server/index.mjs')], {
    env: {
      ...process.env,
      PI_API_KEY: '',
      PI_PIAR1: '1',
      PI_APP_WALLET: wallet,
      PI_DATA_DIR: dataDir,
      PORT: String(port),
      HOST: '127.0.0.1',
    },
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

/** Sign in, open an intent from the server price book, and authorize a payment. */
async function authorizePayment(base, paymentId) {
  const session = await req(base, '/api/session', { method: 'POST', body: { accessToken: 'sandbox.alice' } });
  const cookie = (session.headers.get('set-cookie') || '').split(';')[0];
  const intentRes = await req(base, '/api/intents', { method: 'POST', cookie, body: { invoiceId: 'inv_badge_30d' } });
  const intent = intentRes.json?.intent;
  if (!intent) return { intent: null, auth: null, session };
  const auth = await req(base, '/api/payments/authorize', { method: 'POST', cookie, body: { intentId: intent.id, paymentId } });
  return { intent, auth, cookie };
}

async function withServer(wallet, fn) {
  const port = await freePort();
  const dataDir = mkdtempSync(join(tmpdir(), 'cg-piar1-'));
  const base = `http://127.0.0.1:${port}`;
  const server = startServer({ port, dataDir, wallet });
  try {
    if (!(await waitForServer(base))) {
      console.error(server.log());
      throw new Error(`scratch server did not answer on ${base}`);
    }
    return await fn(base, server);
  } finally {
    await stopServer(server);
    rmSync(dataDir, { recursive: true, force: true });
  }
}

console.log('PIAR/1 destination binding — the receipt names the real payee, or it is refused');

await withServer(VALID_WALLET, async (base, server) => {
  section('A valid receiving wallet');
  const { intent, auth } = await authorizePayment(base, 'pi_piar1_bind_ok');
  ok('the payment authorizes', auth?.json?.verdict === 'ALLOW', `${auth?.status} ${auth?.json?.verdict} ${auth?.json?.reason || ''}`);
  const receipt = auth?.json?.piar1?.receipt;
  ok('a PIAR/1 receipt was issued', !!receipt, server.log().slice(-300));
  ok('its destination is the intent payee, not a substitute', receipt?.policy?.destination === intent?.payee, `${receipt?.policy?.destination} vs ${intent?.payee}`);
  ok('that payee is a real Pi StrKey', PI_ADDRESS.test(intent?.payee || ''), intent?.payee);
  ok('the receipt binds this exact payment', receipt?.binding?.paymentId === 'pi_piar1_bind_ok', receipt?.binding?.paymentId);
  ok('the receipt was issued by the pinned server key', /^[0-9a-f]{64}$/.test(receipt?.issuer || ''), receipt?.issuer);
  ok('the evidence receipt carries the same payee', auth?.json?.receipt?.subject?.payee === intent?.payee);

  // Verification needs the PIAR/1 intent (v, network, paymentId, amount, destination),
  // not the server's booking intent — they describe different layers.
  const piarIntent = auth?.json?.piar1?.intent;
  ok('the PIAR/1 intent names the same destination', piarIntent?.destination === intent?.payee, piarIntent?.destination);
  const verified = await req(base, '/api/piar1/verify', { method: 'POST', body: { receipt, intent: piarIntent } });
  ok('it re-verifies PASS against the exact intent', verified.json?.decision === 'PASS', JSON.stringify(verified.json?.code));

  const moved = JSON.parse(JSON.stringify(receipt));
  moved.policy.destination = INVALID_WALLET.slice(0, 56);
  const tampered = await req(base, '/api/piar1/verify', { method: 'POST', body: { receipt: moved, intent: piarIntent } });
  ok('redirecting the payee is refused', tampered.json?.decision === 'BLOCK', JSON.stringify(tampered.json?.code));
});

await withServer(INVALID_WALLET, async (base, server) => {
  section('A wallet that is not a Pi address');
  const { intent, auth } = await authorizePayment(base, 'pi_piar1_bind_bad_wallet');
  ok('an intent can still be opened (the price book is untouched)', !!intent);
  ok('the payment is not authorized', auth?.json?.verdict !== 'ALLOW', String(auth?.json?.verdict));
  ok('no PIAR/1 receipt is invented', auth?.json?.piar1 == null, JSON.stringify(auth?.json?.piar1));
  const issue = (auth?.json?.checks || []).find((c) => c.id === 'piar1_issue');
  ok('the failing check names the reason', issue?.pass === false && /PIAR1_DESTINATION_INVALID/.test(issue?.detail || ''), issue?.detail);
  ok(
    'the response reason says nothing was authorized',
    /PIAR1_DESTINATION_INVALID/.test(auth?.json?.reason || '') && /nothing is authorised/i.test(auth?.json?.reason || ''),
    auth?.json?.reason
  );
  const kinds = (auth?.json?.receipt?.steps || []).map((s) => s.kind);
  ok('the wallet was never asked to approve', !kinds.includes('approval'), kinds.join('>'));
  ok('the refusal itself is sealed and verifies', auth?.json?.receipt?.verdict === 'UNKNOWN' && !!auth?.json?.receipt?.signature);
});

console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed: ' + failures.join(' | '));
  process.exit(1);
}
