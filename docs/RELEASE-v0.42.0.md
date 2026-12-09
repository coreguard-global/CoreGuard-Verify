# CoreGuard Verify v0.42.0 — release notes

**Real value is sustainable daily use — not in the price.**
**القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر**

Testnet prototype. No lending by CoreGuard, no custodial wallet, no
guaranteed repayment, no interest imposed by the platform, no mainnet /
partnership / funding claims. `VERIFIED ≠ SAFE`.

## Complete Pi SDK integration

This release closes every remaining gap against Pi's official surfaces
(verified against the live Platform API and Client SDK references):

**Browser (`web/src/lib/pi.ts`, the single `CGPi` seam):**
`Pi.init` with environment-derived sandbox flag → `Pi.authenticate`
(scopes incl. `wallet_address`, incomplete-payment handler registered on
every Pi Browser boot) → `Pi.createPayment` with server authorization in
the approval callback before settlement. Plus `Pi.signIn` (OAuth),
Pi Ads (show / isReady / request), native features, share dialog and file
share, system-browser handoff, QR scan, permissions, native copy,
Pi Browser / Mining App detection, download modal, safe-area insets,
conversations, and the lazy `Wallet` / `SmartContract` services. Every
optional surface fails closed with a clear error when the host build lacks
it — nothing silently no-ops, nothing fabricates a result.

**Server (`server/pi.mjs`, the only holder of the Server API Key):**
`GET /v2/me` (Bearer; live mode refuses `sandbox.*` tokens before any
network call), approve / complete / cancel, payment read-back,
incomplete payments (official envelope unwrapped), A2U creation with the
official `uid` body key, `GET /v2/user_wallets`, rewarded-ad status at
`GET /v2/ads_network/status/:adId`, and in-app notifications at
`POST /v2/in_app_notifications/notify` (256/request validated). GETs retry;
money-mutating POSTs never blindly retry — state is re-read instead.
Sandbox mode implements every method deterministically over a local ledger.
`/api/config` now also publishes the public OAuth client id when
`PI_OAUTH_CLIENT_ID` is configured. Full matrix: `docs/PI-SDK.md`.

## Everything since v0.41.0

- Acknowledgment v4 (wallets, country, guarantor, collateral, arbitration),
  `PI_ENABLED_COUNTRIES` gates, and partner KYB tiers.
- Diversity-weighted trust levels with instant freeze on overdue promises;
  early-settlement rebates and guarantor rewards as fee credits.
- Collateral bonds (20%), guarantor staking (10%), merchant holdback (15%),
  circle guarantee funds — the Receipt-Backed Security stack.
- Closed-pilot gate + metrics, indicative eligibility, and graduated
  facilities whose tranches unlock only by settlement.
- Portable trust export (canonical fingerprint endpoints + SDK verifier).
- Language packs EN/AR/FR/ES/PT/ID/HI behind one runtime.
- Platform service fees in Pi with settlement invoices; charity fee-free.

## Verification

424 end-to-end checks (complete SDK surface in both transports, official
endpoint shapes, sandbox wallet/ad/notification flows, tranche locks,
collateral and guarantor gates, country/KYB gates on a spawned pilot
server, fee settlement with rebate discounts, trust-export fingerprints),
`check:p5` 94/94, SDK suite green, CI green on main.

## Boundaries (unchanged)

Testnet only. All obligations denominated in Pi. CoreGuard does not lend,
hold balances, charge interest, or collect debts; platform-funded credit
requires a licensed partner with capital and reserves first.
