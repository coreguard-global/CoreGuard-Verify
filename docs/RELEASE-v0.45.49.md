# v0.45.49 — Pi Sign-In redirect verified exact (single /app.html); Privacy/TOS confirmed

Owner screenshots reviewed against the code
(`web/src/lib/session.ts`): **both are correct as entered.**

- **Pi Sign-In**: Enabled on; client_id issued (implicit flow
  only). Redirect URIs = exactly
  `https://coreguard-verify.vercel.app/app.html` — verified as the
  single OAuth return path (`OAUTH_REDIRECT_PATH`; fragment token
  consumed there with CSRF state check, then scrubbed). All other
  pages authenticate via `Pi.authenticate()` inside Pi Browser and
  never use a redirect URI, so no other URIs belong in the list.
- **Privacy / TOS**: both URLs live and required for Ecosystem
  Listing:
  `https://coreguard-verify.vercel.app/privacy.html` and
  `https://coreguard-verify.vercel.app/terms.html`.

Recorded in `docs/DEVELOPERS-LISTING.md` ("Pi Sign-In settings" +
"Privacy / TOS URLs"), including the rule to update the redirect
list in the same release if `OAUTH_REDIRECT_PATH` ever changes.
Docs-only; no behavior change.
