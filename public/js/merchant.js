/* Merchant hub: public price book, owner-only ledger, badge snippet. */

import { tf } from './i18n.js';
import { $, api, bootChrome, markActiveNav, pill, toast, copyText, fmtPi, shortId, timeAgo, esc, signInWithPi, piBridgeLikely } from './common.js';

markActiveNav();
const cfg = await bootChrome();
window.CGPi?.initForMode?.(cfg?.mode);
let session = null;
let identity = null;

const el = {
  rows: $('#invoice-rows'),
  payments: $('#payment-rows'),
  kpiGrid: $('#kpi-grid'),
  kpiPaidPi: $('#kpi-paidPi'),
  kpiPaid: $('#kpi-paid'),
  kpiBlocked: $('#kpi-blocked'),
  kpiUnknown: $('#kpi-unknown'),
  ledger: $('#ledger-card'),
  activity: $('#activity-card'),
  events: $('#event-list'),
  snippet: $('#badge-snippet'),
  create: $('#btn-create'),
  label: $('#new-label'),
  amount: $('#new-amount'),
  copyBadge: $('#btn-copy-badge'),
  signin: $('#btn-merchant-signin'),
  signout: $('#btn-merchant-signout'),
  claim: $('#btn-claim'),
  authNote: $('#merchant-auth-note'),
};

const BADGE_INVOICE = 'inv_checkout_50';
el.snippet.value = `<div id="cg-badge"></div>\n<script src="${location.origin}/embed-badge.js" data-invoice="${BADGE_INVOICE}" data-target="cg-badge"><\/script>`;

el.copyBadge?.addEventListener('click', () => copyText(el.snippet.value));

/* ---------------------------------------------------------------- identity */

const isOwner = () => !!identity?.isOwner;

function applyGates() {
  const owner = isOwner();
  el.kpiGrid?.classList.toggle('hidden', !owner);
  el.ledger?.classList.toggle('hidden', !owner);
  el.activity?.classList.toggle('hidden', !owner);
  if (el.create) {
    el.create.disabled = !owner;
    el.create.title = owner ? '' : 'Only the store owner can publish a price';
  }
  el.claim?.classList.toggle('hidden', !identity?.claimable);
  el.signin?.classList.toggle('hidden', !!session);
  el.signout?.classList.toggle('hidden', !session);

  if (!el.authNote) return;
  if (!session) {
    el.authNote.textContent =
      'Reading the price book needs no account. The payment ledger and every price-book write belong to the store owner — sign in to check whether that is you.';
  } else if (!identity) {
    el.authNote.textContent = 'Could not read the store identity — reload to check whether this account owns the store.';
  } else if (owner) {
    el.authNote.textContent = `Owner session: ${session.username}. The ledger and price-book writes are enabled for this account, and only this account.`;
  } else if (identity?.owner) {
    el.authNote.textContent = `This store is owned by ${identity.owner.username}. The ledger and price-book writes are theirs; the price book stays readable by anyone.`;
  } else if (identity?.claimPolicy === 'sandbox-demo') {
    el.authNote.textContent =
      'This store has no owner yet. Claim it to unlock the ledger and price-book writes — the demo claim can only happen once.';
  } else {
    el.authNote.textContent =
      'This store has no owner configured, so nobody can read the ledger or change prices yet. The operator sets the owner with PI_MERCHANT_UID or scripts/set-merchant.mjs — a visitor cannot claim it.';
  }
}

async function refreshIdentity() {
  try {
    identity = await api('/api/merchant');
  } catch {
    identity = null;
  }
  applyGates();
}

async function signIn() {
  if (!el.signin) return null;
  el.signin.disabled = true;
  el.signin.textContent = 'Connecting to Pi…';
  try {
    // Live mode sends only a real Pi access token (verified server-side
    // against GET /v2/me); no bridge means a clear error, never a fake token.
    session = await signInWithPi({ cfg, scopes: ['username', 'payments'], sandboxToken: 'sandbox.merchant' });
    await refreshIdentity();
    toast(`Signed in as ${session.username}`, 'ok');
    if (isOwner()) await load();
    return session;
  } catch (err) {
    toast(err.message || 'Sign-in failed', 'error');
    return null;
  } finally {
    el.signin.disabled = false;
    el.signin.textContent = 'Sign in with Pi';
  }
}

el.signin?.addEventListener('click', () => void signIn());

el.signout?.addEventListener('click', async () => {
  await api('/api/session', { method: 'DELETE' });
  session = null;
  await refreshIdentity();
  el.payments.innerHTML = '';
  toast('Signed out — the price book stays public to read', 'ok');
});

el.claim?.addEventListener('click', async () => {
  el.claim.disabled = true;
  try {
    await api('/api/merchant/claim', { method: 'POST' });
    toast('Store claimed — the ledger is yours', 'ok');
    await refreshIdentity();
    if (isOwner()) await load();
  } catch (err) {
    toast(err.message, 'error');
    // 409: someone claimed it between the button appearing and the click. Re-read
    // the identity so the button disappears instead of inviting another attempt.
    if (err.status === 409) await refreshIdentity();
  } finally {
    el.claim.disabled = false;
  }
});

