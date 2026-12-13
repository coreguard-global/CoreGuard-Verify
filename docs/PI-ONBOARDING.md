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
| 5 Production listing | **Submitted — In Review** (owner screenshot 2026-12-13: Ecosystem Listing = In Review, Pi Sign-In Active, PiNet Active) | Copy: `docs/DEVELOPERS-LISTING.md`; Discord update draft for Sherri: `docs/DISCORD-SHERRI-DRAFT.md` |
| 6 Logo upload (Production) | Prepared asset exists (512 shield; listing icon needs 1024×1024 via `prepare_app_logo_upload` when the Production app is created) | `web/public/assets/brand/` |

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
