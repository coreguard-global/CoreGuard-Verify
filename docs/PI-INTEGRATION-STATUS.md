# Pi Integration Status

**As of:** 2026-12-10 (v0.45.4)
**Supersedes:** the `NOT_BUILT` / `not proven` labels in
`docs/PI-INTEGRATION-ARCHITECTURE.md`, `docs/PI-NEXT-GAP-AUDIT.md` and
`docs/PI-NEXT-MVP-ACCEPTANCE-CRITERIA.md` **for the items listed below**.
Those documents remain as the historical plan; they are no longer a truthful
description of the code in this repository.

The rule for this table is the one the older audit used: code status and
execution status are separate axes. `BUILT` means the code exists and the local
suite exercises it. `LIVE` means a real Pi Browser/device session produced the
evidence. They are not the same label.

## What is built and exercised

| capability | code | execution evidence | remaining external gate |
| --- | --- | --- | --- |
| Pi identity (`/v2/me`, session cookie) | `server/pi.mjs`, `/api/session`, `/api/me` | sandbox identity + live-token path; session, expiry, CSRF and logout tested | a real Pi Browser sign-in on the deployed domain |
| Pi payment transport (approve, complete, cancel, read-back) | `server/pi.mjs` | deterministic sandbox ledger; live calls share the same four methods | `PI_API_KEY` and a real payment session |
| Payment lifecycle (`authorize`, `complete`, `resume`, `cancel`) | `server/index.mjs` | `npm run verify` — allow/block/unknown, replay, resume, cancel, settled-cancel refusal | live device confirmation |
| PIAR/1 intent + offline verifier | `piar1/` | its own package suite, conformance vectors, offline CLI | none for offline verification |
| Policy engine | `server/policy.mjs` | `ALLOW`/`BLOCK`/`UNKNOWN`, amount, payee, replay, session checks | none |
| Sealed evidence receipts | `server/receipts.mjs`, `scripts/verify-receipt.mjs` | `cg-pi-receipt/2` chain + Merkle + Ed25519; v1 still verifies; tamper rejection | none |
| Durable nonce / idempotency | `server/assurance-store.mjs` | SQLite `UNIQUE(actor,nonce)`, `BEGIN IMMEDIATE`, concurrent-writer race test, append-only triggers | none |
| Unified assurance case | `server/assurance.mjs`, `scripts/verify-assurance-case.mjs` | authorize → execute → settle, five linked elements, independent verifier | none for sandbox; live observation still external |
| Pi Payment Adapter | `server/pi-adapter.mjs` | allowlist, amount ceiling, duplicate/forged callback, transport failure | live Platform observation |
| Evidence proof backend | `server/proof-backend.mjs`, `scripts/verify-proof.mjs` | signed Merkle inclusion proof, tamper rejection | none; **not ZK** |
| Evidence anchor + witness | `server/index.mjs`, `scripts/verify-all.mjs` | daily signed Merkle anchor, witness publish and tamper refusal | an external witness operator for production |
| Store, invoices, products, entitlements | `/api/store/*`, `/api/invoices`, `/api/intents` | `npm run verify`, `npm run smoke` | merchant onboarding / real customers |
| x402 Pi scheme | `x402/` | package suite, sandbox settlement, live Horizon verification path | live x402 traffic |
| Merchant attestations and subscriptions | `server/attestation.mjs`, `server/subscription.mjs` | issue + verify + tamper refusal, fail-closed entitlement | merchant adoption |
| AI-agent scopes | `server/assurance.mjs` | operation, amount and destination scopes enforced; blocked case cannot execute | an external agent deployment |
| Attack lab and seven public pages | `/api/attack/*`, `web/` | `npm run verify`, `npm run check:p5`, `npm run smoke` | none |

## What is still not built or not proven

These are the honest remainders. None of them is hidden behind a green check.

1. **Live Pi mainnet payment.** The live transport is implemented, but this
   repository has no recorded mainnet payment with a real Pioneer and a real
   `PI_API_KEY`. Sandbox evidence is not live evidence.
2. **Live Pi OAuth redirect.** `PI_OAUTH_CLIENT_ID` is configured in Vercel, but
   the redirect URI `https://coreguard-verify.vercel.app/app.html` must be
   registered in the Pi Developer Portal. That is an external account action.
3. **Deployed Soroban contract.** None. `cg-guard` is an off-chain primitive;
   the Pi path does not use Soroban settlement semantics.
4. **Zero-knowledge proof system.** None in this path. `cg-proof/1` is a signed
   Merkle inclusion proof. `zk/` is a separate research project and is not
   claimed as part of payment verification.
5. **External adopter or partner.** `integration=ADOPTED` still requires a named
   external project with committed evidence. There is none.
6. **Production safety certification / audit.** No third-party security audit and
   no `VERIFIED = SAFE` claim.
7. **Assurance durability follows the main storage backend.** With
   `PI_STORE=postgres`, assurance cases live in Postgres (shared across
   instances, read-through freshness) — this is the production topology.
   With the JSON/SQLite backends they live on local disk under `PI_DATA_DIR`:
   durable on a normal host, and explicitly memory-only (with a loud warning)
   only where neither a writable data dir nor `node:sqlite` exists.

## BNPL settlement switch, points, token/NFT roadmap (2026-12)

