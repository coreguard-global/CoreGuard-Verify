# CoreGuard Verify v0.43.0 — release notes

**Real value is sustainable daily use — not in the price.**
**القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر**

Testnet prototype. No lending by CoreGuard, no custodial wallet, no
guaranteed repayment, no interest imposed by the platform, no mainnet /
partnership / funding claims. `VERIFIED ≠ SAFE`.

## Complete Pi SDK, end to end

Every official Pi surface is now wired through two seams and verified:

**Browser (`web/src/lib/pi.ts`, the single `CGPi` seam):** `Pi.init` with
the environment-derived sandbox flag → `Pi.authenticate` (all scopes, the
incomplete-payment handler registered on every Pi Browser boot) →
`Pi.createPayment` with server authorization in the approval callback
before settlement. Plus `Pi.signIn` (OAuth), Pi Ads (show / isReady /
request), native features, share dialog and file share, system-browser
handoff, QR scan, permissions, native copy, Pi Browser / Mining App
detection, download modal, safe-area insets, conversations, host-app
info/name, wallet addresses, and the lazy `Wallet` / `SmartContract`
services. Optional methods fail closed with a clear error — nothing
silently no-ops, nothing fabricates a result.

**Server (`server/pi.mjs`, sole holder of the Server API Key):**
`GET /v2/me`, approve / complete / cancel, payment read-back, incomplete
payments (official envelope unwrapped), A2U creation with the official
`uid` body key, `GET /v2/user_wallets`, rewarded-ad status
(`GET /v2/ads_network/status/:adId`), and in-app notifications
(`POST /v2/in_app_notifications/notify`, official limits validated).
Sandbox mode implements every method deterministically over a local ledger.

**App-level integrations:** rewarded ads verify server-side against the Pi
mediator before any reward is believed (`POST /api/ads/verify`, wired into
the judge demo), and the store owner can send in-app notifications from the
merchant hub (`POST /api/notifications`, owner-only). `/api/config`
publishes the public OAuth client id when `PI_OAUTH_CLIENT_ID` is set.

Full method-by-method map: `docs/PI-SDK.md`.

## Everything since v0.41.1

- Acknowledgment v4 (wallets, country, guarantor, collateral, arbitration),
  enabled-country gates, partner KYB tiers.
- Diversity-weighted trust with instant freeze on overdue promises;
  early-settlement rebates and guarantor rewards as fee credits.
- Collateral bonds, guarantor staking, merchant holdback, circle guarantee
  funds, graduated facilities with tranche locks.
- Closed-pilot gate and metrics; indicative eligibility (never an approval).
- Language packs EN/AR/FR/ES/PT/ID/HI behind one runtime.
- Portable trust export + `verifyTrustExport` in the SDK.
- Counsel-ready patent filing pack (`docs/PATENT-FILING-PACK.md`).

## Verification

429 end-to-end checks (complete SDK surface in both transports, official
endpoint shapes, sandbox wallet/ad/notification flows, tranche locks,
collateral and guarantor gates, country/KYB gates on a spawned pilot
server, fee settlement with rebate discounts, trust-export fingerprints),
`check:p5` 94/94, HTTP smoke across all 18 page shells, SDK suite green,
CI green on main.

## Boundaries (unchanged)

Testnet only. All obligations denominated in Pi. CoreGuard does not lend,
hold balances, charge interest, or collect debts; platform-funded credit
requires a licensed partner with capital and reserves first.
