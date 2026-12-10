# Pi Next Technical & Product Gap Audit (read-only)

> **Superseded for the built capabilities (2026-12-10).** This document records
> the pre-implementation gap analysis. Pi identity, server-side payment
> lifecycle, PIAR/1, sealed receipts, replay protection, durable nonces,
> `cg-assurance/1`, and the signed `cg-proof/1` evidence backend are now built
> and exercised by the local suite. The remaining gaps — live Pi mainnet proof,
> a deployed Soroban contract, ZK, an external adopter and a third-party audit —
> are listed in `docs/PI-INTEGRATION-STATUS.md`. Treat the `NOT_BUILT` labels
> below as historical, not current.


**Status:** read-only discovery. Not a production/conformance claim.

## Key question
Can an independent Pi app developer integrate CoreGuard into their app and protect a real payment **without** knowing CoreGuard internals or re-implementing the engine? **Answer now: not proven.**

## What CoreGuard has (read-only, not assumed)
- `coreguard-global/CoreGuard` `main`: independent verification infra. `packages/*` (e.g. `packages/cg-c95`, `packages/firewall`, `packages/provenance`, `packages/x402`, `packages/stellar`, `packages/evm`, `packages/independent-verifier`, `packages/agent-commerce`, `packages/pi-network`, `packages/pi-killer`, `packages/sdk`, `packages/adapters`, `packages/verifier`, `packages/verifier-c`, `packages/evidence`, `packages/canonical`, `packages/replay`, `packages/intent`, `packages/policy`, `packages/execution`, `packages/trace`, `packages/mandate`, `packages/recovery`, `packages/selective-disclosure`, `packages/zk-privacy`, `packages/verification-profile`, `packages/peoples-court-adapter`, `packages/job-integration`, `packages/delivery`, `packages/pricing`, `packages/badge`, ...). `spec/*`; `docs/surface-status.json`.
- `docs/surface-status.json` 3 axes: `code=BUILT|BUILT_UNVERIFIED|PLAN_ONLY|NOT_BUILT`, `execution=EXECUTED|REAL_BOOK_EXECUTED|POLICY_GATE_EXECUTED|TEST_EXECUTED|NONE`, `integration=ADOPTED|PILOT|NOT_BUILT`. `integration=ADOPTED` needs named external project + committed evidence; `PILOT` needs named partner + committed pilot. `no single combined label`. 
- `packages/pi-network/` = `index.mjs` + `sdk.mjs`, **no package.json/README**. 
- `CG-C95/1` `packages/cg-c95`, `spec/VER-1.md`, etc. 

## Gaps
1. **No independent Pi developer reproducible workflow** (P0).
2. **No working `Verified Pi Commerce` Pi app** (not a static mockup), actual Pi env, server-side lifecycle, CoreGuard connected, adversarial scenarios, independently verifiable receipts, reproducible example.
3. **No proven Pi integration**: no Pi Auth/PiNet/server-side completion evidence; `integration=NOT_BUILT`. **No Pi protocol-level interception/protection** claim. 
4. **No clean `CoreGuard-Verify`↔`CoreGuard` integration contract** (API, versioning, error/UNKNOWN mapping, boundaries).
5. **No `CoreGuard Pi Integration Kit`** quick-start + error/state docs.
6. **No user/merchant value demo**; no non-technical user explanation + verifiable technical evidence. 
7. **No production readiness**: no `VERIFIED=SAFE`; `proofBackend=NOT_BUILT`, `proofVerdict=NOT_PROVEN`, no conformance. 
8. **Scope inflation risk**: consumer+merchant+developer+AI+escrow+multi-merchant before MVP. 

## Recommendation
P0 audit (this file) → P1 Pi Integration Architecture → **P2 smallest complete working `Verified Pi Commerce`** → P3 Integration Kit → P4 successful+adversarial scenarios → P5 user/merchant → P6 judge demo. Keep AI agents post-MVP. No implementation in this phase.
