# Complete Pi SDK integration — map

Everything below is implemented behind two seams, so the rest of the product
never touches Pi shapes directly:

- **Browser**: `web/src/lib/pi.ts` (`window.CGPi`), loaded after Pi's own
  `https://sdk.minepi.com/pi-sdk.js` classic script.
- **Server**: `server/pi.mjs` (`createPiTransport`), the only place the
  Server API Key exists. Live mode calls `api.minepi.com/v2`; sandbox mode is
  a deterministic ledger with the same shapes.

## Browser SDK surface (`window.Pi` → `CGPi`)

| Pi SDK method | Wrapper | Notes |
|---|---|---|
| `Pi.init({version:"2.0", sandbox})` | `CGPi.init` / `initForMode(mode)` | Sandbox derived from environment: Pi Sandbox ancestor/host/`?sandbox=true`, or non-live server mode; `false` in production |
| `Pi.authenticate(scopes, onIncomplete)` | `CGPi.authenticate` | Scopes: `username`, `payments`, `wallet_address`, `in_app_notifications`; the SDK itself decides bridge vs OAuth redirect |
| `Pi.createPayment(data, callbacks)` | `CGPi.createPayment` | Server approval/completion ride the callbacks; nothing settles without server ALLOW |
| `Pi.signIn({clientId, redirectUri, scopes, state})` | `CGPi.signInOAuth` | Works in ordinary browsers too; `clientId` is public (served at `/api/config` when `PI_OAUTH_CLIENT_ID` is set) |
| `Pi.Ads.showAd / isAdReady / requestAd` | `CGPi.showAd` etc. | Fail-closed when unsupported; rewarded `adId` is verified server-side |
| `Pi.nativeFeaturesList()` | `CGPi.nativeFeatures()` | Returns `[]` when unsupported (never fabricates features) |
| `Pi.openShareDialog` | `CGPi.openShareDialog` | Native OS share sheet |
| `Pi.shareFile` | `CGPi.shareFile` | |
| `Pi.openUrlInSystemBrowser` | `CGPi.openUrlInSystemBrowser` | |
| `Pi.scanQrCode` | `CGPi.scanQrCode` | Returns `null` on cancel |
| `Pi.requestPermission` | `CGPi.requestPermission` | |
| `Pi.copyText` | `CGPi.copyText` | Native clipboard path |
| `Pi.checkUserHasPiBrowser/MiningApp` | `CGPi.checkUserHas*` | |
| `Pi.showDownloadPiBrowserModal` | `CGPi.showDownloadPiBrowserModal` | |
| `Pi.getSafeAreaInsets` | `CGPi.getSafeAreaInsets` | Zeros when unsupported |
| `Pi.openConversation` | `CGPi.openConversation` | |
| `Pi.getPiHostAppInfo` / `getPiHostAppName` | `CGPi.getHostAppInfo()` / `getHostAppName()` | Host app identity for diagnostics |
| `Pi.Wallet` (lazy) | `CGPi.wallet()` + `CGPi.walletGetAddresses()` | Throws until the SDK creates it (after init/auth) |
| `Pi.SmartContract` (lazy) | `CGPi.smartContract()` + `smartContractSubscription()` / `smartContractNativeToken()` | Subscriptions (register/subscribe/status/process) and native-token helpers; entitlement *reads* also happen server-side via Soroban RPC |

Every optional method fails closed with a clear error when the host Pi
Browser build lacks it — nothing silently no-ops.

## Platform API surface (`server/pi.mjs`)

| Endpoint (official docs) | Transport method | Mode notes |
|---|---|---|
| `GET /v2/me` (Bearer) | `verifyUser` | Live rejects `sandbox.*` tokens before any network call |
| `POST /v2/payments/{id}/approve` | `approve` | Server API Key |
| `POST /v2/payments/{id}/complete` | `complete` | Server API Key; body `{txid}` |
| `POST /v2/payments/{id}/cancel` | `cancel` | Server API Key |
| `GET /v2/payments/{id}` | `getPayment` | Normalized read-back |
| `GET /v2/payments/incomplete_server_payments` | `getIncompletePayments` | Unwraps the official envelope |
| `POST /v2/payments` (A2U, body key `uid`) | `createA2UPayment` | Operator-only at the route layer |
| `GET /v2/user_wallets` (Bearer) | `getUserWallets` | `wallet_address` scope |
| `GET /v2/ads_network/status/:adId` | `rewardedAdStatus` | Server API Key |
| `POST /v2/in_app_notifications/notify` | `sendInAppNotifications` | Server-only; 256/request validated client- and server-side |

App routes exposing two of these to signed-in users (owner-gated where Pi
requires server authority): `POST /api/ads/verify` (rewarded-ad mediator
check — the client’s word is never trusted) and `POST /api/notifications`
(store-owner only).

Retry policy is asymmetric on purpose: GETs retry with backoff (3 attempts),
money-mutating POSTs are never blindly retried — the caller re-reads payment
state instead. Sandbox mode implements every method over a local ledger with
the same shapes, so the whole product demos and tests without credentials.

## The flow that matters (and is tested end-to-end)

1. `Pi.init` with the environment-derived sandbox flag.
2. `Pi.authenticate(['username', 'payments', ...], onIncompletePaymentFound)`
   — registering the incomplete-payment handler on **every** Pi Browser boot.
3. Server verifies the token at `GET /v2/me` before any session exists.
4. `Pi.createPayment` opens the wallet; server authorization (our policy
   decision) happens in `onReadyForServerApproval` before settlement;
   completion re-reads the payment and compares amount/payee/txid before
   the receipt is sealed.

`VERIFIED ≠ SAFE`: authentication proves identity, authorization proves the
payment matched what was authorized — execution stays with Horizon /
Platform evidence.
