const $ = (sel) => document.querySelector(sel);

const state = {
  requests: [],
  health: null,
  detailId: null,
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);
}

function toast(message, kind = "") {
  const el = $("#toast");
  el.textContent = message;
  el.className = `toast show ${kind}`;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    el.className = "toast";
  }, 4200);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers ?? {}) },
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const error = new Error(data?.error ?? `request failed (${response.status})`);
    error.data = data;
    throw error;
  }
  return data;
}

function statusBadge(status) {
  const map = {
    CREATED: "badge",
    AUTHORIZED: "badge badge-info",
    VERIFIED: "badge badge-ok",
    HOLD: "badge badge-warn",
    BLOCKED: "badge badge-danger",
  };
  return `<span class="${map[status] ?? "badge"}">${esc(status)}</span>`;
}

function fmtTime(seconds) {
  if (!seconds) return "—";
  return new Date(seconds * 1000).toLocaleString();
}

function shortKey(key) {
  if (!key || key.length < 18) return key ?? "—";
  return `${key.slice(0, 10)}…${key.slice(-8)}`;
}

function renderHealth() {
  const h = state.health;
  if (!h) return;
  $("#networkBadge").textContent = h.networkLabel ?? h.network;
  $("#issuerAddress").textContent = h.issuerAddress;
  $("#issuerKey").textContent = h.issuerPublicKey;
  $("#merchantAddress").textContent = h.merchantAddress;
}

function renderQueue() {
  const body = $("#queue");
  $("#queueCount").textContent = `${state.requests.length} total`;
  if (state.requests.length === 0) {
    body.innerHTML = `<tr><td colspan="5" class="empty">No requests yet. Create one above.</td></tr>`;
    return;
  }
  body.innerHTML = state.requests
    .map((r) => {
      const actions = [];
      if (r.status === "CREATED") {
        actions.push(`<button class="btn small primary" data-action="authorize" data-id="${r.id}">Authorize</button>`);
      }
      if (r.receiptId) {
        actions.push(`<button class="btn small" data-action="receipt" data-id="${r.id}">Receipt</button>`);
        actions.push(`<button class="btn small" data-action="link" data-id="${r.id}">Copy link</button>`);
        actions.push(`<button class="btn small ghost" data-action="complete" data-id="${r.id}">Check tx</button>`);
      }
      return `
        <tr>
          <td class="muted">${esc(fmtTime(r.createdAt))}</td>
          <td><span class="amount">${esc(r.amount)}</span> <span class="muted">${esc(r.asset)}</span></td>
          <td>${r.memo ? esc(r.memo) : '<span class="muted">—</span>'}</td>
          <td>${statusBadge(r.status)}${r.execution ? `<div class="tx">${esc(shortKey(r.execution.txHash))}</div>` : ""}</td>
          <td class="right"><div class="actions">${actions.join("")}</div></td>
        </tr>`;
    })
    .join("");
}

async function refresh() {
  const data = await api("/api/requests");
  state.requests = data.requests;
  renderQueue();
}

async function createRequest(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const fd = new FormData(form);
  const payload = {
    amount: String(fd.get("amount") ?? "").trim(),
    memo: String(fd.get("memo") ?? "").trim(),
    ttlSeconds: Number(fd.get("ttlSeconds") ?? 600),
  };
  const destination = String(fd.get("destination") ?? "").trim();
  if (destination) payload.destination = destination;
  const amountMax = String(fd.get("amountMax") ?? "").trim();
  if (amountMax) payload.amountMax = amountMax;

  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    await api("/api/requests", { method: "POST", body: JSON.stringify(payload) });
    form.reset();
    form.querySelector('[name="ttlSeconds"]').value = "600";
    toast("Payment request created.", "ok");
    await refresh();
  } catch (error) {
    toast(error.message, "error");
  } finally {
    button.disabled = false;
  }
}

async function authorize(id) {
  try {
    const data = await api(`/api/requests/${id}/authorize`, { method: "POST", body: JSON.stringify({}) });
    toast("Receipt issued and signed.", "ok");
    await refresh();
    showDetail(id, data.link);
  } catch (error) {
    toast(error.message, "error");
  }
}

async function showReceipt(id) {
  try {
    const data = await api(`/api/requests/${id}/receipt`);
    showDetail(id, null, data.receipt);
  } catch (error) {
    toast(error.message, "error");
  }
}

async function copyLink(id) {
  try {
    const data = await api(`/api/requests/${id}/link`);
    const url = `${location.origin}${data.link}`;
    await navigator.clipboard.writeText(url);
    toast("Verification link copied.", "ok");
    showDetail(id, data.link);
  } catch (error) {
    toast(error.message, "error");
  }
}

