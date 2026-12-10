# CoreGuard Verify v0.45.1 — self-healing blank shells

Testnet prototype. No lending by CoreGuard, no custodial wallet, no
guaranteed repayment, no interest imposed by the platform, no mainnet /
partnership / funding claims. `VERIFIED ≠ SAFE`.

## Blank /app.html and any shell going empty on the device

A real-device capture showed `https://coreguard-verify.vercel.app/app.html`
appearing for a moment and then going blank, while the in-app pages worked.
The Pi Browser's proxy served a stale cached shell (from an earlier deploy)
that referenced bundle hashes which no longer exist, so React never
mounted and the root stayed empty.

Three layers, all asserted by the suite:

- Every shell now carries a visible fallback inside `#root` (a loading
  message in Arabic and English) so a void root is impossible.
- A watchdog runs on every shell: if, 7 seconds in, the root still only
  contains that fallback (React never mounted), the page reloads once
  (sessionStorage-guarded, no reload loop).
- A service worker (`/sw.js`, served `no-cache`) bypasses the HTTP cache
  for navigation requests, so a stale cached shell is replaced by the
  current one.

`vercel.json` now pins `Cache-Control: no-cache` for the HTML shells and
`immutable` (one year) for the hashed JS/CSS bundles, and `no-cache` for
`/sw.js`.

## Everything since v0.45.0

- Pi OAuth sign-in end-to-end (start, state check, session exchange,
  fragment scrub) with `PI_OAUTH_CLIENT_ID` set in production.
- SmartContract sub-service accessors, wallet passthrough, runtime
  call-order proof.

## Verification

434 end-to-end checks (including the new shell watchdog and service
worker assertions), `check:p5` 94/94, HTTP smoke 134/134 across all 18
shells, submission pack green, SDK suite green, CI green on main.
