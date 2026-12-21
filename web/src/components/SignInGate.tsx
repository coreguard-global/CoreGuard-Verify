/* Branded sign-in gate for the app shell.
 *
 * Shown before anything interactive when there is no session yet: our
 * shield and wordmark first, the exact scopes we are about to request,
 * and one primary action. Tapping it runs the existing signInWithPi path,
 * which calls the OFFICIAL Pi SDK (Pi.init v2.0 + Pi.authenticate) — the
 * consent dialog users then see is Pi Browser's own system dialog, never
 * a lookalike drawn by this app.
 *
 * Anti-freeze guarantees (the gate must never trap the user):
 *  - the primary action is timeout-bounded in signInWithPi — a silent or
 *    hung SDK can never leave the button spinning forever;
 *  - a secondary OAuth path (browser sign-in via accounts.pinet.com,
 *    returns to /app.html) is offered right on the card whenever the
 *    server exposes an oauth client id;
 *  - a visible close (✕) dismisses the gate to the underlying page —
 *    the header sign-in control stays available there. The gate is a
 *    welcome, never a wall.
 */

import React from 'react';

export default function SignInGate({
  signingIn,
  showBrowserHint,
  showOAuthOption,
  onSignIn,
  onOAuthSignIn,
  onDismiss,
}: {
  signingIn: boolean;
  showBrowserHint: boolean;
  showOAuthOption?: boolean;
  onSignIn: () => void;
  onOAuthSignIn?: () => void;
  onDismiss?: () => void;
}) {
  return (
    <div className="signin-gate" role="dialog" aria-modal="true" aria-labelledby="signin-gate-title">
      <div className="signin-card">
        {onDismiss && (
          <button type="button" className="signin-close" aria-label="Close sign-in" onClick={onDismiss}>
            ✕
          </button>
        )}
        <img className="signin-logo" src="/assets/brand/cg-logo.svg" alt="" width={64} height={64} />
        <div className="signin-word">
          Core<span>Guard</span>
        </div>
        <h2 id="signin-gate-title" className="signin-title">
          Sign in with Pi
        </h2>
        <p className="small muted">CoreGuard is requesting to sign you in with Pi:</p>
        <ul className="signin-scopes">
          <li>Auth: Authenticate you on this app with your Pi account</li>
          <li>Username: Your Pi username</li>
          <li>Wallet address: Your wallet address</li>
        </ul>
        <button type="button" className="btn btn-primary btn-lg signin-btn" disabled={signingIn} onClick={onSignIn}>
          {signingIn ? 'Signing in…' : 'Sign in with Pi'}
        </button>
        {showOAuthOption && onOAuthSignIn && (
          <button type="button" className="btn btn-ghost btn-sm signin-btn" disabled={signingIn} onClick={onOAuthSignIn}>
            Sign in with Pi (browser)
          </button>
        )}
        {showBrowserHint && <p className="small muted">Open this app inside Pi Browser to continue securely with Pi.</p>}
        <p className="tiny dim">
          Authorization runs through the official Pi SDK inside Pi Browser. CoreGuard never sees your password or
          seed phrase.
        </p>
      </div>
    </div>
  );
}
