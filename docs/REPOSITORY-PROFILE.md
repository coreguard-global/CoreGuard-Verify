# Repository profile — GitHub About section & BNPL evolution

The public face of this repository, kept in-repo so it can never silently
drift from the product. Applied to GitHub 2026-12-15 (owner screenshots
confirmed the settings dialog; values verified by API read-back).

## GitHub About (live values)

- **Description:** "CoreGuard Verify — Buy Now, Pay Later in Pi only:
  volatility-collar installments, dual-rail merchant settlement, free early
  payoff, sealed receipts anyone can verify. Live on Pi mainnet + testnet."
  (196/350 chars)
- **Website:** `https://coreguard-mainnet.vercel.app` (production flagship;
  the testnet lane stays live at `https://coreguard-verify.vercel.app` and
  is linked throughout the README/docs)
- **Topics (20):** `bnpl`, `buy-now-pay-later`, `consumer-credit`,
  `cryptocurrency`, `cube-energy`, `escrow`, `fintech`, `installments`,
  `merchant-settlement`, `open-source`, `payment-verification`, `payments`,
  `pi`, `pi-network`, `receipts`, `soroban`, `stellar-blockchain`,
  `trustless`, `typescript`, `web3`
- **Include in home page:** Releases (many signed releases exist) and
  Deployments (Vercel production deployments on both lanes) appear
  automatically. Packages appears only once a GitHub Package is published —
  none is faked here; release assets are attached to Releases.

## The flagship in one breath

**Buy Now, Pay Later settled exclusively in Pi.** A customer buys today from
any merchant, mall, app, company or factory that embeds the CoreGuard
widget, confirms the plan inside Pi Browser after official Pi SDK sign-in,
and repays in Pi tranches. Each tranche settles at spot price clamped inside
a ±20% volatility collar around the signed USD value, priced by a live
median reference across OKX, MEXC, Gate and Kraken (official PI/USD): the
buyer's maximum Pi is capped and shown before signing, a fee-funded
Volatility Reserve backs the seller's floor, moon-side surpluses replenish
the reserve, and residual exposure is reported — never hidden. Merchants
choose per tenant (mall-wide defaults with tenant overrides):
platform-funded instant/hybrid payout, or merchant-funded
tranche-by-tranche. Terms govern to 36 months; early settlement (next
tranche or full payoff) is free; official Pi notifications land 14 hours
before each tranche and at settlement; every settlement seals a receipt
anyone can re-verify offline. Canonical detail: `docs/PI-BNPL.md`.

## BNPL evolution (what was built, in order)

| Phase | What landed | Evidence |
|---|---|---|
| Collar core | ±20% volatility collar, dual-rail settlement math, Volatility Reserve, origination circuit breaker, dynamic open exposure, residual reporting | `server/pi-bnpl.mjs`, `server/merchant-settlement.mjs`, `docs/PI-BNPL.md` |
| Sealed-quote binding | Facilities bind to verified Ed25519 + ML-DSA-65 quotes (subject inside the seal); each tranche prices through the collar at settlement; reserve draw/credit applied once; live mode refuses client prices | BNPL hardening on main (2026-12-14), `docs/PI-BNPL.md` |
| Widget & cards | Embeddable BNPL widget (shadow-DOM, live price, deep-link checkout, auto-register beacon) + real EN/AR card gallery | `web/public/sdk/cg-bnpl-widget.js`, `docs/BNPL-CARD.md` |
| Settlement profiles | Per-tenant profiles with digest-sealed payout instructions, masked destinations, wallet-rotation confirmation, mall-wide `__default__` inheritance; volume-tiered engine fees (100→75→50 bps) + reserve premium | `server/merchant-settlement.mjs` |
| Term governance | Up to 36 months, mall ceilings override tenants, over-limit returns `422 TERM_EXCEEDS_PROFILE_MAX`, fee uplift +25 bps/yr past 12 months | `docs/PI-BNPL.md` |
| Direct deals & early exit | Buyer opens, named seller accepts, facility originates once (replay 409); free early settlement (next tranche or full payoff) with standard early-repay credit | `server/pi-bnpl.mjs` routes, `docs/PI-BNPL.md` |
| Notifications | Official Pi in-app notifications at T-14h and at settlement to resolvable parties; honest `SIMULATED` labeling when no consent/sandbox | `server/pi-notifications.mjs` |
| Dashboard & passport | Two-direction installments dashboard (owed / owed-to-me), alerts, portable repayment passport, CG Points engagement ledger (1 pt/$1 merchant-funded, 0.1 pt/$1 platform-funded; points are not a token) | `web/src/pages/SanadPage.tsx`, `web/src/components/ReceiptPassport.tsx` (+ QR) |
| Soroban escrow | Dedicated BNPL escrow in Rust (classic + funded rails, instant payout, holdback, reserve routing), 11/11 tests, WASM built — **deployment awaits Pi core-team review; never claimed deployed** | `contracts/pi-bnpl-escrow/`, `docs/PI-BNPL.md` |
| Parallel lanes | Mainnet deployment in parallel with testnet from one repo: separate domains, Neon databases, env, keys and session lanes; lane boot guard refuses mixed evidence (mainnet runs the explicit published bypass for its pre-guard legacy receipts — see `docs/OPERATIONS.md`) | `docs/PI-ONBOARDING.md`, `server/pi-lane.mjs` |
| Pi Ads (exclusive) | Official Ads module only: availability probe, interstitial between flows, rewarded credits only after server-side mediator verification; mainnet-gated | `web/src/components/AdBanner.tsx`, `POST /api/ads/reward` |
| Cube Energy rehearsal | CUBE classic asset minted on Pi Testnet (200,100,000 to distributor, issuer locked) with `pi.toml` wallet listing — rehearsal only, no value; official mainnet launch stays Pi Launchpad-gated | `scripts/cube-token.mjs`, `docs/CUBE-TOKEN-TESTNET.md`, `docs/CUBE-ENERGY-ROADMAP-2027.md` |
| Experience system | Lane rail + smart menu with expressive icons, command desk, living-plan visualizer, QR receipt passport, full Arabic UI + PT/ID/HI core dictionaries, header identity control (official Pi sign-in / @username + sign out) | `web/src/components/AppChrome.tsx`, `web/src/lib/i18n*.ts` |

Per-release detail lives in `docs/RELEASE-v0.45.*.md` and the GitHub
Releases page (signed assets verified by `scripts/release-assets.mjs`).

## Claim boundaries (unchanged everywhere)

`VERIFIED ≠ SAFE` · `UNKNOWN != success` · `PASS != SAFE`. No deployed
Soroban contract, ZK system, granted patent, guaranteed listing, token
value, or absolute prevention of evasion is claimed. Testnet and mainnet
numbers are never mixed. The testnet CUBE asset has no value and confers
no mainnet rights.
