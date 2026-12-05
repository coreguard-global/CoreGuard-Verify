/**
 * Offline PIAR/1 verifier.
 *
 * No network calls. The page imports only browser-safe modules; the Ed25519
 * primitive is pure JS so it works where WebCrypto Ed25519 is missing.
 */

import { decodeBundle, buildBundle, verifyBundle } from "../../packages/verify/src/bundle.js";

const PIN_KEY = "piar.pins.v1";
const HEX64 = /^[0-9a-f]{64}$/;

const $ = (sel) => document.querySelector(sel);

const state = {
  bundle: null,
  pins: loadPins(),
  lastResult: null,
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

function loadPins() {
  try {
    const raw = JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((k) => typeof k === "string" && HEX64.test(k)) : [];
  } catch {
    return [];
  }
}

function savePins() {
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(state.pins));
  } catch {
    // Private mode: pins live for this page view only.
  }
}

function addPin(key) {
  const normalized = String(key ?? "").trim().toLowerCase();
  if (!HEX64.test(normalized)) {
    toast("Issuer key must be 64 hex characters.", "error");
    return null;
  }
  if (!state.pins.includes(normalized)) {
    state.pins.push(normalized);
    savePins();
    renderPins();
  }
  return normalized;
}

function renderPins() {
  $("#pinCount").textContent = `${state.pins.length} pinned`;
  $("#pinList").innerHTML = state.pins.length
    ? state.pins
        .map(
          (key) => `<li><span class="wrap">${esc(key)}</span><button class="btn small ghost" data-remove="${key}" type="button">Remove</button></li>`
        )
        .join("")
    : `<li class="muted" style="border-style:dashed;justify-content:center">No keys pinned yet.</li>`;
}

function shortKey(key) {
  return key && key.length > 24 ? `${key.slice(0, 12)}…${key.slice(-10)}` : key ?? "—";
}

function parseInput(text) {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("paste a link, a #v1. fragment, or a bundle JSON object");
  try {
    return decodeBundle(trimmed);
  } catch {
    // Fall through to JSON.
  }
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error("input is neither a v1 link nor valid JSON");
  }
  if (parsed?.bundle) return parseInput(JSON.stringify(parsed.bundle));
  if (parsed?.receipt && parsed?.context) {
    return buildBundle({
      receipt: parsed.receipt,
      context: parsed.context,
      issuerPublicKey: parsed.issuerPublicKey,
    });
  }
  throw new Error("JSON must contain receipt and context (or be a full bundle)");
}

function contextView(bundle) {
  const ctx = bundle.context ?? {};
  const intent = ctx.intent;
  const rows = [`<dt>Network</dt><dd class="mono">${esc(ctx.network ?? "—")}</dd>`];
  if (intent) {
    rows.push(`<dt>Payment id</dt><dd class="mono wrap">${esc(intent.paymentId)}</dd>`);
    rows.push(`<dt>Amount</dt><dd><strong>${esc(intent.amount)}</strong> ${esc(intent.asset)}</dd>`);
    rows.push(`<dt>Destination</dt><dd class="mono wrap">${esc(intent.destination)}</dd>`);
    rows.push(`<dt>Memo</dt><dd>${intent.memo ? esc(intent.memo) : '<span class="muted">—</span>'}</dd>`);
    rows.push(`<dt>Binding</dt><dd>PAYMENT (policy observable)</dd>`);
  } else if (typeof ctx.xdr === "string") {
    rows.push(`<dt>XDR</dt><dd class="mono wrap">${esc(ctx.xdr.slice(0, 64))}${ctx.xdr.length > 64 ? "…" : ""}</dd>`);
    rows.push(`<dt>Binding</dt><dd>XDR (policy NOT observable)</dd>`);
  }
  if (bundle.issuerPublicKey) {
    rows.push(`<dt>Bundle issuer</dt><dd class="mono wrap">${esc(bundle.issuerPublicKey)}</dd>`);
  }
  $("#contextBody").innerHTML = `<dl class="kv">${rows.join("")}</dl>`;
}

function renderPending(bundle) {
  const key = bundle?.issuerPublicKey;
  if (key && !state.pins.includes(key)) {
    $("#pinNotice").classList.remove("hidden");
    $("#pinNoticeText").textContent = `This bundle was signed by ${shortKey(key)}. Pin it only if you trust that key from another channel.`;
  } else {
    $("#pinNotice").classList.add("hidden");
  }
}