async function checkTx(id) {
  const txHash = prompt("Paste the Pi transaction hash (64 hex characters):");
  if (!txHash) return;
  try {
    const data = await api(`/api/requests/${id}/complete`, {
      method: "POST",
      body: JSON.stringify({ txHash: txHash.trim() }),
    });
    renderVerdict(data.verification);
    await refresh();
    if (data.verification.decision === "PASS") toast("Execution verified on Horizon.", "ok");
    else if (data.verification.decision === "HOLD") toast("Ledger cannot confirm yet (HOLD).", "error");
    else toast(`Blocked: ${data.verification.code}`, "error");
  } catch (error) {
    toast(error.message, "error");
  }
}

function showDetail(id, link, receipt) {
  state.detailId = id;
  const request = state.requests.find((r) => r.id === id);
  const card = $("#detail");
  const body = $("#detailBody");
  card.classList.remove("hidden");

  const render = (rec) => {
    const linkHtml = link
      ? `<div class="callout info"><strong>Verify link</strong>
           <a href="${esc(link)}" target="_blank" rel="noreferrer">Open in the offline verifier</a>
           <div class="mono wrap" style="margin-top:6px">${esc(location.origin + link)}</div>
           <button class="btn small ghost" id="copyDetailLink" type="button" style="margin-top:8px">Copy link</button>
         </div>`
      : "";
    body.innerHTML = `
      ${linkHtml}
      <dl class="kv">
        <dt>Request</dt><dd class="mono">${esc(id)}</dd>
        <dt>Amount</dt><dd><span class="amount">${esc(request?.amount ?? "—")}</span> ${esc(request?.asset ?? "PI")}</dd>
        <dt>Memo</dt><dd>${request?.memo ? esc(request.memo) : '<span class="muted">—</span>'}</dd>
        <dt>Status</dt><dd>${statusBadge(request?.status ?? "AUTHORIZED")}</dd>
        <dt>Receipt id</dt><dd class="mono wrap">${esc(request?.receiptId ?? "—")}</dd>
      </dl>
      <pre class="code">${esc(JSON.stringify(rec, null, 2))}</pre>`;
    const copy = $("#copyDetailLink");
    if (copy && link) {
      copy.addEventListener("click", async () => {
        await navigator.clipboard.writeText(location.origin + link);
        toast("Verification link copied.", "ok");
      });
    }
  };

  if (receipt) {
    render(receipt);
  } else {
    body.innerHTML = `<p class="muted">Loading receipt…</p>`;
    api(`/api/requests/${id}/receipt`)
      .then((data) => render(data.receipt))
      .catch((error) => toast(error.message, "error"));
  }
}

function renderVerdict(result) {
  const card = $("#verdictCard");
  const body = $("#verdictBody");
  card.classList.remove("hidden");
  const kind = result.decision === "PASS" ? "pass" : result.decision === "HOLD" ? "hold" : "block";
  const checks = result.checks
    .map((c) => `<li class="${c.ok ? "ok" : "bad"}"><span>${c.ok ? "✓" : "✕"}</span><span>${esc(c.id)}${c.detail ? ` — ${esc(c.detail)}` : ""}</span></li>`)
    .join("");
  body.innerHTML = `
    <div class="verdict">
      <span class="pill ${kind}">${esc(result.decision)}</span>
      <span class="why">${result.code ? esc(result.code) : "receipt valid"} · proof: ${esc(result.executionProof)}</span>
    </div>
    <ul class="checklist">${checks}</ul>`;
}

$("#createForm").addEventListener("submit", createRequest);
$("#refresh").addEventListener("click", () => refresh().catch((e) => toast(e.message, "error")));
$("#closeDetail").addEventListener("click", () => $("#detail").classList.add("hidden"));
$("#copyIssuer").addEventListener("click", async () => {
  if (!state.health) return;
  await navigator.clipboard.writeText(state.health.issuerPublicKey);
  toast("Issuer key copied. Pin it in the verifier.", "ok");
});

$("#queue").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action, id } = button.dataset;
  if (action === "authorize") authorize(id);
  else if (action === "receipt") showReceipt(id);
  else if (action === "link") copyLink(id);
  else if (action === "complete") checkTx(id);
});

async function boot() {
  try {
    state.health = await api("/api/health");
    renderHealth();
    await refresh();
  } catch (error) {
    toast(`Cannot reach the demo API: ${error.message}`, "error");
  }
}

boot();
