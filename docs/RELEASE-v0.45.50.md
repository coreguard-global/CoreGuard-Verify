# v0.45.50 — Sign-in gate can never freeze: 30s auth timeout, OAuth fallback on the card, dismiss (✕)

Owner report: the branded "Sign in with Pi" gate (shown before the
app shell) appeared stuck — tapping the button did nothing visible
and the page hung. Root causes found in code:

1. **Unbounded wait**: `signInWithPi` awaited `Pi.authenticate()`
   with no timeout. If a Pi Browser build's SDK never resolves (or
   resolves after the user has given up), the button stays on
   "Signing in…" forever and the gate traps the user.
2. **Hidden fallback**: the OAuth browser sign-in path existed on
   the page but **under** the full-screen gate, unreachable while
   the gate was up.
3. **No exit**: the gate had no close affordance, so a stuck SDK
   meant a stuck user.

Fixes, all fail-closed and honest:

- **30-second timeout** on `Pi.authenticate()` (`AUTH_TIMEOUT_MS`
  in `web/src/lib/session.ts`): a silent/hung SDK now rejects with
  a clear, retryable error ("Pi sign-in timed out after 30s — the
  Pi dialog did not answer. Tap again, or use…") instead of hanging.
  The beatific path is unchanged when Pi Browser answers normally.
- **OAuth fallback on the card**: when the server exposes an
  `oauthClientId`, the gate itself shows "Sign in with Pi
  (browser)" — navigating to accounts.pinet.com and returning to
  `/app.html` (state-checked, fragment scrubbed, as before).
  Unreachable-page-button problem gone.
- **Dismiss (✕)**: the gate is a welcome, never a wall — closing it
  reveals the underlying page, whose header sign-in control remains
  fully available. New `.signin-close` styling (44px touch target).
- Full Arabic translations for the new strings; the branded-gate
  guard in verify-all now also requires the browser button, the
  close affordance, and the timeout token.

Verification: `verify` 654/654 · `check:p5` 274/274 · `smoke`
156/156. The consent dialog itself remains Pi Browser's own (never
mimicked); if Pi Browser's SDK is broken on a given build, the user
now gets a timed, explained failure plus two working exits instead
of a frozen screen.
