/* Merchant hub: price book, ledger, badge snippet. */

import { $, api, bootChrome, markActiveNav, pill, toast, copyText, fmtPi, shortId, timeAgo, esc } from './common.js';

markActiveNav();
const cfg = await bootChrome();
let session = null;

const el = {
  rows: $('#invoice-rows'),
  payments: $('#payment-rows'),
  kpiPaidPi: $('#kpi-paidPi'),
  kpiPaid: $('#kpi-paid'),
  kpiBlocked: $('#kpi-blocked'),
  kpiUnknown: $('#kpi-unknown'),
  events: $('#event-list'),
  snippet: $('#badge-snippet'),
  create: $('#btn-create'),
  label: $('#new-label'),
  amount: $('#new-amount'),
  copyBadge: $('#btn-copy-badge'),
  signin: $('#btn-merchant-signin'),
  signout: $('#btn-merchant-signout'),
  authNote: $('#merchant-auth-note'),
};

const BADGE_INVOICE = 'inv_checkout_50';
el.snippet.value = `<div id="cg-badge"></div>\n<script src="${location.origin}/embed-badge.js" data-invoice="${BADGE_INVOICE}" data-target="cg-badge"><\/script>`;

el.copyBadge?.addEventListener('click', () => copyText(el.snippet.value));

/* ---------------------------------------------------------------- identity */

function setSession(user) {
  session = user || null;
  el.signin?.classList.toggle('hidden', !!session);
  el.signout?.classList.toggle('hidden', !session);
  if (el.authNote) {
    el.authNote.textContent = session
      ? `Publishing as ${session.username} — the price book records who signed it.`
      : 'Reading the price book needs no account. Writing a price does — publishing is the merchant\'s signature.';
  }
}

el.signin?.addEventListener('click', async () => {
  el.signin.disabled = true;
  el.signin.textContent = 'Connecting…';
  try {
    let accessToken = 'sandbox.merchant';
    if (window.Pi) {
      window.Pi.init({ version: '2.0', sandbox: cfg?.mode !== 'live' });
      const auth = await window.Pi.authenticate(['username', 'payments'], () => {});
      accessToken = auth.accessToken;
    }
    const res = await api('/api/session', { method: 'POST', body: { accessToken } });
    setSession(res.user);
    toast(`Signed in as ${res.user.username}`, 'ok');
  } catch (err) {
    toast(err.message || 'Sign-in failed', 'error');
  } finally {
    el.signin.disabled = false;
    el.signin.textContent = 'Sign in with Pi';
  }
});

el.signout?.addEventListener('click', async () => {
  await api('/api/session', { method: 'DELETE' });
  setSession(null);
  toast('Signed out — the price book stays public to read', 'ok');
});

el.create.addEventListener('click', async () => {
  const label = el.label.value.trim();
  const amountPi = Number(el.amount.value);
  if (!label || !Number.isFinite(amountPi) || amountPi <= 0) {
    toast('Label and a positive amount are required', 'error');
    return;
  }
  if (!session) {
    toast('Sign in with Pi first — a published price is a signed statement', 'error');
    el.signin?.focus();
    return;
  }
  el.create.disabled = true;
  try {
    await api('/api/invoices', { method: 'POST', body: { label, amountPi } });
    el.label.value = '';
    el.amount.value = '';
    toast('Invoice published to the price book', 'ok');
    await load();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    el.create.disabled = false;
  }
});

function renderInvoices(invoices) {
  el.rows.innerHTML = invoices
    .map(
      (i) => `<tr>
        <td><strong>${esc(i.label)}</strong><br><span class="tiny dim">${esc(i.memo || '')}</span><br><span class="tiny dim mono id-inline">${esc(i.id)}</span></td>
        <td class="nowrap"><strong>${fmtPi(i.amountPi)}</strong></td>
        <td class="mono col-id">${esc(i.id)}</td>
      </tr>`
    )
    .join('');
}

function renderPayments(payments) {
  if (!payments.length) {
    el.payments.innerHTML = `<tr><td colspan="6" class="dim small">No payments yet. <a href="/app.html">Run one from Pay &amp; Verify →</a></td></tr>`;
    return;
  }
  el.payments.innerHTML = payments
    .map(
      (p) => `<tr>
        <td class="mono">${esc(shortId(p.id, 12, 5))}</td>
        <td class="mono">${esc(shortId(p.invoiceId, 12, 4))}</td>
        <td class="nowrap">${fmtPi(p.amountPi)}</td>
        <td>${pill(p.verdict || p.status)}</td>
        <td class="mono">${esc(p.status)}</td>
        <td class="dim nowrap">${esc(timeAgo(p.createdAt))}</td>
      </tr>`
    )
    .join('');
}

function renderEvents(events) {
  if (!events?.length) {
    el.events.innerHTML = '<span class="dim">no activity yet</span>';
    return;
  }
  el.events.innerHTML = events
    .slice(0, 8)
    .map(
      (e) => `<div class="flex-between" style="gap:10px">
        <span class="mono dim">${esc(e.type)}</span>
        <span class="dim">${esc(timeAgo(e.at))}</span>
      </div>`
    )
    .join('');
}

async function load() {
  const s = await api('/api/merchant/summary');
  renderInvoices(s.invoices);
  renderPayments(s.payments);
  renderEvents(s.events);
  el.kpiPaidPi.innerHTML = `${s.totals.paidPi}<small>Pi</small>`;
  el.kpiPaid.textContent = s.totals.paid;
  el.kpiBlocked.textContent = s.totals.blocked;
  el.kpiUnknown.textContent = s.totals.unknown;
}

await load();
setInterval(() => load().catch(() => {}), 15000);

try {
  const me = await api('/api/me');
  setSession(me.user);
} catch {
  setSession(null);
}

/* Live badge preview using the same embed script merchants would ship. */
const mount = document.getElementById('badge-mount');
if (mount) mount.id = 'badge-mount';
const s = document.createElement('script');
s.src = '/embed-badge.js';
s.dataset.invoice = BADGE_INVOICE;
s.dataset.target = 'badge-mount';
document.body.appendChild(s);

// Explain the fail-closed behaviour instead of leaving an empty box.
try {
  const b = await api(`/api/badge/${encodeURIComponent(BADGE_INVOICE)}`);
  const note = document.getElementById('badge-note');
  if (note) {
    note.textContent = b.verified
      ? `Rendered from ${b.payments} settled receipt${b.payments === 1 ? '' : 's'} on ${BADGE_INVOICE}.`
      : `Withheld: no settled receipt exists yet for ${BADGE_INVOICE}, so the badge renders nothing. Pay that invoice from Pay & Verify to turn it on.`;
  }
} catch {}
