/* Pioneer flow: Pi sign-in → invoice → authorize → complete → receipt. */

import { $, api, bootChrome, markActiveNav, pill, checksTable, receiptBlock, toast, stamp, fmtPi, shortId, timeAgo, esc } from './common.js';

markActiveNav();
const cfg = await bootChrome();

const state = { user: null, invoices: [], selected: null, intent: null, paymentId: null, receipt: null, cfg };

const el = {
  authCard: $('#auth-card'),
  authPill: $('#auth-pill'),
  authNote: $('#auth-note'),
  btnSignin: $('#btn-signin'),
  btnSignout: $('#btn-signout'),
  payCard: $('#pay-card'),
  flowCard: $('#flow-card'),
  invoiceList: $('#invoice-list'),
  selectedAmount: $('#selected-amount'),
  btnPay: $('#btn-pay'),
  verdictBody: $('#verdict-body'),
  receiptBody: $('#receipt-body'),
  flowState: $('#flow-state'),
  timeline: $('#timeline'),
  replayBlock: $('#replay-block'),
  replay: $('#btn-replay'),
  replayNote: $('#replay-note'),
};

/* --------------------------------------------------------------- sign in */

el.btnSignin.addEventListener('click', async () => {
  el.btnSignin.disabled = true;
  el.btnSignin.textContent = 'Connecting…';
  try {
    let accessToken = 'sandbox.pioneer';
    if (window.Pi) {
      const sandbox = state.cfg?.mode !== 'live';
      window.Pi.init({ version: '2.0', sandbox });
      const auth = await window.Pi.authenticate(['username', 'payments'], onIncompletePayment);
      accessToken = auth.accessToken;
    }
    const res = await api('/api/session', { method: 'POST', body: { accessToken } });
    setUser(res.user);
    toast(`Signed in as ${res.user.username}`, 'ok');
  } catch (err) {
    toast(err.message || 'Sign-in failed', 'error');
  } finally {
    el.btnSignin.disabled = false;
    el.btnSignin.textContent = 'Sign in with Pi';
  }
});

el.btnSignout.addEventListener('click', async () => {
  await api('/api/session', { method: 'DELETE' });
  location.reload();
});

/**
 * Pi hands back a payment that was started but never finished (app killed, network
 * lost, wallet closed mid-flow). The correct response is to finish that payment,
 * not to start a second one — otherwise the Pioneer is charged twice. Resuming is
 * idempotent on the server: a payment that is already settled returns its own
 * sealed receipt, and one we cannot tie to an intent returns UNKNOWN.
 */
async function onIncompletePayment(payment) {
  const paymentId = payment?.identifier || payment?.paymentId;
  if (!paymentId) return;
  toast('An earlier payment was interrupted — resuming it instead of charging again');
  await resume(paymentId);
}

async function resume(paymentId) {
  setFlow('resuming');
  try {
    const res = await api('/api/payments/resume', { method: 'POST', body: { paymentId } });
    state.paymentId = paymentId;
    if (res.receipt) {
      state.receipt = res.receipt;
      renderReceipt(res.receipt);
    }
    renderVerdict(res);
    setFlow(String(res.verdict || 'unknown').toLowerCase());
    if (res.verdict === 'ALLOW') toast('Interrupted payment completed — receipt sealed', 'ok');
    else toast(`Interrupted payment: ${res.verdict || 'UNKNOWN'}`, 'error');
    return res;
  } catch (err) {
    setFlow('error');
    toast(err.message || 'That payment could not be resumed', 'error');
  }
}

function setUser(user) {
  state.user = user;
  el.authPill.textContent = user ? `verified · ${user.username}` : 'not signed in';
  el.authPill.className = `pill ${user ? 'pill-allow' : 'pill-neutral'}`;
  el.btnSignin.classList.toggle('hidden', !!user);
  el.btnSignout.classList.toggle('hidden', !user);
  el.payCard.classList.toggle('hidden', !user);
  el.flowCard.classList.toggle('hidden', !user);
  el.authNote.textContent = user
    ? `uid ${user.uid} · verified against the Platform API · session only`
    : 'No password, no seed phrase, no wallet key ever reaches this app.';
  if (user) loadInvoices();
}

