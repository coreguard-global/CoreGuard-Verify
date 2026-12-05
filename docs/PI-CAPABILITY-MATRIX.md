# Pi Capability Matrix

States are literal and are surfaced in the UI (`/developers.html`). Nothing is upgraded for a
screenshot. `LIVE` means a real Pi Platform call; `SANDBOX` means the deterministic local transport;
`BUILT` means the code exists and runs; `PLAN_ONLY` means designed, not implemented; `DECLARED` means
the value was configured but Pi has not confirmed it. `LIVE` is never used for PiNet: nothing about
PiNet can be live before Pi issues the subdomain.

| Capability | Pi surface | State | Evidence |
|---|---|---|---|
| Pi sign-in, server-verified | `Pi.authenticate` → `GET /v2/me` | `SANDBOX` (code path `LIVE` when `PI_API_KEY` is set) | `server/pi.mjs` · `POST /api/session` |
| U2A payment – approval | `POST /v2/payments/{id}/approve` | `SANDBOX` / `LIVE` by credential | `server/index.mjs` `authorizePayment` |
| U2A payment – completion | `POST /v2/payments/{id}/complete` | `SANDBOX` / `LIVE` by credential | `server/index.mjs` `completePayment` |
| Amount/payee re-check before completion | `GET /v2/payments/{id}` | `BUILT` | `server/policy.mjs` `verifyExecution` |
| Price book (server-side amounts) | application | `BUILT` | `server/store.mjs` invoices |
| Store ownership (explicit owner; owner-only ledger and price writes) | application | `BUILT` | `server/index.mjs` `merchantOwner` · `PI_MERCHANT_UID` / `scripts/set-merchant.mjs` incl. `--handover` (sandbox demo only: `POST /api/merchant/claim`) |
| API rate limiting (per session and per IP, 429 writes nothing) | application | `BUILT` | `server/index.mjs` `limitRequest` · `GET /api/config` `rateLimits` |
| Replay protection (single-use nonce) | application | `BUILT` | `server/policy.mjs` `nonce` check |
| Duplicate-payment protection | application | `BUILT` | `server/policy.mjs` `duplicate` check |
| Evidence receipt (SHA-256 chain + Ed25519 seal) | application | `BUILT` | `server/receipts.mjs` · `GET /api/issuer-key` |
| Stateless receipt verification | application | `BUILT` | `POST /api/verify/receipt` |
| Offline verification without the issuer | application | `BUILT` | `scripts/verify-receipt.mjs` (standalone, no shared secret) |
| Retry safety (idempotent authorize/complete) | application | `BUILT` | `server/index.mjs` `replay()` · `npm run verify` |
| Resume an interrupted Pi payment | `onIncompletePaymentFound` | `BUILT` | `POST /api/payments/resume` |
| Transport retry policy (GET retried, money POSTs re-read) | Platform API | `BUILT` | `server/pi.mjs` |
| Adversarial attack lab (7 scenarios) | application | `BUILT` | `POST /api/attack/:id` |
| Embeddable merchant badge (fail-closed) | application | `BUILT` | `public/embed-badge.js` · `GET /api/badge/:invoiceId` |
| Developer SDK (3-line integration) | application | `BUILT` | `public/sdk/pi-verify.mjs` |
| A2U payments (app → user) | `POST /v2/payments` | `PLAN_ONLY` | testnet-only on Pi's side, not needed for the MVP |
| Rewarded ads verification | `Pi.Ads` + Platform API | `PLAN_ONLY` | out of scope |
| PiNet hosting: `/validation-key.txt` + readiness | PiNet | `BUILT` | `GET /validation-key.txt` · `GET /api/pinet` |
| PiNet non-Pioneer browsing (no login gate) | PiNet | `BUILT` | `public/js/pay.js` · `public/js/merchant.js` |
| PiNet subdomain | PiNet | `PLAN_ONLY` (`DECLARED` when `PI_PINET_SUBDOMAIN` is set) | issued only by the Developer Portal inside Pi Browser |
| Mainnet settlement | Pi mainnet | `PLAN_ONLY` | blocked on Pi Core Team approval of the incoming multisig wallet |
| Pi protocol-level interception | — | `NOT_APPLICABLE` | explicitly out of scope and never claimed |

## Rules

- A capability becomes `LIVE` only with a named, reproducible call against the Pi Platform API and a
  committed receipt proving it.
- `UNKNOWN` in the product is a first-class outcome, not an error to be hidden. The same applies here:
  anything not measured stays `PLAN_ONLY`.
