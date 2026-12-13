# Pi onboarding status (agents.md funnel) — 2026-12-13

Followed `https://developers.minepi.com/agents.md` (the official
agent onboarding instructions) against this repository's live
state. The MCP server at `https://developers.minepi.com/mcp` is
registered by the owner; this coding session does not expose Pi
Developer MCP tools (only Neon/OpenChamber toolchains are wired
here), so app-object operations (create/select/update/verify) are
performed by the owner in the console, prepared and checklist-verified
from here. Secrets are never requested in chat (per the guide).

## Funnel state

| Step | State | Evidence |
|---|---|---|
| 1 Register/select app | **Done (outside MCP)** — testnet app exists (`coreguardverify3478.pinet.com`, `GA3RG…FCPEQ` wallet, services 588/590) | Owner console screenshots; `.pi-onboard.json` written once the app ID is confirmed via MCP/`list_apps` |
| 2 Sandbox embed + Pi Login (Staging) | Embed-ready: CSP `frame-ancestors 'self' https://*.pinet.com https://*.minepi.com`, no `X-Frame-Options`, `connect-src` incl. `socialchain.app` (fixed this release) | `server/index.mjs` static headers; verify guard |
| 3 Pi Payments suggested with concrete plan | **Done** — U2A installments + subscription pulls; A2U only via licensed partners | `docs/PI-BNPL.md`, wire-up in `server/pi.mjs` |
| 4 Public HTTPS `frontend_url` + ownership verify | `https://coreguard-verify.vercel.app` deployed; `/validation-key.txt` live on both lanes | Live 200s (key never logged/committed by agents) |
| 5 Production listing | **Mainnet app created + paired** (owner 2026-12-13: Network=mainnet, Paired Testnet `6b171644…`); testnet listing separately **In Review** | Deploy mainnet to its own domain with `.env.mainnet.example`, verify domain, then complete `/listing` (Finance, EN+AR) |
| 6 Logo upload (Production) | Prepared asset exists (512 shield; listing icon needs 1024×1024 via `prepare_app_logo_upload` when the Production app is created) | `web/public/assets/brand/` |

## Mainnet app (parallel track, created 2026-12-13)

Owner created the **Production/Mainnet** app in the Portal
(`CoreGuard Verify`, App Network **mainnet**, Paired Testnet App
`6b171644ec71efe3b5848c1a` — the existing testnet app). The two
apps run **in parallel from this one repository**; nothing about
the testnet deployment changes (its env, domain verification,
services 588/590 stay untouched).

What must differ for mainnet (per the official guides):

1. **Different verified domain** — the mainnet app cannot reuse
   the testnet-verified URL. Deploy the same build to a second
   host (e.g. a separate Vercel project/domain), set its
   `frontend_url`, and verify ownership there
   (`/validation-key.txt` served from `PI_VALIDATION_KEY` env on
   that deployment — never committed).
2. **Separate secrets per deployment**: mainnet `PI_API_KEY`,
   mainnet OAuth client id, mainnet validation key
   (template: `.env.mainnet.example`). The testnet deployment
   keeps its own values; sessions are already mode-bound
   (`payload.m !== pi.mode` rejects cross-lane cookies).
3. **Separate data**: mainnet gets its own data dir/database —
   testnet state must never leak into production.
4. **sandbox:false derived automatically**: `initForMode` uses
   the server mode; with a mainnet key the server reports
   `live` + `mainnet`, so the SDK initializes `sandbox:false`
   (leaving it true in production breaks auth/payments).
5. **Wallet/multisig**: U2A needs the app wallet configured
   (checklist `create_wallet`); A2U on mainnet needs the
   Outgoing Wallet approval — owner actions in the Portal.
6. **Listing**: complete via the console `/listing` page
   (category **Finance**, languages EN+AR — copy in
   `docs/DEVELOPERS-LISTING.md`), submit for review. PiNet
   subdomain only after Ecosystem listing.

## Live deployments (2026-12-13)

| Lane | Host | Domain in Portal | Data | Keys |
|---|---|---|---|---|
| Testnet | `coreguard-verify.vercel.app` (project coreguard-verify) | verified (existing) | existing Postgres (unchanged) | its own |
| Mainnet | `coreguard-mainnet.vercel.app` (project coreguard-mainnet) | **owner must repoint** the mainnet app's domain to this host, then Verify Domain | **Neon `coreguard-mainnet`** (separate project, eu-central-1) | mainnet key/client-id/validation-key set as encrypted env on the mainnet project only |

Domain ownership file is served from each deployment's own
`PI_VALIDATION_KEY` env (API entry handler intercepts
`/validation-key.txt` before static files; the bundled static
file was removed from the build entirely). Schema init retries
concurrent first-boot races.

**Live-verified 2026-12-13 (owner screenshots + probes):**
mainnet `/validation-key.txt` serves the portal key byte-exact;
mainnet PiNet subdomain `coreguardverify6015.pinet.com`
resolves (200). Portal values to submit (owner taps):

- **Verify Domain** (Domain tab): frontend URL
  `https://coreguard-mainnet.vercel.app`, then Verify — the key
  file is already live there.
- **Pi Sign-In Redirect URIs** (after domain verifies):
  `https://coreguard-mainnet.vercel.app/app.html` — exactly one
  line, no quotes, no example.com.
- **PiNet Settings**: keep `coreguardverify6015.pinet.com`;
  Fullscreen checked; Metadata Type **`backend`**; Backend URL
  `https://coreguard-mainnet.vercel.app`; Submit.
- Then: App Wallets/multisig approvals, real U2A test in Pi
  Browser, then the `/listing` form.

## Decisions recorded

- **Network**: current app is **Staging/Testnet** (permanent choice
  per guide; only Production can be Ecosystem-listed). The listing
  form the owner already filled is the Production path — it needs
  its own Production app (cannot convert), reusing settings/logo/
  screenshots via `testnet_app_id` when created.
- **Wallet**: configured (subscriptions 588/590 sign with it);
  `PI_NETWORK_API_KEY` lives server-side only (never in chat/MCP).
- **Payments readiness** is reported separately from end-to-end
  verification, per the guide: sandbox lane verified locally;
  live mainnet proof still needs the production app + real wallet.
