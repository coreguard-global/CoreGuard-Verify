# v0.45.68 — Pi Ads integrated (official SDK Ads module, exclusive network, server-verified rewards)

Following the official Pi Ads guide (`ads.md` + Ad Network terms
the owner accepted in the checklist):

- **Exclusive by design**: Pi Ads is the only ad network in this
  app — no other provider is loaded anywhere (terms requirement).
- **Availability first**: `Pi.nativeFeaturesList()` must include
  `ad_network` (`adNetworkSupported()`), then the official
  advanced flow — `isAdReady` → `requestAd` → `showAd` — for both
  interstitial and rewarded.
- **Rewarded ads, safely**: user watches by choice; the client
  forwards only the `adId`; the server asks Pi's mediator
  (`GET /ads_network/status/{adId}`) and credits the small fixed
  reward (0.01 Pi rebate credit) **only** when
  `mediator_ack_status === 'granted'` — the client result alone
  never credits anything (the guide's anti-cheat rule). The
  surface lives on the Sanad page next to installment alerts,
  behind the per-deployment flag.
- **Interstitial helper** (`showInterstitialAd`) for natural
  between-flow pauses (never mid-transaction).
- **Gated per deployment**: `adsEnabled` comes from
  `PI_ADS_ENABLED=1` in the server config — set it on the
  **mainnet** project when ready (testnet stays ad-free by
  default; enabling there is a deliberate env choice). The UI
  hides every ad surface when off. Banner ads remain the
  portal "Loading Banner Ads" toggle (not SDK-driven), documented
  in the runbook.

Docs: `docs/PI-BNPL.md` ads section, OpenAPI `/api/ads/reward`,
status doc. Full Arabic for all new strings.

Verification: `verify` 669/669 (+2: route documented; ads
integration gated + mediator-verified) · `check:p5` 274/274 ·
`smoke` 156/156 · `check:llms` current after sync.

Not claimed: no ad revenue is promised or tracked here — payouts
follow the Ad Network terms (KYC, ≥1000 daily users, $500
threshold, live-environment impressions only) once the mainnet
app is approved and the flag is enabled.