el.create.addEventListener('click', async () => {
  if (!session) {
    toast('Sign in with Pi first — a published price is a signed statement', 'error');
    el.signin?.focus();
    return;
  }
  if (!isOwner()) {
    toast(
      identity?.owner
        ? `Only ${identity.owner.username} can publish to this store`
        : 'This store has no owner configured — the operator must set one before anything can be published',
      'error'
    );
    return;
  }
  const label = el.label.value.trim();
  const amountPi = Number(el.amount.value);
  if (!label || !Number.isFinite(amountPi) || amountPi <= 0) {
    toast('Label and a positive amount are required', 'error');
    return;
  }
  el.create.disabled = true;
  try {
    await api('/api/invoices', { method: 'POST', body: { label, amountPi } });
    el.label.value = '';
    el.amount.value = '';
    toast('Invoice published to the price book', 'ok');
    await Promise.all([loadPublicBook(), load()]);
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    el.create.disabled = !isOwner();
  }
});

/* ------------------------------------------------------------ price book */

function renderInvoices(invoices) {
  if (!invoices.length) {
    el.rows.innerHTML = '<tr><td colspan="3" class="dim small">The price book is empty.</td></tr>';
    return;
  }
  el.rows.innerHTML = invoices
    .map(
      (i) => `<tr>
        <td><strong>${esc(i.label)}</strong><br><span class="tiny dim">${esc(i.memo || '')}</span><br><span class="tiny dim mono id-inline">${esc(i.id)}</span></td>
        <td class="nowrap"><strong>${fmtPi(i.amountPi)}</strong>${i.settled ? '<br><span class="tiny dim">settled</span>' : ''}</td>
        <td class="mono col-id">${esc(i.id)}</td>
      </tr>`
    )
    .join('');
}

async function loadPublicBook() {
  try {
    const { invoices } = await api('/api/invoices');
    renderInvoices(invoices);
  } catch (err) {
    el.rows.innerHTML = `<tr><td colspan="3" class="dim small">${esc(err.message)}</td></tr>`;
  }
}

/* --------------------------------------------------------- owner ledger */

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
  if (!isOwner()) return;
  let s;
  try {
    s = await api('/api/merchant/summary');
  } catch (err) {
    // The session expired or the store changed hands: re-read the identity so the
    // ledger disappears instead of showing a stale copy with a dead poll loop.
    if (err.status === 401 || err.status === 403) {
      if (err.status === 401) session = null; // the session is gone; 403 just means not the owner
      await refreshIdentity();
      return;
    }
    throw err;
  }
  renderPayments(s.payments);
  renderEvents(s.events);
  el.kpiPaidPi.innerHTML = `${s.totals.paidPi}<small>Pi</small>`;
  el.kpiPaid.textContent = s.totals.paid;
  el.kpiBlocked.textContent = s.totals.blocked;
  el.kpiUnknown.textContent = s.totals.unknown;
}

/* ------------------------------------------------------------------- boot */

await loadPublicBook();

try {
  const me = await api('/api/me');
  session = me.user || null;
} catch {
  session = null;
}
if (!session && piBridgeLikely()) {
  // Inside Pi Browser / Pi Sandbox: start real Pi authentication immediately.
  await signIn();
}
await refreshIdentity();
await load().catch(() => {});
setInterval(() => load().catch(() => {}), 15000);

/* Live badge preview using the same embed script merchants would ship. The note
   follows what the embed actually drew — verified, withheld, or unavailable — so
   it can never claim a badge that is not on the page. */
const mount = document.getElementById('badge-mount');
const badgeNote = document.getElementById('badge-note');

const badgeWording = (state, payments) => {
  if (state === 'verified') {
    const n = Number(payments);
    if (n === 1) return tf('Rendered from 1 settled receipt on {invoice}.', { invoice: BADGE_INVOICE });
    if (n > 1) return tf('Rendered from {n} settled receipts on {invoice}.', { n, invoice: BADGE_INVOICE });
    return tf('Rendered from settled receipts on {invoice}.', { invoice: BADGE_INVOICE });
  }
  if (state === 'unverified') {
    return tf('Withheld: no settled receipt exists yet for {invoice}, so the badge renders nothing. Pay that invoice from Pay & Verify to turn it on.', { invoice: BADGE_INVOICE });
  }
  if (state === 'unavailable') {
    return 'The badge preview could not load here, so nothing is drawn. The snippet below still works in a storefront that can reach this server.';
  }
  return 'Loading the badge preview…';
};

const syncBadgeNote = () => {
  if (!badgeNote) return;
  badgeNote.textContent = mount
    ? badgeWording(mount.getAttribute('data-cg-badge'), mount.getAttribute('data-cg-payments'))
    : 'The badge preview could not load here, so nothing is drawn.';
};

if (mount) {
  syncBadgeNote();
  // The embed marks its host once its own request settles; those attributes are
  // the only trustworthy signal that a badge was really drawn.
  new MutationObserver(syncBadgeNote).observe(mount, {
    attributes: true,
    attributeFilter: ['data-cg-badge', 'data-cg-payments'],
  });
  const s = document.createElement('script');
  s.src = '/embed-badge.js';
  s.dataset.invoice = BADGE_INVOICE;
  s.dataset.target = 'badge-mount';
  document.body.appendChild(s);
}
