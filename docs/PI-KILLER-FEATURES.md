# Pi Killer Features — seven-rung ladder (pinned)

The same ladder shape used for Core and Stellar, pinned here for Pi.
Statuses are carried honestly: **BUILT** (code + tests in this repo),
**PREPARED** (ready, waiting on an external event), **PROTOTYPE**
(running demo form, not yet a product surface), **PLANNED** (not
shipped — carried as DRY_RUN / PLAN_ONLY until it is). Nothing PLANNED
is claimed built, and nothing here claims a Pi mainnet transaction,
partnership, listing, or prize.

## The seven rungs

| # | Rung | Status | Evidence in this repo |
| --- | --- | --- | --- |
| 1 | **Pi Commerce Shield** — reserve-before-sign + receipts for Pi merchant payments | **BUILT** | Server intent locks amount/payee/nonce before any Pi approval (`POST /api/intents`, `/api/payments/authorize`); approval only after ALLOW; sealed evidence receipts. No custody, sandbox/live labelled. Main suite 269 checks. |
| 2 | **Pi Wallet & Browser DApp guard** — firewall policies before a DApp asks the wallet to sign | **BUILT** | `evaluateWalletSignPolicy` in the SDK + browser twin `public/js/wallet-guard.js` (`guardCreatePayment` never invokes the wallet on BLOCK_SIGN). Amount cap, pinned destinations, network match, memo limit — fail-closed. SDK tests (incl. browser/SDK parity). |
| 3 | **Verified merchant badge** | **BUILT** | `GET /api/badge/:invoiceId` renders from settled receipts only; `public/embed-badge.js` renders nothing when unverified or on any fetch failure. |
| 4 | **Execution-truth layer** — intent → policy → commitment → receipt → verifier → anchor | **BUILT (testnet/sandbox), PREPARED for mainnet** | The judge demo (`/demo.html`) runs the ladder live; anchor + bundle script prepared. No Pi mainnet TX verified yet — that step is Pi's opening, not ours to claim. |
| 5 | **Pi Browser verification overlay** | **PROTOTYPE** | `public/js/overlay.js` floating verification-state chip (fail-closed UNKNOWN until `/api/config` answers), embedded on the demo page. Third-party DApp embedding awaits partner rollout. |
| 6 | **Pi mainnet commitment anchor** | **PREPARED_NOT_POSTED** | `scripts/mainnet-anchor.mjs` + `docs/MAINNET-ANCHOR.md` runbook; daily signed root + external witness shipping today. Posting waits for mainnet opening + owner wallet. |
| 7 | **Attestation service** (B2B for merchants, wallet operators, DApp publishers) | **BUILT** | Signed attestations over verified receipt sets, fail-closed at issuance (empty/tampered/duplicate sets refuse) and offline-verifiable by anyone: `attestation/` library core plus hosted endpoints in this server (`POST /api/attestations` owner-only, `GET /api/attestations/:id`, `POST /api/attestations/verify`). Multi-tenant accounts/billing remain deployment work for whoever hosts it. |

## Extensions beyond the seven

| Rung | Status | Note |
| --- | --- | --- |
| Cross-network anchor (Core + Stellar + Pi) | **PREPARED for Pi** | The pattern is proven on Core (chain 1116) and Stellar (Soroban) in their sibling CoreGuard repos — not claimed as executed from this repo. Pi side prepared as rung 6. |
| Pi ecosystem attestation network (oracles, data services, escrow, agent platforms issuing execution attestations) | **PLANNED** | Depends on rung 7 shipping as a service. Nothing claimed until then. |

## How the rung states are kept honest

- A rung moves to BUILT only when code, tests, and docs land together
  in a merged release (see `docs/CODE-REVIEW.md` for the per-feature
  record and `docs/HACKATHON.md` for the claim→evidence map).
- PREPARED items refuse to overclaim by construction: the anchor bundle
  literally carries `status: PREPARED_NOT_POSTED` and `txid: null`.
- The overlay and badge share one rule: when verification state is
  unavailable, they say UNKNOWN / render nothing — never a borrowed green.
- `VERIFIED != SAFE`, `PASS != executed`, `UNKNOWN != success` —
  everywhere, including on the rungs above.
