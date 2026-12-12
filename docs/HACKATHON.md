# Hackathon evidence map — every claim, with its receipt

For Pi Network judges: each positioning claim below points at the code
that implements it and the test that proves it. Anything that still needs
Pi's side (accounts, review, mainnet opening) is marked EXTERNAL — this
repo does not claim decisions that are not CoreGuard's to make.

## The 2-minute judge path

```sh
PORT=3000 npm start          # sandbox lane; no Pi keys needed
# open http://127.0.0.1:3000/demo.html in a browser (or Pi Browser)
```

On `/demo.html`: environment is labelled (server mode, Pi Browser
detected, SDK loaded), then one button runs: sign-in → intent →
deterministic authorization → completion → receipt → **replay** (same
receipt verified twice, identical digest) → **daily anchor** (root over
today's receipts, re-verified). In Pi Browser with a live server the
payment goes through the Pioneer wallet; anywhere else the sandbox lane
drives the same server calls and the page says so.

Offline equivalents:

```sh
npm run test:sdk             # SDK: verify, replay determinism, tamper BLOCK, wallet guard
npm --prefix sdk run demo
npm run test:robot           # guard, ZK, PQ signatures/seals (110 tests)
npm run test:pq              # XMSS + XMSS^MT + ML-KEM + ML-DSA + SLH-DSA (74 tests)
npm run verify               # 294 end-to-end checks (server on :3000)
```

## Claim → evidence

| Claim | Status | Where | Proof |
| --- | --- | --- | --- |
| Pi transaction verification: deterministic replay before settlement, fail-closed | **BUILT** | `sdk/src/index.js` (`verifyPiTransaction`, `replayPiVerification`), server authorize path | SDK tests (PASS, replay digest identical, tampered amount BLOCK, unpinned/expired/malformed BLOCK); 269-check suite incl. duplicate-payment replay |
| Pi wallet DApp execution proof | **BUILT (authorization half)** | PIAR/1 receipts (`executionProof: NOT_INCLUDED` is explicit), completion receipts + Horizon read-back (`PI_HORIZON_VERIFY=1`) | PIAR/1 suite 80/0; suite checks unconfirmed → UNKNOWN, never ALLOW |
| Pi agent transactions proof | **BUILT** | Robot Payment Guard: capability tokens, sensor-bound authorization, chained completion receipts, delegated fleet chain | Robot suite 98/0 incl. replay, delegation attenuation/revocation, offline sync, guard-signed ZK binding |
| Pi mainnet anchor (prepared for mainnet opening) | **PREPARED, not posted** | Daily signed Merkle anchor (`GET /api/anchor`, witness publish), bundle script `scripts/mainnet-anchor.mjs`, runbook `docs/MAINNET-ANCHOR.md` | Anchor verify checks in main suite; bundle script refuses malformed anchors. Posting to mainnet needs mainnet opening + owner wallet — EXTERNAL |
| Pi ecosystem apps use the CoreGuard SDK | **BUILT** | `sdk/` — zero-dep `verifyPiTransaction` / `replayPiVerification`, browser + Node | SDK tests 4/0 + demo; PIAR/1 core is the shared verifier, so app and server agree byte-for-byte |
| Pi Browser DApps / wallet apps integrate | **BUILT (transport)** | Official Pi SDK wrapper (`public/js/pi-sdk.js`, `sdk.minepi.com`), full Platform transport (authenticate, payments, incomplete-payment resume, A2U), judge demo page | Suite covers sandbox lane end-to-end; live lane needs a registered app + Pi Browser — EXTERNAL (see `docs/SUBMISSION.md`) |
| Applications reference CoreGuard for execution auditability | **BUILT** | Append-only evidence receipts, daily anchor + external witness, offline Python verifier with JS parity, selective/ZK disclosure (incl. issuer-attested amount proof) | Main suite 269/0; Python 21/0; anchor verify; disclosure tests in robot suite |
| Customers: wallets, DApps, ecosystem services | **addressable, not claimed** | x402 facilitator + batch settlement, OpenAPI (48 paths, drift-tested), MCP servers (stdio/HTTP) for agents | x402 32/0; OpenAPI drift test in suite. No customer is claimed before one exists |

The seven-rung Pi killer ladder (Commerce Shield → Wallet guard →
Verified badge → Execution-truth → Browser overlay → Mainnet anchor →
Attestation service) is pinned with honest per-rung statuses in
`docs/PI-KILLER-FEATURES.md` — BUILT rungs ship with tests, unshipped
rungs stay DRY_RUN/PLAN_ONLY.

Post-quantum layer (differentiator, honestly scoped): XMSS-SHA2 hybrid
signatures (RFC 8391), ML-DSA lattice signatures (FIPS 204), SLH-DSA hash-only signatures
(FIPS 205), and ML-KEM hybrid seals (FIPS 203) — all NIST
ACVP-validated — in `pq/` — see `docs/POST-QUANTUM.md`. QKD is reported as
hardware-only, never simulated.

## What a reviewer can break (please try)

`/attack.html` runs the built-in attack scenarios (tampered receipts,
replay, wrong destination/amount, expired keys) against the live server
and shows each one BLOCKing. The standalone verifier
(`scripts/verify-receipt.mjs`) re-checks a receipt without importing
CoreGuard code; CI proves it rejects an edited receipt.

## EXTERNAL — needs Pi / the owner, not code

From `docs/SUBMISSION.md` and `docs/OFFICIAL-SURFACES.md`: Developer
Portal registration and domain validation, Ecosystem listing review, a
real Pi Browser + wallet session, live testnet settlement, mainnet
opening and approval, OM1/RoboPay hardware, and any partnership or
funding decision. The listing pack (`submissions/pi-app/`), OM1 mode
package (`submissions/om1/`), and outreach pack
(`submissions/openmind/`) are prepared and validated
(`npm run check:submission`, 29/0) — sending them is the owner's step.

No outcome is guaranteed by this document: not listing, not a prize, not
partnership. What is guaranteed is narrower and checkable: every BUILT
row above runs, tests green, in an offline sandbox today.
