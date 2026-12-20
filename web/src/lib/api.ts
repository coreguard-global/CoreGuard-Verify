/* Shared browser helpers — no framework leakage; React components import these. */

import { tf } from './i18n';

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

/** Bounded retry for strictly idempotent payment calls (authorize / complete)
 *  so a transient mobile blip or 502/503/504 does not burn Pi Wallet's approval window. */
export async function apiRetry<T = Record<string, unknown>>(
  path: string,
  opts: { method?: string; body?: unknown } = {},
  attempts = 3,
): Promise<T> {
  let lastErr: unknown = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await api<T>(path, opts);
    } catch (err) {
      lastErr = err;
      const status = err instanceof ApiError ? err.status : 0;
      const transient = status === 0 || status === 408 || status === 409 || status === 429 || status >= 500;
      if (!transient || i === attempts - 1) throw err;
      await new Promise((r) => setTimeout(r, 350 * (i + 1)));
    }
  }
  throw lastErr;
}

export async function api<T = Record<string, unknown>>(
  path: string,
  opts: { method?: string; body?: unknown } = {},
): Promise<T> {
  const { method = 'GET', body } = opts;
  // Transparent retry on the server's optimistic-concurrency 409:
  // another instance wrote first and already reloaded — a fresh attempt
  // hundreds of ms later succeeds invisibly instead of surfacing as a
  // scary toast on sign-in/payment actions.
  let res: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    if (res.status !== 409 || attempt === 2) break;
    await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
  }
  if (!res) throw new Error('network request failed');
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; detail?: string };
    throw new ApiError(d.error || d.detail || `Request failed (${res.status})`, res.status, data);
  }
  return data as T;
}

export const fmtPi = (n: unknown): string =>
  `${Number(n) % 1 === 0 ? Number(n) : Number(n).toFixed(2)} Pi`;

export function shortId(id: unknown, head = 10, tail = 4): string {
  const s = String(id || '');
  return s.length <= head + tail + 1 ? s : `${s.slice(0, head)}…${s.slice(-tail)}`;
}

export function timeAgo(iso: string | undefined): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff)) return '';
  const s = Math.round(diff / 1000);
  if (s < 60) return tf('{n}s ago', { n: Math.max(s, 0) });
  if (m(s) < 60) return tf('{n}m ago', { n: m(s) });
  if (h(s) < 24) return tf('{n}h ago', { n: h(s) });
  return tf('{n}d ago', { n: d(s) });
}
const m = (s: number) => Math.floor(s / 60);
const h = (s: number) => Math.floor(s / 3600);
const d = (s: number) => Math.floor(s / 86400);

export function copyText(text: string): void {
  const done = () => toast('Copied to clipboard', 'ok');
  const failed = () => toast('Copy failed — select the text manually', 'error');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done, failed);
  } else {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy') ? done() : failed();
    } catch {
      failed();
    } finally {
      ta.remove();
    }
  }
}

/* Toasts ride a DOM event so any component can fire one and the single
   ToastHost in the layout renders the stack — same UX as the vanilla era. */
export interface ToastDetail {
  message: string;
  kind?: string;
}

export function toast(message: string, kind = ''): void {
  window.dispatchEvent(new CustomEvent<ToastDetail>('cg-toast', { detail: { message, kind } }));
}
