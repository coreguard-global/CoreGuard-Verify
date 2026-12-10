# Pi Integration Architecture

> **Historical plan, partially implemented.** This document described the target
> before the work landed. The current per-capability code/execution status and
> the remaining external gates are in `docs/PI-INTEGRATION-STATUS.md`; the
> unified assurance layer is in `docs/UNIFIED-ASSURANCE.md`. Where the two
> disagree, the status file and the code win.

**Status:** partially implemented and exercised in sandbox; live device proof,
a deployed Soroban contract and an external adopter are still absent.

## Boundary
- `CoreGuard-Verify` consumes `CoreGuard` via clear integration APIs; no copy/duplicate verification; no engine rewrite; no `CoreGuard` modification for Pi unless reviewed/approved.
- Pi-specific logic isolated behind `PiNetworkAdapter`. `CoreGuard` engine has no Pi logic.
- `CoreGuard-Integration-Kit` (API+SDK+examples) may live in `CoreGuard-Verify` initially.
- Future Stellar/Ethereum/other adapters.

## Components (CoreGuard Verify standalone)
Consumer `Pay & Verify`. Merchant `Commerce Hub`. Developer `API & SDK`. (AI Agents `Policies & Approval` **post-MVP**, not blocker.)
`CoreGuard Integration Layer` = adapters + API contracts + verification client → `CoreGuard Engine`.
`Pi Network Adapter` = Pi Auth + Pi Payments + PiNet. Secrets + privileged ops **server-side**.

## Pi payment flow (implemented in sandbox; live device proof pending)
1. user Pi auth. 2. merchant invoice (50 Pi). 3. Pi payment initiation. 4. CoreGuard pre-execution authorization + policy + intent checks. 5. `ALLOW` → official Pi server-side completion. 6. CoreGuard verify actual execution vs authorized. 7. `Evidence Receipt`. 8. independent verification. `BLOCK`/`UNKNOWN` → no success.

## `CoreGuard Integration Contract` (to pin)
Which `CoreGuard` package/API/version; `authorize`, `verify-execution`, `receipt`, `verify-receipt`; `ALLOW/BLOCK/UNKNOWN`; `UNKNOWN != success`; canonicalization `schemaVersion`; error mapping; `proofBackend=cg-proof/1` (signed Merkle inclusion, not ZK; `proofVerdict=PROVEN` covers evidence integrity only); no `VERIFIED=SAFE`.

## `Pi Integration Design` (to verify, not assumed)
Pi Auth API. Pi payment API + **server-side completion** + PiNet. Pi app id + server secret **server-side, not in repo**. Pi app registration requirements. What Pi verifies vs what CoreGuard verifies. No Pi protocol-level interception.

## Non-negotiables
No `UNKNOWN`/missing evidence/verification error → success. No `PASS=SAFE`. No `production`. No secrets in repo. No protocol-level claim. Payment secrets server-side.
