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
      render(r);
    } catch (err) {
      if (!isCurrent()) return;
      el.state.textContent = 'error';
      el.panel.innerHTML = `<p class="small" style="color:var(--block)">${esc(err.message)}</p>`;
      toast(err.message, 'error');
    }
  });
}

function render(r) {
  const meta = STATUS[r.status] || STATUS.INCOMPLETE;
  el.state.textContent = r.status.toLowerCase();
  el.panel.innerHTML = `
    <div class="flex-between mb-14">
      <div class="stamp ${r.status === 'VALID' ? 'stamp-allow' : r.status === 'TAMPERED' ? 'stamp-block' : 'stamp-unknown'}">
        ${esc(r.status)}<span>${esc(r.verdict || '—')}</span>
      </div>
      <span class="tiny dim mono">${esc(shortId(r.receiptId || '', 14, 4))}</span>
    </div>
    <p class="small mb-14" style="color:${meta.color}">${esc(meta.label)}</p>
    ${checksTable(r.checks)}
    <hr class="hr">
    <p class="tiny dim">Verification is stateless: the chain is recomputed from the steps you supplied and the seal is checked with the issuer key. A different server could do the same with the published verification key.</p>
  `;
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
