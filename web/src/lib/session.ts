/* Session + config boot — the one sign-in path every page shares.
 *
 * Live server: ONLY a real Pi access token from Pi.authenticate() is sent to
 * POST /api/session, where the server verifies it against GET /v2/me. If the
 * SDK is missing or refuses (outside Pi Browser the SDK throws for the
 * payments scope), this throws a clear error and sends NOTHING.
 *
 * Sandbox server: the same real attempt runs first; only when no Pi bridge
 * answered do we fall back to the local sandbox identity, which the server
 * labels as unverified.
 */

import { api } from './api';
import type { PublicConfig, SessionUser } from './types';
import type { PiAuthResult } from './pi';
import './pi';

export async function loadConfig(): Promise<PublicConfig | null> {
  try {
    return await api<PublicConfig>('/api/config');
  } catch {
    return null;
  }
}

export interface SignInOptions {
  cfg: PublicConfig | null;
  scopes?: string[];
  onIncomplete?: (payment: unknown) => void;
  sandboxToken?: string;
}

export async function signInWithPi({
  cfg,
  scopes = ['username', 'payments'],
  onIncomplete,
  sandboxToken = 'sandbox.pioneer',
}: SignInOptions): Promise<SessionUser> {
  const live = cfg?.mode === 'live';
  let auth: PiAuthResult | null = null;
  let authError: unknown = null;

  const cg = window.CGPi;
  // Page shells without the static SDK tag: load it on demand first, so a
  // Pi Browser visit never fails with a misleading "unavailable here".
  if (cg && !cg.sdkLoaded?.()) {
    try {
      await cg.ensureSdk?.();
    } catch {
      /* fall through to the fail-closed branch below */
    }
  }
  if (cg?.sdkLoaded?.()) {
    cg.initForMode?.(cfg?.mode);
    try {
      // Timeout-bounded: a Pi Browser build that never answers must fail
      // closed with a clear, retryable error — never hang the gate.
      const AUTH_TIMEOUT_MS = 30000;
      auth = await Promise.race([
        cg.authenticate(scopes, onIncomplete),
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error('Pi sign-in timed out after 30s — the Pi dialog did not answer. Tap again, or use “Sign in with Pi (browser)” below the button.')), AUTH_TIMEOUT_MS),
        ),
      ]);
    } catch (err) {
      authError = err;
    }
  }

  if (!auth) {
    if (live) {
      const detail = authError instanceof Error ? authError.message : authError ? String(authError) : '';
      const err = new Error(
        detail
          ? `Pi sign-in failed: ${detail}`
          : 'Pi sign-in is unavailable here — open this app inside Pi Browser (or the Pi Sandbox) to sign in with Pi. No token was sent to the system.',
      ) as Error & { code?: string };
      err.code = 'PI_BROWSER_REQUIRED';
      throw err;
    }
    const res = await api<{ user: SessionUser }>('/api/session', {
      method: 'POST',
      body: { accessToken: sandboxToken },
    });
    return confirmSession(res.user, live);
  }

  const res = await api<{ user: SessionUser }>('/api/session', {
    method: 'POST',
    body: { accessToken: auth.accessToken },
  });
  try {
    window.dispatchEvent(new Event('cg-auth-changed'));
  } catch {
    /* older WebViews without Event dispatch — focus resync covers it */
  }
  const confirmed = await confirmSession(res.user, live);
  // The wallet_address scope (when the Pioneer granted it) names the wallet
  // half of the acknowledgment — carried client-side only, never deposited.
  const walletAddress = (auth.user as { wallet_address?: string } | undefined)?.wallet_address;
  return walletAddress ? { ...confirmed, walletAddress } : confirmed;
}

/** Confirm the browser kept the session cookie before claiming success. */
async function confirmSession(fallbackUser: SessionUser, live: boolean): Promise<SessionUser> {
  try {
    const me = await api<{ user: SessionUser | null }>('/api/me');
    if (me.user) return me.user;
  } catch {
    /* fall through to the explicit error below in live mode */
  }
  if (live) {
    const err = new Error(
      'Pi sign-in was verified, but this browser did not keep the session cookie (embedded Pi Browser context). Reopen the app inside Pi Browser / Pi Sandbox and try again.',
    ) as Error & { code?: string };
    err.code = 'PI_SESSION_NOT_STORED';
    throw err;
  }
  return fallbackUser;
}

const OAUTH_STATE_KEY = 'cg_oauth_state';
export const OAUTH_REDIRECT_PATH = '/app.html';

/**
 * Start Pi OAuth sign-in (Pi.signIn implicit flow). Works in ordinary
 * browsers too — it navigates to accounts.pinet.com and returns to
 * OAUTH_REDIRECT_PATH with the token in the URL fragment.
 */
export function startOAuthSignIn(clientId: string): void {
  const cg = window.CGPi;
  if (!cg?.sdkLoaded?.()) throw new Error('Pi SDK is not loaded on this page');
  const state = globalThis.crypto?.randomUUID?.() || Math.random().toString(16).slice(2);
  try {
    sessionStorage.setItem(OAUTH_STATE_KEY, state);
  } catch {
    /* private mode — state check will fail closed below */
  }
  cg.initForMode?.(undefined);
  cg.signInOAuth({
    clientId,
    redirectUri: `${location.origin}${OAUTH_REDIRECT_PATH}`,
    scopes: ['username', 'wallet_address'],
    state,
  });
}

/**
 * Handle the OAuth redirect back: verify the CSRF state, exchange the
 * fragment token for a server-verified session, then scrub the fragment
 * so the token never lingers in history. Returns the user or null.
 */
export async function handleOAuthRedirect(): Promise<SessionUser | null> {
  const hash = String(window.location.hash || '').slice(1);
  if (!hash.includes('access_token') && !hash.includes('error=')) return null;
  const params = new URLSearchParams(hash);
  const expected = (() => {
    try {
      return sessionStorage.getItem(OAUTH_STATE_KEY);
    } catch {
      return null;
    }
  })();
  try {
    sessionStorage.removeItem(OAUTH_STATE_KEY);
  } catch {
    /* ignore */
  }
  const scrub = () => {
    try {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {
      /* ignore */
    }
  };
  const returned = params.get('state');
  // A link with no state, or a tab with no stored state, never signs anyone in.
  if (!expected || !returned || returned !== expected) {
    scrub();
    const err = new Error('Pi sign-in state mismatch — refusing the returned token') as Error & { code?: string };
    err.code = 'OAUTH_STATE_MISMATCH';
    throw err;
  }
  const providerError = params.get('error');
  if (providerError) {
    scrub();
    const err = new Error(`Pi sign-in was not completed (${providerError})`) as Error & { code?: string };
    err.code = 'OAUTH_DENIED';
    throw err;
  }
  const accessToken = params.get('access_token');
  if (!accessToken) {
    scrub();
    return null;
  }
  const res = await api<{ user: SessionUser }>('/api/session', {
    method: 'POST',
    body: { accessToken },
  });
  scrub();
  return res.user;
}

/** True when this page load arrived through Pi Browser / Pi Sandbox. */
export function piBridgeLikely(): boolean {
  return Boolean(window.CGPi?.bridgeLikely?.());
}

export function initPiForMode(cfg: PublicConfig | null): void {
  window.CGPi?.initForMode?.(cfg?.mode);
}
