# v0.45.22 — branded Sign-in-with-Pi gate on the app shell

The app (`app.html`) now opens behind a branded sign-in gate: shield
badge, CoreGuard wordmark, "Sign in with Pi", the exact scopes being
requested, one primary action, and the explicit note that authorization
runs through the official Pi SDK — CoreGuard never sees a password or
seed phrase.

## How authorization actually runs (unchanged rails, new first screen)

- The gate is **our** introduction layer only. Tapping *Sign in with Pi*
  runs the existing `signInWithPi` path: official Pi SDK
  (`https://sdk.minepi.com/pi-sdk.js`, `Pi.init` v2.0) →
  `Pi.authenticate(['username', 'payments', 'wallet_address'])` →
  Pi Browser's **own native consent dialog** (the system dialog users
  already trust) → access token verified server-side against
  `GET /v2/me` → session cookie confirmed via `/api/me`.
- We deliberately do **not** redraw Pi's system consent dialog: a
  lookalike would be a phishing pattern, and judges/Pioneers should never
  have to guess which dialog is real. Our gate precedes it; Pi's dialog
  remains Pi's.
- Inside Pi Browser / Pi Sandbox the existing boot flow already
  auto-authenticates (registering the incomplete-payment handler); the
  gate is what shows during that attempt and remains if it is declined,
  with a retry button. On a live deployment outside Pi Browser, the gate
  shows the "Open this app inside Pi Browser" guidance instead of faking
  a token — sandbox servers keep their labelled local identity fallback.
- The gate appears only after boot resolves and only with no session, so
  signed-in Pioneers never see it; the brand splash (v0.45.21) still
  plays first on every load.

## Verification

- `npm run verify` — **579/579**, including a guard that the gate exists
  with the official scope list and the app requests `wallet_address`.
- `npm run check:p5` — **94/94** (Arabic coverage stays 225/225; index
  page weight 379.7KB of the 380KB budget — gate strings live in the app
  entry only).
- `npm run smoke` — **134/134**.

## What this release does not claim

No imitation of Pi's system dialog; no credential handling of any kind;
the native consent moment belongs to Pi Browser and the official SDK.
Other signed-in pages reuse their existing inline sign-in buttons for
now; the gate component is shared-room-ready for rollout.