- **Dual-rail settlement switch is live**: every tenant (merchant)
  inside a mall/app registers its own profile (platform-funded instant
  80/20 hybrid by default, or merchant-funded tranches), frozen into
  plans as a digest-sealed settlement instruction; non-Pi payout
  preferences are off-platform instruction labels executed by the
  merchant or a licensed partner — CoreGuard settles in Pi only.
- **Contract**: `open_plan_funded` mirrors the switch on-chain
  (11/11 tests, WASM 42,174 bytes); deployment still awaits Pi
  core-team review — built and tested is not deployed.
- **CG Points** are a live engagement ledger over settled tranche
  value (1/$ merchant-funded, 0.1/$ platform-funded), designed to map
  to the official Pi Launchpad engagement-score mechanism. Points are
  not a token.
- **BNPL subscription rail (interim)**: every facility carries a
  `cg-bnpl-subscription/1` envelope (exact remaining-tranche
  allowance bound + pull schedule + cadence; `POST
  /api/bnpl/subscription-rail`) riding Pi's on-chain Subscription
  service until the Soroban escrow deploys. Distinct from the
  registered Pro (588) / Sprint (590) entitlement tiers.
  Registration runbook: `docs/PI-BNPL-SUBSCRIPTION-REGISTRATION.md`.
- **Early settlement**: next-tranche or full payoff at identical
  agreed terms with a permanently zero early fee
  (`POST /api/bnpl/early-settle`); early payment earns the standard
  rebate credit instead of a penalty.
- **Term governance**: profiles carry `maxTermMonths` (hard max 36;
  mall ceiling overrides tenant choice; over-term quotes/facilities
  refused 422, never clamped). Fees uplift +25 bps per year beyond
  12 months on both rails. Non-Pi instructions track partner
  acknowledgement (`AWAITING_PARTNER_EXECUTION` → `PARTNER_ACKNOWLEDGED`
  via secret-gated ack endpoint).
- **Parallel mainnet track**: a Production (mainnet) app is
  created and paired with the testnet app (2026-12-13); both run
  from this repo with fully separate env/data/domains/keys
  (`.env.mainnet.example`, `docs/PI-ONBOARDING.md`). Testnet
  deployment is untouched.
- **Embed headers (onboarding guide)**: static serving sends
  `frame-ancestors 'self' https://*.pinet.com https://*.minepi.com`
  (no `X-Frame-Options`) and `connect-src` incl.
  `https://socialchain.app` — Sandbox/Pi Browser embed-ready per
  `developers.minepi.com/agents.md`; funnel state in
  `docs/PI-ONBOARDING.md`.
- **Pi Ads (exclusive)**: official Ads module integrated —
  availability probe, interstitial between flows, rewarded ads
  credited **only** after server-side mediator verification
  (`POST /api/ads/reward`); gated per-deployment by
  `PI_ADS_ENABLED` (mainnet). No other ad network is loaded.
- **Pi in-app installment notifications**: official Platform API
  (`/v2/in_app_notifications/notify`) schedule per tranche —
  DUE_SOON at due−14h and SETTLED at pull, both parties, exact
  pull-time figures; one-tap in-app consent + the
  `in_app_notifications` sign-in scope; honest SIMULATED records
  without a live key/consent. (`server/pi-notifications.mjs`)
- **Pi NEXT prize pledge (conditional)**: if announced a winner,
  any prize splits 50% to CoreGuard Global as financing
  pool/first partner · 25% platform
  + smart-contract development under Pi core-team guidance toward
  a supported Ecosystem application · 25% contributors, companies
  and integrations. Published on the homepage + roadmap; never a
  promise of winning.
- **Token/NFT**: roadmap only (`docs/CUBE-ENERGY-ROADMAP-2027.md`, page at
  `/roadmap.html`) — Cube Energy (CUBE, fixed 200,100,000 max supply)
  launch window targeted H2 2027 and Founder Merchant NFT Q4 2027,
  both gated on Pi Launchpad mainnet approval and listing
  requirements. No issuance, sale, or date promise exists. CUBE is
  positioned as the everyday-life energy unit (fees, rewards,
  passport, merchant credit and SAKK bond collateral) and is
  exclusively on Pi Network by permanent design — no bridge, no
  second-chain edition.

## Claim boundaries

- `VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != success`.
- A valid receipt, case or proof proves integrity of that record, not that a
  payment was safe or that an external network settled it.
- The authorization seal is an Ed25519 attestation by the CoreGuard issuer key
  after Pi identity verification. It is not a signature from a user-held private
  key; Pi Auth does not provide one.
- Settlement is checked against the Pi Platform API observation. It is not a Pi
  consensus light client and does not intercept the Pi protocol.
- The 12 adversarial tests prove the behaviours they name, in sandbox. They do
  not prove the absence of every other attack.

## Reproduce

```
npm run verify              # 669 end-to-end checks against a local sandbox server
npm run verify:assurance    # 97 checks incl. the 12 adversarial scenarios + tamper mutations + malformed fuzz
npm run check:p5            # 274 checks — all green (Arabic coverage completed for every page)
npm run smoke               # 156 checks
npm run verify:postgres     # 36 checks (needs pg + pglite)
node scripts/verify-assurance-case.mjs case.json --key <base64 SPKI>
node scripts/verify-proof.mjs proof.json --key <base64 SPKI>
```
