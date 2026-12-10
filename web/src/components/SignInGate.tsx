/* Branded sign-in gate for the app shell.
 *
 * Shown before anything interactive when there is no session yet: our
 * shield and wordmark first, the exact scopes we are about to request,
 * and one primary action. Tapping it runs the existing signInWithPi path,
 * which calls the OFFICIAL Pi SDK (Pi.init v2.0 + Pi.authenticate) — the
 * consent dialog users then see is Pi Browser's own system dialog, never
 * a lookalike drawn by this app.
 */

import React from 'react';

export default function SignInGate({
  signingIn,
  showBrowserHint,
  onSignIn,
}: {
  signingIn: boolean;
  showBrowserHint: boolean;
  onSignIn: () => void;
}) {
  return (
    <div className="signin-gate" role="dialog" aria-modal="true" aria-labelledby="signin-gate-title">
      <div className="signin-card">
        <img className="signin-logo" src="/assets/brand/shield.png" alt="" width={64} height={64} />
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
        {showBrowserHint && <p className="small muted">Open this app inside Pi Browser to continue securely with Pi.</p>}
        <p className="tiny dim">
          Authorization runs through the official Pi SDK inside Pi Browser. CoreGuard never sees your password or
          seed phrase.
        </p>
      </div>
    </div>
  );
}