function renderResult(result, bundle) {
  state.lastResult = result;
  const kind = result.decision === "PASS" ? "pass" : result.decision === "HOLD" ? "hold" : "block";
  $("#resultMeta").textContent = result.code ? result.code : "verified";
  const reasons = result.reasons?.length
    ? `<ul class="reasons">${result.reasons.map((r) => `<li><strong>${esc(r.code)}</strong> — ${esc(r.message)}</li>`).join("")}</ul>`
    : "";
  const enforcement = result.policyEnforcement
    ? `<p class="hint" style="margin-top:8px">Policy enforcement: <strong>${esc(result.policyEnforcement)}</strong> · execution proof: <strong>${esc(result.executionProof)}</strong></p>`
    : `<p class="hint" style="margin-top:8px">Execution proof: <strong>${esc(result.executionProof)}</strong></p>`;

  $("#resultBody").innerHTML = `
    <div class="verdict">
      <span class="pill ${kind}">${esc(result.decision)}</span>
      <span class="why">${result.code ? esc(result.code) : "all checks passed"}</span>
    </div>
    ${reasons}
    ${enforcement}
    <dl class="kv" style="margin-top:12px">
      <dt>Receipt id</dt><dd class="mono wrap">${esc(result.receiptId ?? "—")}</dd>
      <dt>Binding</dt><dd>${esc(result.bindingKind ?? "—")}</dd>
      <dt>Checked at</dt><dd class="mono">${esc(result.checkedAtSeconds ?? "—")}</dd>
    </dl>`;

  $("#checksCard").classList.remove("hidden");
  $("#checksMeta").textContent = `${result.checks.filter((c) => c.ok).length}/${result.checks.length} passed`;
  $("#checks").innerHTML = result.checks
    .map((c) => `<li class="${c.ok ? "ok" : "bad"}"><span>${c.ok ? "✓" : "✕"}</span><span><strong>${esc(c.id)}</strong>${c.detail ? ` — ${esc(c.detail)}` : ""}</span></li>`)
    .join("");

  if (bundle) {
    $("#receiptJsonWrap").classList.remove("hidden");
    $("#receiptJson").textContent = JSON.stringify(bundle.receipt, null, 2);
  }
  renderPending(bundle);
}

function verifyNow(bundle) {
  state.bundle = bundle;
  contextView(bundle);
  renderPending(bundle);

  const bundleKey = bundle?.issuerPublicKey;
  if (bundleKey && !state.pins.includes(bundleKey)) {
    $("#resultMeta").textContent = "issuer not pinned";
    $("#resultBody").innerHTML = `
      <div class="empty-state">
        <p><strong>Issuer key is not pinned.</strong></p>
        <p class="muted">Pin the key out of band, or use “Pin this key and verify” if you trust this bundle's key. A bundle cannot bootstrap its own trust.</p>
      </div>`;
    $("#checksCard").classList.add("hidden");
    $("#receiptJsonWrap").classList.add("hidden");
    return null;
  }

  const result = verifyBundle({
    bundle,
    trustedIssuerKeys: state.pins,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  renderResult(result, bundle);
  return result;
}

function verifyInput() {
  try {
    const bundle = parseInput($("#bundleInput").value);
    verifyNow(bundle);
  } catch (error) {
    $("#resultMeta").textContent = "input error";
    $("#resultBody").innerHTML = `<div class="empty-state"><p><strong>Cannot read the bundle.</strong></p><p class="muted">${esc(error.message)}</p></div>`;
    $("#checksCard").classList.add("hidden");
    toast(error.message, "error");
  }
}

function loadFromHash() {
  const hash = location.hash;
  if (hash.startsWith("#v1.")) {
    $("#bundleInput").value = hash;
    verifyInput();
  }
}

async function loadDemo() {
  try {
    const list = await fetch("/api/requests").then((r) => (r.ok ? r.json() : null));
    const authorized = list?.requests?.find((r) => r.receiptId);
    if (!authorized) {
      toast("Open the merchant demo, create and authorize a request first.", "error");
      return;
    }
    const data = await fetch(`/api/requests/${authorized.id}/link`).then((r) => (r.ok ? r.json() : null));
    if (!data?.link) {
      toast("Could not load the demo link.", "error");
      return;
    }
    const url = new URL(data.link, location.origin);
    $("#bundleInput").value = url.hash;
    verifyInput();
  } catch {
    toast("Demo API is not reachable from this page.", "error");
  }
}

$("#verifyBtn").addEventListener("click", verifyInput);
$("#demoBtn").addEventListener("click", loadDemo);
$("#pinBtn").addEventListener("click", () => {
  const key = addPin($("#pinInput").value);
  if (key) {
    $("#pinInput").value = "";
    toast("Issuer key pinned.", "ok");
    if (state.bundle) verifyNow(state.bundle);
  }
});
$("#pinInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter") $("#pinBtn").click();
});
$("#pinAndVerify").addEventListener("click", () => {
  const key = state.bundle?.issuerPublicKey;
  if (!key) return;
  addPin(key);
  toast("Issuer key pinned for this bundle.", "ok");
  verifyNow(state.bundle);
});
$("#pinList").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-remove]");
  if (!button) return;
  state.pins = state.pins.filter((k) => k !== button.dataset.remove);
  savePins();
  renderPins();
  if (state.bundle) verifyNow(state.bundle);
});
$("#copyReceipt").addEventListener("click", async () => {
  if (!state.bundle) return;
  await navigator.clipboard.writeText(JSON.stringify(state.bundle.receipt, null, 2));
  toast("Receipt JSON copied.", "ok");
});
window.addEventListener("hashchange", loadFromHash);

renderPins();
loadFromHash();
