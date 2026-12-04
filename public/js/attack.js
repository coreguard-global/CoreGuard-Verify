/* Attack lab: run one scenario, render the evidence. */

import { $, api, bootChrome, markActiveNav, pill, checksTable, receiptBlock, stamp, esc, toast, shortId } from './common.js';

markActiveNav();
await bootChrome();

const listEl = $('#scenario-list');
const bodyEl = $('#result-body');
const receiptEl = $('#result-receipt');
const laneEl = $('#result-lane');

let scenarios = [];

try {
  const data = await api('/api/attack/scenarios');
  scenarios = data.scenarios;
} catch (err) {
  listEl.innerHTML = `<div class="card"><p class="small" style="color:var(--block)">${esc(err.message)}</p></div>`;
}

listEl.innerHTML = scenarios
  .map(
    (s) => `<button class="scenario" data-id="${esc(s.id)}">
      <span class="tag">${esc(s.tag)}</span>
      <h3>${esc(s.title)}</h3>
      <span class="tiny dim">${esc(s.stage === 'authorization' ? 'refused before the wallet opens' : 'refused during execution')}</span>
      <span class="flex-between mt-8">
        ${pill(s.expected)}
        <span class="tiny" style="color:var(--orange-hi)">run →</span>
      </span>
    </button>`
  )
  .join('');

listEl.querySelectorAll('.scenario').forEach((btn) => {
  btn.addEventListener('click', () => run(btn.dataset.id, btn));
});

async function run(id, btn) {
  listEl.querySelectorAll('.scenario').forEach((b) => (b.style.opacity = b === btn ? '1' : '0.55'));
  btn.style.opacity = '1';
  bodyEl.innerHTML = '<p class="small muted">Running the attempt against the policy engine…</p>';
  try {
    const r = await api(`/api/attack/${encodeURIComponent(id)}`, { method: 'POST' });
    render(r);
    toast(`${r.verdict} — ${r.title}`, r.verdict === 'ALLOW' ? 'ok' : '');
  } catch (err) {
    toast(err.message || 'Attack run failed', 'error');
    bodyEl.innerHTML = `<p class="small" style="color:var(--block)">${esc(err.message)}</p>`;
  } finally {
    listEl.querySelectorAll('.scenario').forEach((b) => (b.style.opacity = '1'));
  }
}

function render(r) {
  laneEl.textContent = `${r.lane} · funds moved: none`;

  bodyEl.innerHTML = `
    <div class="flex-between mb-14 flex-wrap">
      ${stamp(r.verdict)}
      <div class="kpi" style="align-items:flex-end">
        <span class="label">Attempt</span>
        <span class="value" style="font-size:15px">${esc(r.title)}</span>
      </div>
    </div>

    <p class="small mb-14"><strong>Verdict:</strong> <span class="muted">${esc(r.reason)}</span></p>
    <p class="tiny dim mb-14 mono">expected ${esc(r.expected)} · received ${esc(r.verdict)} ${r.expected === r.verdict ? '✓' : '✗'}</p>

    <div class="card" style="padding:14px;background:rgba(255,194,75,.04);border-color:rgba(255,194,75,.22)">
      <div class="tiny mono dim" style="letter-spacing:.1em">WITHOUT THIS LAYER</div>
      <p class="small mt-8" style="color:#ffe0a3">${esc(r.naive)}</p>
    </div>

    <div class="card-hd mt-22"><h3>Checks</h3><span class="tiny dim mono">${r.checks.filter((c) => c.pass).length}/${r.checks.length} passed</span></div>
    ${checksTable(r.checks)}

    <div class="card-hd mt-22"><h3>Why it matters</h3></div>
    <p class="small muted">${esc(r.explain)}</p>
  `;

  receiptEl.innerHTML = `${receiptBlock(r.receipt)}
    <div class="flex-between mt-14 flex-wrap">
      <a class="tiny" href="/verify.html?id=${encodeURIComponent(r.receipt.receiptId)}">verify this receipt independently →</a>
      <span class="tiny dim mono">${esc(shortId(r.receipt.receiptId, 14, 5))}</span>
    </div>`;
}
