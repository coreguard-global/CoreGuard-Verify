# Pi Developers Console listing — canonical copy (paste verbatim)

The registered Pi app's public listing fields, kept in-repo so the
console copy, the Brainstorm projects, and the repository can never
silently drift. Network stays **testnet** until the mainnet app is
created (a network cannot be changed in place — switching means a
new Production app; see the Pi developer funnel). Visibility:
**public**.

## App Name (16/80) — keep identical to Brainstorm

```
CoreGuard Verify
```

## Subtitle ( Ecosystem app-list line, ≤30 chars)

Current (verification-first era):

```
Verify before you settle
```

Recommended now that BNPL is the flagship:

```
Buy Now, Pay Later — in Pi
```

(or the shorter `Buy Now, Pay Later in Pi` — 23 chars, fits either way.)

## Description (≤140 chars; same text as the Brainstorm project summary)

Brainstorm Idea 1 — CoreGuard Verify (135/140, current):

```
Fail-closed verification for Pi payments and robot actions: verify before settle, replayable receipts, SDK, wallet guard, attestations.
```

Brainstorm Idea 2 — CoreGuard BNPL flagship (136/140, current):

```
BNPL in Pi only: value-denominated installments in a volatility collar, dual-rail settlement, sealed receipts — no side eats a Pi swing.
```

Recommended unified Description for the Developers Console entry
(137/140) — one line that carries the flagship product, the rail,
and the demo:

```
Buy Now, Pay Later in Pi only: collar installments, dual-rail settlement, sealed receipts. Testnet: coreguard-verify.vercel.app/bnpl.html
```

Full product detail (uncapped) lives at
https://coreguard-verify.vercel.app/bnpl.html and in `docs/PI-BNPL.md`;
the 140-char field is a doorway, not the documentation.

## App Network / visibility

```
App Network: testnet
Testnet App Visibility: public
```

## PiNet Settings (console: PiNet tab)

- **Pi Browser URL**: keep the assigned subdomain
  (`coreguardverify3478.pinet.com`) — renaming kills the old link
  (the numeric suffix stays either way). The registered
  `frontend_url` is the production origin behind it.
- **Fullscreen supported**: checked — the app is fully responsive
  (mobile Pi Browser first; the widget is shadow-DOM embedded and
  viewport-safe).
- **Metadata Support Type: `backend`** — CoreGuard runs a real
  Node server (verifies Pi payments server-side, serves
  `/api/*`, `/llms.txt`, `/api/openapi.json`, sealed receipts), so
  PiNet metadata should be fetched from the backend. Typical
  frontend-only apps (no server) pick `frontend`; we are the
  opposite — picking `frontend` would misdescribe the metadata
  source and can break link previews/shares that rely on
  server-rendered metadata.
- **Backend URL** (shown when type=backend): paste the deployment
  origin verbatim, no trailing path:
  ```
  https://coreguard-verify.vercel.app
  ```
  (One Node deployment serves frontend + API + metadata; the
  PiNet subdomain proxies to the same origin. If a separate API
  host is ever split out, update this field to that origin.)

## Pi Sign-In settings (console: Pi Sign-In tab)

Verified against the code (`web/src/lib/session.ts`):
`OAUTH_REDIRECT_PATH = '/app.html'` is the **single** OAuth return
path in the whole app (`startOAuthSignIn` builds
`${location.origin}/app.html`; `handleOAuthRedirect` consumes the
fragment token there, CSRF-state-checked, then scrubs it). The
other pages' sign-in goes through `Pi.authenticate()` inside Pi
Browser and never uses a redirect URI.

- **Enabled**: on.
- **oAuth Client ID**: issued by the console (implicit flow only —
  client_id only, no secret; per the console note).
- **Redirect URIs** (exactly one, exact match):
  ```
  https://coreguard-verify.vercel.app/app.html
  ```
  Do not add other pages here: BNPL/sanad/merchant/admin sign-in
  uses `Pi.authenticate()` in Pi Browser, not the OAuth redirect.
  If `OAUTH_REDIRECT_PATH` ever changes in code, update this list
  in the same release.

## Privacy / TOS URLs

Both required for Ecosystem Listing and live:

```
https://coreguard-verify.vercel.app/privacy.html
https://coreguard-verify.vercel.app/terms.html
```

