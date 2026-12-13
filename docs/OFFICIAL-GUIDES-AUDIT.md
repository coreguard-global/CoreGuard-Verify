# Official Pi guides audit — CoreGuard vs developers.minepi.com (2026-12-13)

Audited the full official guide set the owner pasted (Getting
Started, Register Your App, Build an App, Environments ×3, PiNet,
Authentication, Access Token, Payments, Developer Payment Flow,
Advanced Payments, Pi Wallet, Metadata, Subscriptions ×3, Ads,
Developer Wallet & SDK, Utilities, Chat Rooms, App Keys, Tokens,
PiNet URLs, Native Share, Microphone, Pi Sign-in, SDK Reference,
Platform APIs, Licensing/PiOS, Common Mistakes, Community
Support) against this codebase. Verdict per item: ✅ implemented ·
⚠️ partial (noted) · ⬜ external/owner action.

## Integration checklist (SDK Reference quick reference)

| Official requirement | State | Evidence |
|---|---|---|
| `<script src="sdk.minepi.com/pi-sdk.js">` everywhere needed | ✅ (fixed: charity/demo shells gained the tag this release) | `web/*.html` shells |
| `Pi.init({version:"2.0"})` before any SDK call; `sandbox:false` in prod | ✅ `initForMode` derives from sandbox env + server mode | `web/src/lib/pi.ts` |
| `Pi.authenticate(['username','payments',…])` | ✅ all sign-in paths; `in_app_notifications` added everywhere this release | pages + `session.ts` |
| accessToken from the authenticate() return only (never undocumented props) | ✅ (Mistake 7 — grep: no `PiSdkBase` anywhere) | `pi.ts:203`, `session.ts` |
| accessToken → backend → `GET /v2/me` verification (Mistake 2) | ✅ fail-closed both lanes; sandbox tokens rejected in live mode | `server/pi.mjs` |
| Server API Key (`Key …`) for server calls; never in client | ✅ (`PI_API_KEY` server env only) | `server/pi.mjs` |
| `onReadyForServerApproval` → backend approve; `onReadyForServerCompletion` → backend complete with REAL paymentId+txid (Mistake 8) | ✅ PayPage callbacks wire both with real ids; server `/api/payments/authorize|complete` | `PayPage.tsx`, `server/index.mjs` |
| Callback paths match backend routes (Mistake 4) | ✅ `/api/payments/authorize`, `/complete`, `/cancel` all exist | routes |
| `onIncompletePaymentFound` handled at auth (resume/reconcile) | ✅ handler + idempotent `/api/payments/resume`; complete path authorizes on the payment for the no-token callback (guide's own note) | `PayPage.tsx`, server |
| Feature delivered **only after** server completion (Mistake 3) | ✅ receipts/Horizon read-back gate delivery; sandbox lane simulated-labeled | `horizon.mjs`, completion hooks |
| Idempotent callbacks (~10s retries) | ✅ authorization/settlement idempotency keys + replay-safe authorize/complete | server payment layer |
| Concurrent-payment handling (expired window → fresh intent) | ✅ onError expiry path clears dead intent, retry-safe | `PayPage.tsx` |
| Auth headers on protected calls (Mistake 5) | ✅ cookie session (HttpOnly) + server-side uid binding on every money route | server routes |
| Rewarded ads: verify `mediator_ack_status === "granted"` server-side before rewarding (Mistake 6) | ✅ `/ads_network/status` verified server-side | `server/pi.mjs` ads |
| Scopes: request only what you use | ✅ username/payments/wallet_address per flow; `in_app_notifications` only where alerts matter (now: app+installment surfaces) | pages |

## Platform APIs used (official shapes)

- `GET /v2/me` (Bearer) — identity. ✅
- `POST /v2/payments/{id}/approve`, `/complete`, `/cancel` (Key). ✅
- `POST /v2/payments` A2U + `GET /payments/incomplete_server_payments`. ✅ (testnet lanes)
- `POST /v2/in_app_notifications/notify` (Key; ≤256/batch, ≤48/user/day). ✅ (v0.45.59)
- `GET /v2/ads_network/status/{adId}`. ✅

## Subscriptions (official guide)

- Services registered in Portal: Pro 588, Sprint 590 ✅ (owner).
- Interim BNPL rail envelope + `process` semantics documented;
  server-side `process` needs the merchant secret seed
  (`PI_MERCHANT_SECRET`, server env only) — **owner setup** ⬜.
- v1 limits honored in planning: ~180-day approvals (5 monthly /
  25 weekly periods), `periodsFor` fitting, extend/cancel flows
  recorded as evidenced outcomes. ✅/⬜ (server process job is
  owner-gated on the secret).

## PiNet / Listing / environments

- Embed headers per agents.md (frame-ancestors, socialchain) on
  **both** Node and Vercel edge. ✅ (v0.45.61/62)
- Validation key file live at root. ✅
- PiNet subdomain `coreguardverify3478.pinet.com` — registered by
  owner; note the guide: a gate blocking first paint can hurt
  PiNet browsing — our gate is dismissible + OAuth fallback. ✅
- Listing requirements self-check: functional UI ✅ · Pi-only auth
  ✅ · Pi-only transactions ✅ · no external redirect funnels ✅ ·
  data minimization (privacy page) ✅ · KYC = **owner** ⬜ ·
  Production app creation = **owner** ⬜.

## Not applicable / out of scope (stated, not hidden)

- Ads monetization approval, public chat rooms, token minting
  (Cube Energy is Launchpad-planned, not a trustline-minted
  testnet token), microphone/share utilities beyond the wrapped
  SDK surfaces — wrapped in `pi.ts` and fail-closed when the host
  build lacks them.
