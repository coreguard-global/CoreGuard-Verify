# CoreGuard Verify v0.44.0 — release notes

**Real value is sustainable daily use — not in the price.**
**القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر**

Testnet prototype. No lending by CoreGuard, no custodial wallet, no
guaranteed repayment, no interest imposed by the platform, no mainnet /
partnership / funding claims. `VERIFIED ≠ SAFE`.

## The complete Pi SDK, literally

Every official Pi surface is now wired end-to-end behind two seams, and
the core flow is proven at runtime — not just read statically:

**Browser (`web/src/lib/pi.ts`, the single `CGPi` seam):**
`Pi.init` (environment-derived sandbox flag) → `Pi.authenticate` (all
scopes incl. `wallet_address`; the incomplete-payment handler registers on
every Pi Browser boot) → `Pi.createPayment` with server authorization in
the approval callback before completion. Plus `Pi.signIn` (OAuth), Pi Ads
(show / isReady / request), native features, share dialog + file share,
system-browser handoff, QR scan, permissions, native copy, Pi Browser /
Mining App detection, download modal, safe-area insets, conversations,
host-app info/name, wallet addresses, and the lazy `Wallet` /
`SmartContract` services — including the Subscription and NativeToken
sub-services behind fail-closed accessors. Optional methods throw a clear
unsupported-build error; nothing silently no-ops.

**Server (`server/pi.mjs`, sole holder of the Server API Key):**
`GET /v2/me` (Bearer; live mode refuses `sandbox.*` tokens before any
network call and passes consented wallet fields through),
approve / complete / cancel, payment read-back, incomplete payments
(official envelope unwrapped), A2U creation with the official `uid` body
key, `GET /v2/user_wallets`, rewarded-ad status
(`GET /v2/ads_network/status/:adId`), and in-app notifications
(`POST /v2/in_app_notifications/notify`, official limits validated).
GETs retry; money-mutating POSTs never blindly retry — state is re-read.
Sandbox mode implements every method deterministically.

**App-level integrations:** rewarded ads verify server-side against Pi's
mediator (`POST /api/ads/verify`, wired into the judge demo), and the store
owner can send in-app notifications from the merchant hub
(`POST /api/notifications`, owner-only). `/api/config` publishes the
public OAuth client id when configured.

**Runtime proof:** the suite executes the real wrapper against a stubbed
`window.Pi` in a child process and asserts the exact browser call order:
`init → authenticate → onIncomplete → createPayment → approval →
completion`. Full surface map: `docs/PI-SDK.md`.

## Verification

430 end-to-end checks (complete SDK surface in both transports, official
endpoint shapes, sandbox wallet/ad/notification flows, runtime call order,
tranche locks, collateral and guarantor gates, country/KYB gates, fee
settlement, trust-export fingerprints), `check:p5` 94/94, HTTP smoke
134/134 across all 18 shells, submission pack 29/29, SDK suite green,
CI green on main.

## Boundaries (unchanged)

Testnet only. All obligations denominated in Pi. CoreGuard does not lend,
hold balances, charge interest, or collect debts; platform-funded credit
requires a licensed partner with capital and reserves first.
