# v0.45.47 — PiNet Metadata Support Type = backend (recorded)

From the owner's PiNet Settings screenshots: **Metadata Support
Type = `backend`**, not the pre-selected `frontend`. CoreGuard runs
a real Node server — Pi payment verification, `/api/*` routes,
generated `/llms.txt` + `/api/openapi.json`, sealed receipt issuance
— so PiNet metadata must be sourced from the backend; `frontend`
is for serverless/static apps and would misdescribe (and can break)
link previews. Recorded in `docs/DEVELOPERS-LISTING.md` with the
companion PiNet decisions: keep the assigned
`coreguardverify3478.pinet.com` subdomain (renaming kills the old
link; the numeric suffix persists), Fullscreen supported checked
(fully responsive, Pi Browser mobile-first, shadow-DOM widget).
Docs-only change.
