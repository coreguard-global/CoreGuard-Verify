/* Shared browser helpers — no framework, no build step. */

import { tf } from './i18n.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error((data && (data.error || data.detail)) || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const fmtPi = (n) => `${Number(n) % 1 === 0 ? Number(n) : Number(n).toFixed(2)} Pi`;

export function shortId(id, head = 10, tail = 4) {
  const s = String(id || '');
  return s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`;
}

export function timeAgo(iso) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff)) return '';
  const s = Math.round(diff / 1000);
  if (s < 60) return tf('{n}s ago', { n: Math.max(s, 0) });
  const m = Math.round(s / 60);
  if (m < 60) return tf('{n}m ago', { n: m });
  const h = Math.round(m / 60);
  if (h < 24) return tf('{n}h ago', { n: h });
  return tf('{n}d ago', { n: Math.round(h / 24) });
}

export function pill(verdict) {
  const v = String(verdict || '').toUpperCase();
  const cls = v === 'ALLOW' || v === 'PAID' ? 'pill-allow' : v === 'BLOCK' ? 'pill-block' : v === 'UNKNOWN' ? 'pill-unknown' : 'pill-neutral';
  return `<span class="pill ${cls}">${esc(v || '—')}</span>`;
}

export function stamp(verdict) {
  const v = String(verdict || '').toUpperCase();
  const cls = v === 'ALLOW' ? 'stamp-allow' : v === 'BLOCK' ? 'stamp-block' : 'stamp-unknown';
  const label = v === 'ALLOW' ? 'VERIFIED' : v;
  const sub = v === 'ALLOW' ? 'payment matches authorization' : v === 'BLOCK' ? 'refused · evidence kept' : 'not proven · never success';
  return `<div class="stamp ${cls}">${esc(label)}<span>${esc(sub)}</span></div>`;
}

export function checksTable(checks = []) {
  if (!checks.length) return '<p class="tiny dim">no checks recorded</p>';
  return `<div class="checks">${checks
    .map(
      (c) => `<div class="check-row">
        <span class="mark ${c.pass ? 'pass' : 'fail'}">${c.pass ? '✓' : '✕'}</span>
        <span>${esc(c.label)}</span>
        <span class="detail">${esc(c.detail || '')}</span>
      </div>`
    )
    .join('')}</div>`;
}

export function receiptLine(key, value, cls = '') {
  return `<div><span class="k">${esc(key)}</span> <span class="v ${cls}">${esc(value)}</span></div>`;
}

export function receiptBlock(receipt) {
  if (!receipt) return '<p class="tiny dim">no receipt yet</p>';
  const steps = receipt.steps || [];
  return `<div class="receipt">
    ${receiptLine('receipt   ', receipt.receiptId)}
    ${receiptLine('schema    ', receipt.schemaVersion)}
    ${receiptLine('network   ', `${receipt.network} · ${receipt.mode}`)}
    ${receiptLine('invoice   ', `${receipt.subject?.invoiceLabel} (${fmtPi(receipt.subject?.amountPi)})`)}
    ${receiptLine('payment   ', receipt.subject?.paymentId || '—')}
    ${receiptLine('uid       ', receipt.subject?.uid || '—')}
    <div class="hr" style="margin:10px 0"></div>
    ${steps
      .map(
        (s) =>
          `<div><span class="k">${String(s.seq).padStart(2, '0')} ${esc(s.kind)}</span> <span class="v">${
            s.payload?.verdict ? `<span class="${s.payload.verdict === 'ALLOW' ? 'ok' : s.payload.verdict === 'BLOCK' ? 'no' : 'un'}">${esc(s.payload.verdict)}</span>` : ''
          }${s.payload?.txid ? ' · ' + esc(shortId(s.payload.txid, 12, 6)) : ''}</span></div>`
      )
      .join('')}
    <div class="hr" style="margin:10px 0"></div>
    ${receiptLine('chainHead ', shortId(receipt.chainHead, 18, 10))}
    ${receiptLine('signature ', shortId(receipt.signature, 18, 10))}
    ${receiptLine('verdict   ', receipt.verdict, receipt.verdict === 'ALLOW' ? 'ok' : receipt.verdict === 'BLOCK' ? 'no' : 'un')}
  </div>`;
}

export function toast(message, kind = '') {
  let host = document.getElementById('toast-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toast-host';
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  host.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard', 'ok');
  } catch {
    toast('Copy failed — select the text manually', 'error');
  }
}

/**
 * The one sign-in path every page shares.
 *
 * Live server: ONLY a real Pi access token from Pi.authenticate() is sent to
 * POST /api/session, where the server verifies it against GET /v2/me. If the
 * SDK is missing, not initialized, or refuses (outside Pi Browser the SDK
 * throws for the payments scope), this throws a clear error and sends
 * NOTHING — a fabricated sandbox token would only fail verification on a
 * live server and would mislabel the user as signed in locally.
 *
 * Sandbox server (no Pi credentials configured, local demo lane): the same
 * real attempt runs first; only when no Pi bridge answered do we fall back
 * to the local sandbox identity, which the server labels as unverified.
 *
 * @returns {Promise<object>} the verified session user {uid, username, ...}
 */
export async function signInWithPi({ cfg, scopes = ['username', 'payments'], onIncomplete, sandboxToken = 'sandbox.pioneer' } = {}) {
  const live = cfg?.mode === 'live';
  let auth = null;
  let authError = null;
  if (window.CGPi?.sdkLoaded?.()) {
    window.CGPi.initForMode?.(cfg?.mode);
    try {
      auth = await window.CGPi.authenticate(scopes, onIncomplete);
    } catch (err) {
      authError = err;
    }
  }
  let res;
  if (!auth) {
    if (live) {
      const err = new Error(
        authError
          ? `Pi sign-in failed: ${authError.message || authError}`
          : 'Pi sign-in is unavailable here — open this app inside Pi Browser (or the Pi Sandbox) to sign in with Pi. No token was sent to the server.'
      );
      err.code = 'PI_BROWSER_REQUIRED';
      throw err;
    }
    res = await api('/api/session', { method: 'POST', body: { accessToken: sandboxToken } });
  } else {
    res = await api('/api/session', { method: 'POST', body: { accessToken: auth.accessToken } });
  }
  // Confirm the browser actually kept the session cookie before declaring
  // success. In embedded Pi Browser contexts a cookie can be dropped, which
  // otherwise surfaces later as a confusing "session required" on payment.
  try {
    const me = await api('/api/me');
    if (me.user) return me.user;
  } catch {
    /* fall through to the explicit error below in live mode */
  }
  if (live) {
    const err = new Error(
      'Pi sign-in was verified, but this browser did not keep the session cookie (embedded Pi Browser context). Reopen the app inside Pi Browser / Pi Sandbox and try again.'
    );
    err.code = 'PI_SESSION_NOT_STORED';
    throw err;
  }
  return res.user;
}

/** True when this page load arrived through Pi Browser / Pi Sandbox and Pi auth should start immediately. */
export function piBridgeLikely() {
  return Boolean(window.CGPi?.bridgeLikely?.());
}

export async function bootChrome() {
  try {
    const cfg = await api('/api/config');
    const chip = document.querySelector('[data-mode-chip]');
    if (chip) {
      chip.textContent = `${cfg.mode} · ${cfg.network}`;
      chip.classList.add(cfg.mode === 'live' ? 'live' : 'sandbox');
      chip.title =
        cfg.mode === 'live'
          ? 'Live Pi Platform API credentials detected — Server API Key stays on the server.'
          : 'Sandbox: deterministic local Pi ledger. No real Pi moves, no credentials in the repo.';
    }
    document.querySelectorAll('[data-mode-text]').forEach((el) => {
      el.textContent = cfg.mode.toUpperCase();
    });
    return cfg;
  } catch {
    return null;
  }
}

export function markActiveNav() {
  const here = location.pathname === '/' ? '/' : location.pathname.replace(/\/$/, '');
  document.querySelectorAll('.nav-links a').forEach((a) => {
    const href = a.getAttribute('href');
    if (href === here || (href !== '/' && here.startsWith(href))) {
      a.classList.add('active');
      // Screen readers get the same information as the orange highlight.
      a.setAttribute('aria-current', 'page');
    }
  });
}

export function footer() {
  return `© 2026 CoreGuard Global · MIT code · Protected brand`;
}
