# v0.45.62 — edge (Vercel) serving now carries the same embed CSP as the Node server

Live header check after v0.45.61 found the next gap: on Vercel,
static HTML is served from the edge, which bypassed the Node
server's CSP entirely — production responses carried **no**
`Content-Security-Policy` at all (and still no `X-Frame-Options`,
which is correct per the guide, but the `frame-ancestors`
restriction never arrived).

Fix: `vercel.json` now applies the identical policy at the edge
for all `*.html` responses — `frame-ancestors 'self'
https://*.pinet.com https://*.minepi.com`, `connect-src` incl.
`https://socialchain.app`, plus `nosniff`, `Referrer-Policy:
no-referrer`, and the same Permissions-Policy as the server.
API routes keep the server's own headers (single source duplicated
deliberately; the verify guard now checks both sides — Node string
and edge config — so they cannot drift silently).

Verification: `verify` 665/665 (+1 edge-CSP guard) · `check:p5`
274/274 · `smoke` 156/156. Live header check after deploy included
in the release PR.
