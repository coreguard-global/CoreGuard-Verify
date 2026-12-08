/* Judge demo: the whole CoreGuard claim in one run.
 *
 * Sign-in + payment reuse the exact lanes of app.html (Pi Browser wallet
 * in live mode, sandbox simulation otherwise). What this page adds is the
 * replay and anchor proof, back to back, with the environment labelled
 * honestly: a sandbox sign-in verifies nothing against Pi.
 */
import { api, esc, shortId, signInWithPi, piBridgeLikely } from './common.js';

const $ = (sel) => document.querySelector(sel);
const state = { cfg: null, user: null, receipt: null };

function setStep(id, status, detail = '') {
  const li = document.querySelector(`#steps [data-step="${id}"]`);
  if (!li) return;
  li.dataset.state = status;
  const label = li.querySelector('span');
  if (label && detail) label.textContent = `${label.textContent.split(' — ')[0]} — ${detail}`;
}

function setPill(id, text, kind = 'neutral') {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  // The env pill can carry the real Pi username — never uppercase it.
  el.className = `pill pill-${kind}${id === '#env-pill' ? ' pill-identity' : ''}`;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function initEnv() {
  try {
    state.cfg = await api('/api/config');
  } catch {
    state.cfg = null;
  }
  const live = state.cfg?.mode === 'live';
  const piBrowser = piBridgeLikely();
  const sdkPresent = Boolean(window.CGPi?.sdkLoaded?.());
  // Sandbox flag from the real environment: Pi Sandbox or a sandbox server
  // -> true; production URL inside Pi Browser -> false.
  window.CGPi?.initForMode?.(state.cfg?.mode);
  setPill('#env-pill', live ? 'LIVE' : 'SANDBOX', live ? 'allow' : 'unknown');
  $('#env-detail').textContent =
    `Server mode: ${state.cfg?.mode || 'unreachable'} · ` +
    `Pi Browser: ${piBrowser ? 'yes' : 'no'} · Pi SDK: ${sdkPresent ? 'loaded' : 'not loaded'} · ` +
    (piBrowser
      ? 'payments run through the Pioneer wallet via Pi.createPayment.'
      : 'payments run through the sandbox lane — the same server calls, no Pi credentials involved.');
  $('#sign-note').textContent = live
    ? 'Live mode: the access token is verified against the Pi Platform API.'
    : 'Sandbox sign-in verifies nothing against Pi and says so.';
}

async function signIn() {
  // Live mode: only a real Pi token (verified at GET /v2/me) reaches the
  // session endpoint; without a Pi bridge this throws instead of faking one.
  state.user = await signInWithPi({ cfg: state.cfg, scopes: ['username', 'payments'], onIncomplete: () => {} });
  const verified = state.cfg?.mode === 'live' || state.user.liveVerified === true;
  setPill('#env-pill', `${verified ? 'verified' : 'sandbox'} · ${state.user.username}`, verified ? 'allow' : 'unknown');
  $('#sign-note').textContent = verified
    ? `uid ${state.user.uid} · verified against the Platform API · session only`
    : `uid ${state.user.uid} · sandbox identity — no Pi credentials configured, no token was verified`;
}

async function authorize(intent, paymentId) {
  const res = await api('/api/payments/authorize', { method: 'POST', body: { intentId: intent.id, paymentId } });
  setStep('authorize', res.verdict === 'ALLOW' ? 'done' : 'fail', `${res.verdict} · ${res.reason || ''}`);
  return res;
}

async function complete(intent, paymentId) {
  const res = await api('/api/payments/complete', { method: 'POST', body: { intentId: intent.id, paymentId } });
  setStep('complete', res.verdict === 'ALLOW' ? 'done' : 'fail', `${res.verdict} · receipt ${shortId(res.receipt?.receiptId, 14, 4)}`);
  return res;
}

/** Live lane: the wallet creates the payment; server approval/completion ride the callbacks, exactly like app.html. */
function payWithPiWallet(intent) {
  return new Promise((resolve, reject) => {
    const paymentIdHolder = { id: null };
    window.CGPi.createPayment(
      { amount: intent.amountPi, memo: intent.memo || 'CoreGuard demo', metadata: { intentId: intent.id } },
      {
        onReadyForServerApproval: async (paymentId) => {
          paymentIdHolder.id = paymentId;
          try {
            const approved = await authorize(intent, paymentId);
            if (approved.verdict !== 'ALLOW') reject(new Error(`authorization verdict ${approved.verdict}`));
          } catch (e) { reject(e); }
        },
        onReadyForServerCompletion: async (paymentId, txid) => {
          try {
            const res = await api('/api/payments/complete', { method: 'POST', body: { intentId: intent.id, paymentId, txid } });
            setStep('complete', res.verdict === 'ALLOW' ? 'done' : 'fail', `${res.verdict} · receipt ${shortId(res.receipt?.receiptId, 14, 4)}`);
            resolve(res);
          } catch (e) { reject(e); }
        },
        onCancel: () => reject(new Error('payment cancelled in the Pi wallet')),
        onError: (error) => reject(new Error(String(error?.message || error))),
      },
    );
  });
}

async function runDemo() {
  const runBtn = $('#btn-run');
  runBtn.disabled = true;
  setPill('#run-pill', 'running', 'unknown');
  $('#run-note').textContent = '';
  try {
    if (!state.user) await signIn();

    const { invoices } = await api('/api/invoices');
    const invoice = (invoices || []).find((i) => !i.settled);
    if (!invoice) throw new Error('no open invoice — publish a price on the merchant page first');

    const { intent } = await api('/api/intents', { method: 'POST', body: { invoiceId: invoice.id } });
    setStep('intent', 'done', `${intent.amountPi} Pi · nonce ${shortId(intent.nonce, 8, 4)}`);

    let completion;
    if (window.CGPi && state.cfg?.mode === 'live') {
      completion = await payWithPiWallet(intent);
    } else {
      const paymentId = `sbx_demo_${crypto.randomUUID?.() || Math.random().toString(16).slice(2)}`;
      const approved = await authorize(intent, paymentId);
      if (approved.verdict !== 'ALLOW') throw new Error(`authorization refused: ${approved.verdict} (${approved.reason || 'no reason given'})`);
      completion = await complete(intent, paymentId);
    }

    const receiptId = completion.receipt?.receiptId;
    if (!receiptId) throw new Error('completion returned no receipt');
    const { receipt } = await api(`/api/receipts/${encodeURIComponent(receiptId)}`);
    state.receipt = receipt;

    // Deterministic replay: verify the identical receipt twice.
    const first = await api('/api/verify/receipt', { method: 'POST', body: { receipt } });
    const second = await api('/api/verify/receipt', { method: 'POST', body: { receipt } });
    const digestOf = (r) => sha256Hex(JSON.stringify([r.status, r.verdict, r.checks]));
    const [d1, d2] = [await digestOf(first), await digestOf(second)];
    const deterministic = d1 === d2 && first.status === second.status;
    setStep('replay', deterministic ? 'done' : 'fail', deterministic
      ? `identical on both runs · digest ${shortId(d1, 10, 6)}`
      : 'results differ between runs — refuse settlement');
    if (!deterministic) throw new Error('replay diverged');

    // Daily anchor over today's receipts.
    const { anchor } = await api('/api/anchor');
    const check = await api('/api/anchor/verify', { method: 'POST', body: { anchor } });
    setStep('anchor', check.valid ? 'done' : 'fail', `${anchor.count} receipts · root ${shortId(anchor.root, 10, 6)} · verify ${check.valid ? 'PASS' : 'FAIL'}`);
    if (!check.valid) throw new Error('anchor verification failed');

    setPill('#run-pill', 'PASS', 'allow');
    $('#run-note').innerHTML =
      `Receipt <code>${esc(shortId(receiptId, 16, 6))}</code> authorized before settlement, ` +
      `replayed identically, and folded into today's anchor. ` +
      `Open it in the <a href="/verify.html?id=${encodeURIComponent(receiptId)}">verifier</a> or the <a href="/attack.html">attack lab</a>.`;
  } catch (err) {
    setPill('#run-pill', 'BLOCK', 'block');
    $('#run-note').textContent = err.message || 'demo run failed';
  } finally {
    runBtn.disabled = false;
  }
}

$('#btn-signin').addEventListener('click', async () => {
  try { await signIn(); } catch (err) { $('#sign-note').textContent = err.message || 'sign-in failed'; }
});
$('#btn-run').addEventListener('click', () => { void runDemo(); });
void (async () => {
  await initEnv();
  if (piBridgeLikely()) {
    // Inside Pi Browser / Pi Sandbox the real Pi sign-in starts immediately.
    try { await signIn(); } catch (err) { $('#sign-note').textContent = err.message || 'Pi sign-in failed'; }
  }
})();
