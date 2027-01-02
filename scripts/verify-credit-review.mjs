#!/usr/bin/env node
// Regression checks for the findings of the internal credit-model review
// (docs/CREDIT-MODEL-REVIEW.md). Sandbox only: no Pi moves.
//
//   node scripts/verify-credit-review.mjs
//
// Each check states a rule the app already publishes to the buyer.

import { spawn } from 'node:child_process';
import { seedSandboxReserve } from './sandbox-reserve-fixture.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 4100 + (process.pid % 500);
const BASE = `http://127.0.0.1:${PORT}`;
const data = mkdtempSync(join(tmpdir(), 'cg-review-'));
seedSandboxReserve(data, '100');
const server = spawn(process.execPath, [join(ROOT, 'server/index.mjs')], {
  env: { ...process.env, PI_API_KEY: '', PI_MERCHANT_UID: '', PI_DATA_DIR: data, PORT: String(PORT), HOST: '127.0.0.1' },
  stdio: 'ignore',
});

let failed = 0;
const ok = (name, pass, detail = '') => {
  if (!pass) failed += 1;
  console.log(`  ${pass ? 'ok  ' : 'FAIL'} ${name}${pass || !detail ? '' : ` — ${detail}`}`);
};

async function req(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null), headers: res.headers };
}
const signIn = async (handle) => {
  const r = await req('/api/session', { method: 'POST', body: { accessToken: `sandbox.${handle}` } });
  return (r.headers.get('set-cookie') || '').split(';')[0];
};
let payN = 0;
async function pay(cookie, invoiceId) {
  const i = await req('/api/intents', { method: 'POST', cookie, body: { invoiceId } });
  if (!i.json?.intent) return i;
  const paymentId = `sbx_review_${Date.now()}_${(payN += 1)}`;
  const body = { intentId: i.json.intent.id, paymentId };
  await req('/api/payments/authorize', { method: 'POST', cookie, body });
  return req('/api/payments/complete', { method: 'POST', cookie, body });
}

try {
  for (let i = 0; i < 80; i += 1) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  const alice = await signIn('review_alice');
  const bob = await signIn('review_bob');
  const quoteFor = (cookie, extra = {}) =>
    req('/api/bnpl/quote', { method: 'POST', cookie, body: { amountUsd: '30', tranches: 3, referencePriceUsd: '1', ...extra } });
  const create = (cookie, q) =>
    req('/api/finance/facilities', {
      method: 'POST',
      cookie,
      body: { purpose: 'purchase', amountPi: 30, tranches: 3, bnplValueUsd: '30', quote: q.plan, pq: q.pq },
    });

  console.log('Plan terms are set by the system, not by the buyer');
  const tampered = (await quoteFor(alice, { bandPct: 90, feeBps: 0, reserveSharePctOfFee: 0 })).json;
  ok('a requested 90% band is not quoted', tampered?.plan?.bandPct === 20, `bandPct=${tampered?.plan?.bandPct}`);
  ok('a requested zero seller fee is not quoted', tampered?.plan?.feeBps === 250, `feeBps=${tampered?.plan?.feeBps}`);
  ok('a requested zero reserve share is not quoted', tampered?.plan?.reserveSharePctOfFee === 30, `share=${tampered?.plan?.reserveSharePctOfFee}`);
  const mine = (await quoteFor(alice)).json;
  const stolen = await create(bob, mine);
  ok('a quote issued to one Pioneer cannot open a plan for another', stolen.status === 422, `status=${stolen.status}`);

  console.log('Pay only what remains');
  const made = await create(alice, mine);
  ok('the quoted plan opens for its owner', made.status === 201, `status=${made.status} ${made.json?.error || ''}`);
  const facility = made.json?.facility;
  const early = () => req('/api/bnpl/early-settle', { method: 'POST', cookie: alice, body: { facilityId: facility.id, mode: 'all' } });
  const first = (await early()).json;
  ok('pay-all first asks for the whole plan', first?.amountPi === 30, `amount=${first?.amountPi}`);
  const oldIntent = (await req('/api/intents', {method:'POST',cookie:alice,body:{invoiceId:first.payoffInvoiceId}})).json.intent;
  const oldPaymentId = `sbx_old_${Date.now()}`;
  await req('/api/payments/authorize', {method:'POST',cookie:alice,body:{intentId:oldIntent.id,paymentId:oldPaymentId}});
  const paid1 = await pay(alice, facility.tranches[0].invoiceId);
  ok('the first installment settles', paid1.json?.verdict === 'ALLOW', JSON.stringify(paid1.json)?.slice(0, 160));
  const staleApproved = await req('/api/payments/complete',{method:'POST',cookie:alice,body:{intentId:oldIntent.id,paymentId:oldPaymentId}});
  ok('an already-approved old pay-all cannot mark the new remainder paid', staleApproved.json?.verdict !== 'ALLOW', `verdict=${staleApproved.json?.verdict}`);
  const stale = await pay(alice, first.payoffInvoiceId);
  ok('the old pay-all total can no longer be paid', stale.json?.verdict !== 'ALLOW', `verdict=${stale.json?.verdict}`);
  const again = (await early()).json;
  ok('the new pay-all asks only for the two left', again?.amountPi === 20, `amount=${again?.amountPi}`);
  const settled = await pay(alice, again.payoffInvoiceId);
  ok('the remaining total settles', settled.json?.verdict === 'ALLOW', `verdict=${settled.json?.verdict}`);
  const twice = await pay(alice, facility.tranches[1].invoiceId);
  ok('an installment covered by pay-all cannot be paid again', twice.json?.verdict !== 'ALLOW', `verdict=${twice.json?.verdict}`);
} finally {
  server.kill();
  rmSync(data, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} FAILED` : '\nALL REVIEW CHECKS PASSED');
process.exit(failed ? 1 : 0);