/* --------------------------------------------------------------- invoices */

async function loadInvoices() {
  const { invoices } = await api('/api/invoices');
  state.invoices = invoices;
  el.invoiceList.innerHTML = invoices
    .map(
      (i) => `<button class="invoice" data-id="${esc(i.id)}">
        <span class="amount">${fmtPi(i.amountPi).replace(' Pi', '')}<small> Pi</small></span>
        <span class="meta"><span class="t">${esc(i.label)}</span><span class="s">${esc(i.id)}</span></span>
      </button>`
    )
    .join('');
  el.invoiceList.querySelectorAll('.invoice').forEach((btn) => {
    btn.addEventListener('click', () => selectInvoice(btn.dataset.id));
  });
  selectInvoice(invoices[0]?.id || null);
}

function selectInvoice(id) {
  state.selected = state.invoices.find((i) => i.id === id) || null;
  el.invoiceList.querySelectorAll('.invoice').forEach((b) => b.classList.toggle('selected', b.dataset.id === id));
  el.selectedAmount.textContent = state.selected ? fmtPi(state.selected.amountPi) : '—';
  el.btnPay.disabled = !state.selected;
}

/* -------------------------------------------------------------- pay flow */

el.btnPay.addEventListener('click', async () => {
  if (!state.selected) return;
  el.btnPay.disabled = true;
  el.btnPay.textContent = 'Working…';
  resetTimeline();
  setFlow('creating intent');

  try {
    const { intent } = await api('/api/intents', { method: 'POST', body: { invoiceId: state.selected.id } });
    state.intent = intent;
    markStep('intent', 'done', `${fmtPi(intent.amountPi)} · nonce ${shortId(intent.nonce, 8, 4)}`);

    if (window.Pi && state.cfg?.mode === 'live') {
      window.Pi.createPayment(
        {
          amount: intent.amountPi,
          memo: state.selected.memo || state.selected.label,
          metadata: { intentId: intent.id, invoiceId: intent.invoiceId },
        },
        {
          onReadyForServerApproval: (paymentId) => approve(intent, paymentId),
          onReadyForServerCompletion: (paymentId, txid) => complete(intent, paymentId, txid),
          onCancel: () => {
            markStep('intent', 'warn', 'cancelled by Pioneer');
            setFlow('cancelled');
            toast('Payment cancelled in the wallet', 'error');
          },
          onError: (error) => {
            markStep('intent', 'fail', String(error?.message || error));
            setFlow('error');
          },
        }
      );
    } else {
      // Sandbox lane: the server simulated the wallet, so we drive the same two calls.
      const paymentId = 'sbx_' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(16).slice(2));
      state.paymentId = paymentId;
      const a = await approve(intent, paymentId);
      if (a?.verdict === 'ALLOW') await complete(intent, paymentId, null);
    }
  } catch (err) {
    setFlow('blocked');
    toast(err.message || 'Payment refused', 'error');
    el.verdictBody.innerHTML = `<p class="small" style="color:var(--block)">${esc(err.message)}</p>`;
  } finally {
    el.btnPay.disabled = false;
    el.btnPay.textContent = 'Pay with Pi';
  }
});

async function approve(intent, paymentId) {
  setFlow('authorizing');
  state.paymentId = paymentId;
  const res = await api('/api/payments/authorize', { method: 'POST', body: { intentId: intent.id, paymentId } });
  if (res.verdict === 'ALLOW') {
    markStep('approval', 'done', `approved server-side · ${shortId(paymentId, 12, 6)}`);
  } else {
    markStep('approval', res.verdict === 'BLOCK' ? 'fail' : 'warn', `${res.verdict} · ${res.reason}`);
  }
  renderVerdict(res);
  return res;
}

async function complete(intent, paymentId, txid) {
  setFlow('verifying execution');
  const res = await api('/api/payments/complete', { method: 'POST', body: { intentId: intent.id, paymentId, txid } });
  markStep('execution', res.verdict === 'ALLOW' ? 'done' : res.verdict === 'BLOCK' ? 'fail' : 'warn', res.reason);
  if (res.verdict === 'ALLOW') markStep('settlement', 'done', `txid ${shortId(res.receipt?.subject?.paymentId, 8, 4)} · completed`);
  else markStep('settlement', res.verdict === 'BLOCK' ? 'fail' : 'warn', 'settlement refused');
  state.receipt = res.receipt;
  renderVerdict(res);
  renderReceipt(res.receipt);
  setFlow(res.verdict.toLowerCase());
  el.replayBlock?.classList.remove('hidden');
  return res;
}