## Onboarding funnel status (agents.md)

See `docs/PI-ONBOARDING.md` — the step-by-step state against the
official `developers.minepi.com/agents.md` funnel (Staging app
exists; embed headers fixed; Production listing is the remaining
owner action via the console `/listing` page).

## Mainnet app (parallel deployment)

- App Network: **mainnet**; Paired Testnet App:
  `6b171644ec71efe3b5848c1a` (the long-running testnet app —
  untouched, keeps its own domain/services/data).
- Deployed: `https://coreguard-mainnet.vercel.app` (separate
  Vercel project, separate Neon database
  `coreguard-mainnet`, encrypted env from
  `.env.mainnet.example`). Owner must now repoint the Portal
  mainnet app's domain to this host and Verify Domain (the
  deployment serves the key from its own env), then complete
  the `/listing` form (category **Finance**, languages
  English+Arabic, screenshots from `docs/assets/`) and submit
  for review. Testnet deployment is untouched.
- `sandbox:false` is derived from the server mode automatically
  once the mainnet key is configured (`initForMode`) — never
  hardcode it.
- Wallet/multisig approvals (U2A incoming, A2U outgoing) are
  Portal owner actions; check `create_wallet` before payment tests.

## Mainnet PiNet + Sign-In values (verified live)

- **Pi Browser URL**: `https://coreguardverify6015.pinet.com`
  (assigned; renaming kills the old link, the 6015 suffix stays)
- **Fullscreen supported**: checked (fully responsive)
- **Metadata Support Type**: `backend`
- **Backend URL**: `https://coreguard-mainnet.vercel.app`
- **Pi Sign-In Redirect URI** (after domain verification):
  `https://coreguard-mainnet.vercel.app/app.html` — one line,
  exact match, no quotes. (Testnet keeps its own:
  `https://coreguard-verify.vercel.app/app.html` on its app.)

## Brainstorm links (both projects)

- Idea 1 — CoreGuard Verify:
  https://brainstorm.pinet.com/project/6b16fffed95cfa6b6a791af3
- Idea 2 — CoreGuard BNPL:
  https://brainstorm.pinet.com/project/6b1d925c8eb4aec59dce1d6f

## Category / language (Ecosystem listing form)

Shown in the live console dropdown (verified in screenshots
2026-12-12): Commerce, Games, Social, Education, Health & Fitness,
Travel, Utilities, NFT, Career, Entertainment, **Finance**,
Lifestyle, Music, Productivity, Sports.

- **Category: Finance** — the product is installment credit /
  BNPL settlement in Pi. Commerce is the runner-up (the widget
  lives in checkout) but misleading: shoppers do not browse a
  store here, they finance purchases. Utilities undersells it:
  verification receipts are infrastructure, but the flagship user
  promise is financing. Finance matches the subtitle promise and
  the reviewer sees a payments/credit product immediately. (NFT is
  a 2027 roadmap surface, not today's product — do not category-pick
  the roadmap.)
- **Languages: English + Arabic** — English is the default render;
  the full UI switches to complete Arabic on selection (p5 gate:
  274/274, zero missing strings), so both are honestly declared.
- **Intro Preview Image**: ≥400x400px, PNG/JPG, ≤1MB — the 512x512
  `shield.png` (or the logo upload already prepared for the
  listing icon) satisfies this.
- **Previews**: ≥750x1500px, PNG/JPG, ≤1MB each — use
  `docs/assets/bnpl-page.png` and `docs/assets/bnpl-mobile.png`
  rendered screens (shrink to ≤1MB if needed).
- **Developer Public Name**: `CoreGuard Global`
- **PiOS Compatible?** true — list the PiOS repo/PR link
  (`pi-apps/PiOS#374`) when asked.
- **Contact Email**: the public project mailbox.
- **Version**: bump to the current release line (the form's old
  `0.36.0` predates the BNPL releases; use e.g. `0.45.45`).
- **Pi Exclusive Transactions**: confirm — CoreGuard settles in Pi
  only; any merchant fiat/USDT preference is an off-platform
  instruction executed by licensed partners, never an in-app rail.
- **Pi SDK Exclusive Authentication**: confirm — Pi SNS login only;
  no email/other login methods in the app.
