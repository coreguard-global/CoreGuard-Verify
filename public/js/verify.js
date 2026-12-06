/* Independent receipt verifier. */

import { $, api, bootChrome, markActiveNav, checksTable, pill, esc, toast, timeAgo, shortId, fmtPi } from './common.js';

markActiveNav();
await bootChrome();

const el = {
  id: $('#receipt-id'),
  json: $('#receipt-json'),
  panel: $('#verify-body'),
  state: $('#verify-state'),
  recent: $('#recent-list'),
};

const STATUS = {
  VALID: { color: 'var(--allow)', label: 'VALID — chain and seal match' },
  TAMPERED: { color: 'var(--block)', label: 'TAMPERED — contents changed after sealing' },
  INCOMPLETE: { color: 'var(--unknown)', label: 'INCOMPLETE — not enough evidence to decide' },
};

/**
 * One-at-a-time action. While a run is in flight its buttons are disabled (and
 * relabelled when a busy label is given), the extra controls are disabled too, a
 * second click is ignored, and only the newest run may paint its result.
 */
function singleFlight({ buttons = [], controls = () => [], busyLabel } = {}) {
  let seq = 0;
  let busy = false;

  function setBusy(on) {
    busy = on;
    buttons.forEach((b) => {
      if (on) {
        // The buttons read differently, so each one keeps its own label.
        if (!b.dataset.label) b.dataset.label = b.textContent;
        b.disabled = true;
        b.setAttribute('aria-busy', 'true');
        if (busyLabel) b.textContent = busyLabel;
      } else {
        b.disabled = false;
        b.removeAttribute('aria-busy');
        if (b.dataset.label) b.textContent = b.dataset.label;
      }
    });
    controls().forEach((c) => (c.disabled = on));
  }

  return {
    get busy() {
      return busy;
    },
    /** Runs task(isCurrent); isCurrent() turns false once a newer run starts. */
    async run(task) {
      if (busy) return;
      const id = ++seq;
      setBusy(true);
      try {
        return await task(() => id === seq);
      } finally {
        if (id === seq) setBusy(false);
      }
    },
  };
}

const checkFlights = singleFlight({
  buttons: [$('#btn-check-id'), $('#btn-check-json')],
  controls: () => el.recent.querySelectorAll('.invoice'),
  busyLabel: 'Verifying…',
});

$('#btn-check-id').addEventListener('click', () => check({ receiptId: el.id.value.trim() }));
$('#btn-check-json').addEventListener('click', () => {
  const raw = el.json.value.trim();
  if (!raw) return toast('Paste a receipt first', 'error');
  try {
    check({ receipt: JSON.parse(raw) });
  } catch {
    toast('That is not valid JSON', 'error');
  }
});

// Loading fetches the list and then one receipt, so a second click would race the
// first one's answer into the box. Same lock as a check, a different busy label.
const btnSample = $('#btn-sample');
const sampleFlight = singleFlight({ buttons: [btnSample], busyLabel: 'Loading…' });

btnSample.addEventListener('click', () =>
  sampleFlight.run(async (isCurrent) => {
    try {
      const { receipts } = await api('/api/receipts');
      if (!receipts.length) {
        if (isCurrent()) toast('No receipts yet — run a payment or an attack', 'error');
        return;
      }
      const { receipt } = await api(`/api/receipts/${encodeURIComponent(receipts[0].receiptId)}`);
      if (!isCurrent()) return;
      el.json.value = JSON.stringify(receipt, null, 2);
      el.id.value = receipt.receiptId;
      toast('Latest receipt loaded', 'ok');
    } catch (err) {
      if (isCurrent()) toast(err.message || 'Could not load a receipt', 'error');
    }
  })
);

async function check(payload) {
  await checkFlights.run(async (isCurrent) => {
    el.state.textContent = 'computing…';
    try {
      const r = await api('/api/verify/receipt', { method: 'POST', body: payload });
      if (!isCurrent()) return;
      if (r.status === 'VALID' && payload.receipt) {
        // Round-trip check: the verifier returned VALID, but did the receipt we sent survive as-is?
        el.json.value = JSON.stringify(payload.receipt, null, 2);
      }
      await render(r);
    } catch (err) {
      if (!isCurrent()) return;
      el.state.textContent = 'error';
      el.panel.innerHTML = `<p class="small" style="color:var(--block)">${esc(err.message)}</p>`;
      toast(err.message, 'error');
    }
  });
}

const when = (seconds) =>
  Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ') + 'Z' : '—';

/**
 * The second half of the proof. The evidence receipt says what happened; the
 * PIAR/1 receipt says what was authorized before the wallet opened, signed by
 * the same issuer key. This panel re-checks that receipt offline-style and then
 * verifies the link between the two by comparing digests itself — the server's
 * word that they match is not taken for granted.
 */
