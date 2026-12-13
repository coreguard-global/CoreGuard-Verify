# v0.45.61 — onboarding-guide embed headers fixed (frame-ancestors + socialchain); funnel status documented

Followed the official `developers.minepi.com/agents.md` funnel
against the live app. One real gap found and fixed:

- **CSP `frame-ancestors` was missing entirely** (any site could
  embed us; Sandbox embed expectations unmet). Static serving now
  sends `frame-ancestors 'self' https://*.pinet.com
  https://*.minepi.com` exactly per the guide, still with **no
  `X-Frame-Options`** header, and `connect-src` now includes
  `https://socialchain.app` for Pi SDK API calls. Verified live
  in response headers; guarded in verify-all.
- `docs/PI-ONBOARDING.md` records the funnel state step by step
  (app registered on testnet with services 588/590; payments plan
  suggested and implemented; public HTTPS URL + validation-key
  live; Production listing = owner action via console `/listing`
  since Staging cannot be listed or converted) and the MCP
  boundary honestly: this coding session does not expose Pi
  Developer MCP tools, so console app-object operations
  (create/select/update/verify/logo) are owner console actions —
  prepared and checklist-verified here, never faked. Secrets
  handling follows the guide (keys generated in the console,
  entered server-side only, never in chat).

Verification: `verify` 664/664 (+1 embed-headers guard) ·
`check:p5` 274/274 · `smoke` 156/156 · `check:llms` current.