/* ------------------------------------------------------------------- view */

function resetTimeline() {
  el.timeline.querySelectorAll('.tl-item').forEach((item) => {
    item.className = 'tl-item';
    item.querySelector('[data-detail]').textContent = 'waiting';
  });
}

function markStep(step, kind, detail) {
  const item = el.timeline.querySelector(`[data-step="${step}"]`);
  if (!item) return;
  item.className = `tl-item ${kind}`;
  const d = item.querySelector('[data-detail]');
  if (detail) d.textContent = detail;
}

function setFlow(text) {
  el.flowState.textContent = text;
}

function renderVerdict(res) {
  // UNKNOWN is the only verdict worth re-checking: the evidence was missing, and
  // the payment may have settled since. Retrying re-reads the platform; it never
  // repeats the charge.
  const canRetry = res.verdict === 'UNKNOWN' && state.paymentId;
  el.verdictBody.innerHTML = `
    <div class="flex-between mb-14">${stamp(res.verdict)}<span class="tiny dim mono">${esc(new Date().toLocaleTimeString())}</span></div>
    <p class="small muted mb-14">${esc(res.reason || '')}</p>
    ${checksTable(res.checks)}
    ${
      canRetry
        ? `<div class="mt-14">
            <button class="btn btn-ghost btn-sm" id="btn-retry">Retry verification</button>
            <p class="tiny dim mt-8">Safe to press: the server re-reads the payment and returns the same receipt. It never charges twice.</p>
          </div>`
        : ''
    }
  `;
}

el.verdictBody.addEventListener('click', (event) => {
  if (event.target.closest('#btn-retry') && state.paymentId) resume(state.paymentId);
});

// Sandbox demo of the retry contract: the exact same paymentId is sent again.
// The server answers idempotently, so the receipt id cannot change.
el.replay?.addEventListener('click', async () => {
  if (!state.intent || !state.paymentId) return;
  const label = el.replay.textContent;
  el.replay.disabled = true;
  el.replay.textContent = 'Replaying…';
  try {
    const again = await api('/api/payments/authorize', {
      method: 'POST',
      body: { intentId: state.intent.id, paymentId: state.paymentId },
    });
    const done = await api('/api/payments/complete', {
      method: 'POST',
      body: { intentId: state.intent.id, paymentId: state.paymentId },
    });
    const idempotent = again.idempotent && done.idempotent;
    state.receipt = done.receipt;
    renderReceipt(done.receipt);
    renderVerdict(done);
    setFlow(String(done.verdict || 'unknown').toLowerCase());
    if (el.replayNote) {
      el.replayNote.innerHTML = idempotent
        ? `Replayed the same <code>paymentId</code>: still ${done.verdict}, same receipt <code>${shortId(done.receipt?.receiptId, 14, 4)}</code>. Nothing was charged twice.`
        : `Replay answered ${done.verdict} without idempotency — that would be a bug.`;
    }
    toast(idempotent ? 'Replay returned the same sealed receipt' : `Replay: ${done.verdict}`, idempotent ? 'ok' : 'error');
  } catch (err) {
    toast(err.message || 'Replay failed', 'error');
  } finally {
    el.replay.disabled = false;
    el.replay.textContent = label;
  }
});

function renderReceipt(receipt) {
  if (!receipt) return;
  el.receiptBody.innerHTML = `${receiptBlock(receipt)}
    <div class="flex-between mt-14">
      <a class="tiny" href="/verify.html?id=${encodeURIComponent(receipt.receiptId)}">open in verifier →</a>
      <span class="tiny dim mono">${receipt.steps?.length || 0} steps sealed</span>
    </div>`;
}

/* ------------------------------------------------------------------ boot */

el.authNote.textContent = 'No password, no seed phrase, no wallet key ever reaches this app.';

try {
  const me = await api('/api/me');
  if (me.user) setUser(me.user);
} catch {}
