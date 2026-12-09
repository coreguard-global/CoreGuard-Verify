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
  if (cg?.sdkLoaded?.()) {
    cg.initForMode?.(cfg?.mode);
    try {
      auth = await cg.authenticate(scopes, onIncomplete);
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
          : 'Pi sign-in is unavailable here — open this app inside Pi Browser (or the Pi Sandbox) to sign in with Pi. No token was sent to the server.',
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

/** True when this page load arrived through Pi Browser / Pi Sandbox. */
export function piBridgeLikely(): boolean {
  return Boolean(window.CGPi?.bridgeLikely?.());
}

export function initPiForMode(cfg: PublicConfig | null): void {
  window.CGPi?.initForMode?.(cfg?.mode);
}
