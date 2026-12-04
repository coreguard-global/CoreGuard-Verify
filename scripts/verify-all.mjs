#!/usr/bin/env node
// End-to-end proof for CoreGuard Pi Verify. Zero dependencies, Node 20+.
//
//   node scripts/verify-all.mjs              (against http://127.0.0.1:3000)
//   BASE=https://host node scripts/verify-all.mjs
//
// It exercises the things the product claims, in the order a judge would:
// retry-safety, authorization, execution, tamper detection, the seven attacks,
// PiNet readiness and the server's edges. Exits non-zero on the first real
// disagreement, so it can gate a release or a demo rehearsal.

const BASE = (process.env.BASE || 'http://127.0.0.1:3000').replace(/\/$/, '');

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

async function req(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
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

async function signIn(handle) {
  const r = await req('/api/session', { method: 'POST', body: { accessToken: `sandbox.${handle}` } });
  const raw = r.headers.get('set-cookie') || '';
  return { user: r.json?.user, cookie: raw.split(';')[0], status: r.status };
}

const main = async () => {
  section('Boot');
  const health = await req('/api/health');
  ok('health responds', health.status === 200 && health.json?.ok === true);
  const cfg = await req('/api/config');
  ok('config exposes mode + network', !!cfg.json?.mode && !!cfg.json?.network);
  ok('config exposes a PiNet block', !!cfg.json?.pinet, 'missing pinet');
  ok('sandbox mode is announced, not hidden', cfg.json?.mode === 'sandbox' || cfg.json?.mode === 'live');

  section('Identity');
  const alice = await signIn('alice');
  ok('sandbox sign-in issues a session', alice.status === 200 && !!alice.cookie);
  ok('session carries a uid', !!alice.user?.uid);
  const me = await req('/api/me', { cookie: alice.cookie });
  ok('session cookie is read back', me.json?.user?.uid === alice.user.uid);
  const forged = await req('/api/me', { cookie: 'cg_sid=not.a.real.token' });
  ok('forged cookie is not a session', forged.json?.user === null);

  section('Price book is signed');
  const anonCreate = await req('/api/invoices', { method: 'POST', body: { label: 'free money', amountPi: 0.01 } });
  ok('anonymous invoice write is refused (401)', anonCreate.status === 401, `got ${anonCreate.status}`);
  const created = await req('/api/invoices', {
    method: 'POST',
    cookie: alice.cookie,
    body: { label: 'Verification run — temp', amountPi: 3 },
  });
  ok('signed-in merchant can publish (201)', created.status === 201, `got ${created.status}`);
  const tempInvoice = created.json?.invoice?.id;

  section('Happy path + retry safety');
  const runInvoice = created.json?.invoice;
  ok('the run owns its own invoice', runInvoice?.amountPi === 3, JSON.stringify(runInvoice));
  const intentRes = await req('/api/intents', { method: 'POST', cookie: alice.cookie, body: { invoiceId: runInvoice.id } });
  const intent = intentRes.json?.intent;
  ok('intent is created server-side', intentRes.status === 201 && !!intent?.id);
  ok('intent amount comes from the price book', intent?.amountPi === runInvoice.amountPi);

  const paymentId = 'pi_pay_verify_' + Date.now();
  const auth1 = await req('/api/payments/authorize', { method: 'POST', cookie: alice.cookie, body: { intentId: intent.id, paymentId } });
  ok('authorize returns ALLOW', auth1.json?.verdict === 'ALLOW', JSON.stringify(auth1.json?.reason));
  ok('authorize is not a replay the first time', auth1.json?.idempotent === false);

  const auth2 = await req('/api/payments/authorize', { method: 'POST', cookie: alice.cookie, body: { intentId: intent.id, paymentId } });
  ok('a repeated authorize stays ALLOW instead of self-blocking on the nonce', auth2.json?.verdict === 'ALLOW', JSON.stringify(auth2.json?.reason));
  ok('the repeat is marked idempotent', auth2.json?.idempotent === true);
  ok('the repeat returns the same sealed receipt', auth2.json?.receipt?.receiptId === auth1.json?.receipt?.receiptId);

  const done1 = await req('/api/payments/complete', { method: 'POST', cookie: alice.cookie, body: { intentId: intent.id, paymentId } });
  ok('complete settles the payment', done1.json?.verdict === 'ALLOW', JSON.stringify(done1.json?.reason));

  const done2 = await req('/api/payments/complete', { method: 'POST', cookie: alice.cookie, body: { intentId: intent.id, paymentId } });
  ok('a repeated complete does not downgrade a paid order', done2.json?.verdict === 'ALLOW', JSON.stringify(done2.json?.reason));
  ok('the repeated complete is idempotent', done2.json?.idempotent === true);
  ok('the repeated complete returns the sealed receipt', done2.json?.receipt?.receiptId === done1.json?.receipt?.receiptId);

  const resumed = await req('/api/payments/resume', { method: 'POST', cookie: alice.cookie, body: { paymentId } });
  ok('resuming a settled payment returns ALLOW', resumed.json?.verdict === 'ALLOW', JSON.stringify(resumed.json?.reason));
  ok('resume is flagged as such', resumed.json?.resumed === true);

  const loneResume = await req('/api/payments/resume', { method: 'POST', cookie: alice.cookie, body: { paymentId: 'pi_pay_nobody' } });
  ok('resuming an unknown payment is UNKNOWN, never ALLOW', loneResume.json?.verdict === 'UNKNOWN', JSON.stringify(loneResume.json?.verdict));
  ok('and it carries no receipt to fake', loneResume.json?.receipt === null);

  section('Double charge is stopped');
  const dupeInvoice = (
    await req('/api/invoices', { method: 'POST', cookie: alice.cookie, body: { label: 'Double charge probe', amountPi: 7 } })
  ).json?.invoice;
  const firstIntent = (await req('/api/intents', { method: 'POST', cookie: alice.cookie, body: { invoiceId: dupeInvoice.id } })).json?.intent;
  const firstPay = 'pi_pay_first_' + Date.now();
  await req('/api/payments/authorize', { method: 'POST', cookie: alice.cookie, body: { intentId: firstIntent.id, paymentId: firstPay } });
  await req('/api/payments/complete', { method: 'POST', cookie: alice.cookie, body: { intentId: firstIntent.id, paymentId: firstPay } });

  const intentB = (await req('/api/intents', { method: 'POST', cookie: alice.cookie, body: { invoiceId: dupeInvoice.id } })).json?.intent;
  const dupePaymentId = 'pi_pay_dupe_' + Date.now();
  const dupe = await req('/api/payments/authorize', {
    method: 'POST',
    cookie: alice.cookie,
    body: { intentId: intentB.id, paymentId: dupePaymentId },
  });
  ok('a settled invoice cannot be paid twice', dupe.json?.verdict === 'BLOCK', JSON.stringify(dupe.json?.verdict));
  ok('and the reason names the settled invoice', /already settled/i.test(dupe.json?.reason || ''), dupe.json?.reason);

  // The refusal is final: a later completion call must not revive a payment whose
  // authorization was denied, otherwise "refused before funds move" is a promise
  // the code does not keep.
  const lateComplete = await req('/api/payments/complete', {
    method: 'POST',
    cookie: alice.cookie,
    body: { intentId: intentB.id, paymentId: dupePaymentId },
  });
  ok('a refused authorization cannot be completed later', lateComplete.json?.verdict === 'BLOCK', JSON.stringify(lateComplete.json?.verdict));
  ok('and it says completion is unavailable', /refused at authorization/i.test(lateComplete.json?.reason || ''), lateComplete.json?.reason);
  ok('the refusal receipt carries a failing check', lateComplete.json?.receipt?.checks?.some((c) => !c.pass) === true);
  const lateSealed = await req('/api/verify/receipt', { method: 'POST', body: { receipt: lateComplete.json?.receipt } });
  ok('and that refusal receipt still verifies VALID', lateSealed.json?.status === 'VALID', JSON.stringify(lateSealed.json?.status));

  section('Ownership and ordering');
  const bob = await signIn('bob');
  ok('a second Pioneer gets a distinct uid', bob.user?.uid !== alice.user?.uid);
  const stolen = await req('/api/payments/authorize', {
    method: 'POST',
    cookie: bob.cookie,
    body: { intentId: intentB.id, paymentId: 'pi_pay_stolen' },
  });
  ok('another Pioneer cannot use my intent (403)', stolen.status === 403, `got ${stolen.status}`);

  const fabricated = await req('/api/payments/complete', {
    method: 'POST',
    cookie: alice.cookie,
    body: { intentId: intentB.id, paymentId: 'pi_pay_never_authorized' },
  });
  ok('completion without an authorization is BLOCK', fabricated.json?.verdict === 'BLOCK', JSON.stringify(fabricated.json?.verdict));
  ok('and it says why', /authorization/i.test(fabricated.json?.reason || ''), fabricated.json?.reason);

  section('Receipts');
  const receipt = done1.json?.receipt;
  const valid = await req('/api/verify/receipt', { method: 'POST', body: { receipt } });
  ok('the genuine receipt verifies VALID', valid.json?.status === 'VALID', JSON.stringify(valid.json?.status));

  const amountTampered = JSON.parse(JSON.stringify(receipt));
  amountTampered.subject.amountPi = 1;
  const t1 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: amountTampered } });
  ok('changing the amount is TAMPERED', t1.json?.status === 'TAMPERED', JSON.stringify(t1.json?.status));

  const verdictTampered = JSON.parse(JSON.stringify(receipt));
  verdictTampered.verdict = 'BLOCK';
  const t2 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: verdictTampered } });
  ok('flipping the verdict is TAMPERED', t2.json?.status === 'TAMPERED', JSON.stringify(t2.json?.status));

  const stepRemoved = JSON.parse(JSON.stringify(receipt));
  stepRemoved.steps.pop();
  const t3 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: stepRemoved } });
  ok('removing a step is TAMPERED', t3.json?.status === 'TAMPERED', JSON.stringify(t3.json?.status));

  const unsigned = JSON.parse(JSON.stringify(receipt));
  delete unsigned.signature;
  delete unsigned.seal;
  const t4 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: unsigned } });
  ok('a receipt with no seal is INCOMPLETE, not silently valid', t4.json?.status === 'INCOMPLETE', JSON.stringify(t4.json?.status));

  const foreignSeal = JSON.parse(JSON.stringify(receipt));
  foreignSeal.seal.publicKey = Buffer.from('not-the-issuer-key').toString('base64');
  const t5 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: foreignSeal } });
  ok('a receipt sealed by an unpublished key is refused', t5.json?.status === 'TAMPERED', JSON.stringify(t5.json?.status));

  const issuerKey = await req('/api/issuer-key');
  ok('the issuer public key is published', issuerKey.status === 200 && issuerKey.json?.alg === 'ed25519');
  ok('the receipt carries that same public key', receipt?.seal?.publicKey === issuerKey.json?.publicKey);
  ok('the receipt carries an ed25519 signature', !!receipt?.seal?.value && receipt.seal.alg === 'ed25519');

  section('Attack lab');
  const scenarios = (await req('/api/attack/scenarios')).json?.scenarios || [];
  ok('seven scenarios are published', scenarios.length === 7, `got ${scenarios.length}`);
  for (const s of scenarios) {
    const run = await req(`/api/attack/${encodeURIComponent(s.id)}`, { method: 'POST' });
    ok(
      `${s.id} → ${s.expected}`,
      run.json?.verdict === s.expected,
      `expected ${s.expected}, got ${run.json?.verdict}`
    );
    const sealed = await req('/api/verify/receipt', { method: 'POST', body: { receipt: run.json?.receipt } });
    ok(`${s.id} receipt verifies`, sealed.json?.status === 'VALID', JSON.stringify(sealed.json?.status));
  }

  section('Badge fails closed');
  const badge = await req('/api/badge/inv_badge_30d');
  ok('badge answers without an account', badge.status === 200);
  ok('badge is a boolean decision, not a maybe', typeof badge.json?.verified === 'boolean');

  section('PiNet readiness');
  const pinet = await req('/api/pinet');
  ok('pinet status is published', pinet.status === 200 && !!pinet.json?.hosting);
  ok('the ecosystem-listing requirement is stated', pinet.json?.ecosystemListingRequired === true);
  ok('the non-Pioneer rule is stated', /Non-Pioneers may browse/i.test(pinet.json?.rule || ''));
  ok('the validation key URL is published', pinet.json?.validationKeyUrl === '/validation-key.txt');
  const keyFile = await req('/validation-key.txt');
  ok(
    'validation-key.txt is served or honestly 404s',
    keyFile.status === 200 || (keyFile.status === 404 && /PI_VALIDATION_KEY/.test(keyFile.text)),
    `got ${keyFile.status}`
  );

  section('Server edges');
  const traversal = await req('/..%2f..%2f..%2fetc%2fpasswd');
  ok('path traversal is refused', traversal.status === 403 || traversal.status === 404, `got ${traversal.status}`);
  const badUri = await req('/%E0%A4%A');
  ok('a malformed percent-encoding is a 400', badUri.status === 400, `got ${badUri.status}`);
  const unknown = await req('/api/nope');
  ok('unknown endpoint is a 404', unknown.status === 404);
  const bigBody = await req('/api/verify/receipt', { method: 'POST', body: { pad: 'x'.repeat(600 * 1024) } });
  ok('an oversized body is refused (413)', bigBody.status === 413, `got ${bigBody.status}`);

  section('Clean up');
  for (const id of [tempInvoice, dupeInvoice?.id].filter(Boolean)) {
    const retired = await req(`/api/invoices/${encodeURIComponent(id)}`, { method: 'DELETE', cookie: alice.cookie });
    ok(`invoice ${id} retired (history kept)`, retired.status === 200 && retired.json?.invoice?.active === false, `got ${retired.status}`);
  }
  const anonRetire = await req(`/api/invoices/${encodeURIComponent(tempInvoice)}`, { method: 'DELETE' });
  ok('anonymous retire is refused', anonRetire.status === 401, `got ${anonRetire.status}`);

  console.log(`\n${pass} checks passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('failed: ' + failures.join(' | '));
    process.exit(1);
  }
};

main().catch((err) => {
  console.error('\nverification crashed:', err);
  process.exit(1);
});