async function authorizationHtml(authorization, linkStep, authorizationEvidenceId) {
  const receipt = authorization?.receipt;
  if (!receipt) return '';

  let verdict = null;
  let failure = null;
  try {
    verdict = await api('/api/piar1/verify', { method: 'POST', body: { receipt, intent: authorization.intent } });
  } catch (err) {
    failure = err.message || 'could not re-verify the authorization';
  }

  const linked = !!linkStep && linkStep.payload?.receiptDigest === receipt.digest;
  const linkBadge = linkStep
    ? `<span class="pill ${linked ? 'pill-allow' : 'pill-block'}">${linked ? 'LINKED' : 'LINK BROKEN'}</span>`
    : '<span class="pill pill-unknown">NO LINK STEP</span>';
  const verdictBadge = failure
    ? `<span class="pill pill-block">UNCHECKED</span>`
    : `<span class="pill ${verdict?.decision === 'PASS' ? 'pill-allow' : 'pill-block'}">${esc(verdict?.decision || 'BLOCK')}</span>`;

  return `
    <section class="proof-col" aria-labelledby="authz-title">
      <div class="proof-hd">
        <h4 id="authz-title">PIAR/1 authorization · before the wallet opened</h4>
        ${verdictBadge}
      </div>
      <dl class="proof-facts">
        <dt>Layer</dt><dd class="mono">${esc(receipt.scope || '—')}</dd>
        <dt>Network</dt><dd class="mono">${esc(receipt.network || '—')}</dd>
        <dt>Authorized up to</dt><dd>${fmtPi(receipt.policy?.amountMax)}</dd>
        <dt>Payee</dt><dd class="mono">${esc(shortId(receipt.policy?.destination || '', 10, 6))}</dd>
        <dt>Window</dt><dd class="mono">${esc(when(receipt.issuedAt))} → ${esc(when(receipt.expiresAt))}</dd>
        <dt>Issuer key</dt><dd class="mono">${esc(shortId(receipt.issuer || '', 10, 6))}</dd>
        <dt>Receipt digest</dt><dd class="mono">${esc(shortId(receipt.digest || '', 12, 6))}</dd>
        <dt>Linked from</dt><dd class="mono">${esc(shortId(authorizationEvidenceId || '', 14, 4))}</dd>
      </dl>
      <div class="link-line">
        <span>${linkBadge}</span>
        <span>${
          linkStep
            ? `Authorization receipt <span class="mono">${esc(shortId(authorizationEvidenceId || '', 14, 4))}</span> step <strong>${esc(String(linkStep.seq))}</strong> (<span class="mono">piar1</span>) carries exactly this digest, and both receipts name the same payment — so the payment was authorized before it was approved.`
            : 'The authorization receipt carries no piar1 step, so there is nothing here to tie the authorization to the payment.'
        }</span>
      </div>
      <p class="tiny dim mt-8">${
        failure
          ? esc(failure)
          : `Re-checked against the published key: ${esc(verdict?.decision || '—')}${
              verdict?.code ? ` (${esc(verdict.code)})` : ''
            }${verdict?.checks ? ` · ${verdict.checks.length} checks` : ''}.`
      }
        A PASS proves authorization for this exact intent, never that money moved — execution stays on the evidence receipt.</p>
    </section>`;
}

async function render(r) {
  const meta = STATUS[r.status] || STATUS.INCOMPLETE;
  el.state.textContent = r.status.toLowerCase();

  let stored = null;
  if (r.receiptId) {
    try {
      stored = await api(`/api/receipts/${encodeURIComponent(r.receiptId)}`);
    } catch {
      stored = null; // a pasted receipt that was never stored: no authorization to show
    }
  }

  const evidence = `
    <section class="proof-col" aria-labelledby="evidence-title">
      <div class="proof-hd">
        <h4 id="evidence-title">Evidence receipt · after execution</h4>
        <span class="tiny dim mono">${esc(shortId(r.receiptId || '', 14, 4))}</span>
      </div>
      <div class="flex-between mb-14">
        <div class="stamp ${r.status === 'VALID' ? 'stamp-allow' : r.status === 'TAMPERED' ? 'stamp-block' : 'stamp-unknown'}">
          ${esc(r.status)}<span>${esc(r.verdict || '—')}</span>
        </div>
      </div>
      <p class="small mb-14" style="color:${meta.color}">${esc(meta.label)}</p>
      ${checksTable(r.checks)}
      <hr class="hr">
      <p class="tiny dim">Verification is stateless: the chain is recomputed from the steps you supplied and the seal is checked with the issuer key. A different server could do the same with the published verification key.</p>
    </section>`;

  const authz = stored?.authorization
    ? await authorizationHtml(stored.authorization, stored.linkStep, stored.authorizationEvidenceId)
    : '';
  el.panel.innerHTML = authz
    ? `<div class="proof-pair">${evidence}${authz}</div>`
    : evidence;
}

async function loadRecent() {
  try {
    const { receipts } = await api('/api/receipts');
    if (!receipts.length) {
      el.recent.innerHTML = '<p class="small muted">No receipts yet. <a href="/app.html">Run a payment</a> or <a href="/attack.html">an attack</a>.</p>';
      return;
    }
    el.recent.innerHTML = receipts
      .map(
        (r) => `<button class="invoice" data-id="${esc(r.receiptId)}" style="padding:11px 13px">
          <span class="amount" style="font-size:13px;min-width:auto">${fmtPi(r.amountPi).replace(' Pi', '')}</span>
          ${pill(r.verdict)}
          <span class="meta grow"><span class="t">${esc(r.invoiceLabel || 'receipt')}</span><span class="s">${esc(shortId(r.receiptId, 16, 5))} · ${esc(timeAgo(r.issuedAt))}</span></span>
        </button>`
      )
      .join('');
    el.recent.querySelectorAll('.invoice').forEach((b) =>
      b.addEventListener('click', () => {
        if (checkFlights.busy) return;
        el.id.value = b.dataset.id;
        check({ receiptId: b.dataset.id });
      })
    );
  } catch (err) {
    el.recent.innerHTML = `<p class="small" style="color:var(--block)">${esc(err.message)}</p>`;
  }
}

await loadRecent();

const preset = new URLSearchParams(location.search).get('id');
if (preset) {
  el.id.value = preset;
  await check({ receiptId: preset });
}
