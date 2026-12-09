# CoreGuard Verify v0.45.0 — release notes

**Real value is sustainable daily use — not in the price.**
**القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر**

Testnet prototype. No lending by CoreGuard, no custodial wallet, no
guaranteed repayment, no interest imposed by the platform, no mainnet /
partnership / funding claims. `VERIFIED ≠ SAFE`.

## Pi OAuth sign-in, wired end-to-end

- `startOAuthSignIn` starts the implicit flow (Pi.signIn) with a CSRF
  `state` kept in session storage; scopes `username`, `wallet_address`.
- `handleOAuthRedirect` runs on the pay page boot: verifies the returned
  state, exchanges the fragment token for a server-verified session at
  `/api/session` (the server still verifies identity at `GET /v2/me`),
  then scrubs the fragment so the token never lingers in history.
  Provider errors and state mismatches fail closed with clear messages.
- The pay page shows a "Sign in with Pi (browser)" button whenever the
  operator configured `PI_OAUTH_CLIENT_ID` (served publicly at
  `/api/config` — client ids are public by design). Redirect target:
  `https://<this host>/app.html`, which must be registered in the
  Developer Portal's Pi Sign-In settings.
- The in-Pi-Browser SDK path is unchanged and still preferred there:
  `Pi.init` → `Pi.authenticate` → `Pi.createPayment`, with server
  authorization in the approval callback before settlement. The browser
  OAuth path covers ordinary browsers where the bridge does not exist.

## Everything since v0.44.0

- SmartContract sub-service accessors (Subscription / NativeToken).
- Server `/me` pass-through of consented wallet fields.
- Runtime call-order proof in the suite (stubbed `window.Pi` child
  process asserting init → authenticate → incomplete-handler →
  createPayment → approval → completion).

## Verification

431 end-to-end checks (OAuth redirect state handling asserted statically
and by construction; full SDK surface in both transports; tranche locks;
collateral/guarantor gates; country/KYB gates; fee settlement; trust
export fingerprints), `check:p5` 94/94, HTTP smoke across all 18 shells,
submission pack green, SDK suite green, CI green on main.

## Boundaries (unchanged)

Testnet only. All obligations denominated in Pi. CoreGuard does not lend,
hold balances, charge interest, or collect debts; platform-funded credit
requires a licensed partner with capital and reserves first.
