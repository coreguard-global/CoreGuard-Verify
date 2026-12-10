# Pi Next — Judge Feedback Integration & Product Validation Requirements

> **Superseded for the built capabilities (2026-12-10).** This records the
> pre-implementation product requirements. Pi identity, the server-side payment
> lifecycle, PIAR/1 authorization, sealed evidence receipts, replay protection,
> durable nonces, `cg-assurance/1` and the signed `cg-proof/1` evidence backend
> are now built and exercised by the local suite. The remaining items are
> external: a live Pi mainnet proof, Developer Portal registration, a deployed
> Soroban contract, ZK, an external adopter and a third-party audit. Current
> truth: `docs/PI-INTEGRATION-STATUS.md`.


## Strategic objective
`CoreGuard Verify` must demonstrate **practical, working integration with Pi**, proving a Pi app can integrate CoreGuard to improve payment integrity, execution verification, and user trust — not just present security architecture. Not claiming it is already working.

## CoreGuard split
- `CoreGuard` = independent multi-ecosystem **trust infrastructure / engine**. 
- `CoreGuard-Verify` = standalone **commercial product** `coreguard-global/CoreGuard-Verify`. 
- Do not copy/reimplement CoreGuard security logic; no modify `CoreGuard` engine without review/approval; no assume capabilities without inspecting interfaces/evidence; clean integration boundary; Pi adapter; Stellar/Ethereum later; secrets server-side; **no Pi protocol-level interception/protection**. 
- Pi Network = **first commercial application environment**, **not exclusive target architecture**. 
- `integration=NOT_BUILT` until named evidence. `VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != VERIFIED`. no production claim. 

## Core product: Verified Pi Commerce — Secure Checkout Demonstration
A working Pi app (not a static mockup), actual available Pi payment env:
1. Pi user authentication. 2. Merchant invoice creation (50 Pi). 3. Pi payment initiation + official server-side lifecycle. 4. Pre-execution authorization + policy verification via CoreGuard. 5. Server-side payment completion + verification. 6. Intent-to-execution consistency. 7. Replay + duplicate-payment protection. 8. `Evidence Receipt`. 9. Independent receipt verification. 

## `ALLOW / BLOCK / UNKNOWN`
Unknown/missing/incomplete evidence **never** successful. No fake success. 

## Rejection scenarios (required)
Modified amount (50→100 Pi). Modified recipient. Duplicate payment request. Replayed authorization. Uncertain payment result. Missing/incomplete execution evidence. Verification service failure. `UNKNOWN != success`. 

## Three experiences (no 1000-line reading)
User: pay + see status + verification receipt. Merchant: invoice + payments + evidence. Developer: integrate via API/SDK + reproducible workflow. 

## Pi Next Integration Kit
Documented API endpoints. Integration examples. Working reference app. Developer quick-start. Error + verification-state docs. Clear `Pi Platform APIs` vs `CoreGuard` boundary. Independent dev can reproduce without CoreGuard internals or engine rebuild. 

## Scope discipline
Before submission: integrated commerce + actual Pi integration + testable developer interface. Post-proof: AI Agent Gateway, wider SDK, multi-merchant, other networks. **Not** consumer+merchant+developer+AI+escrow+multi-merchant in one MVP. 

## P0..P6
P0 inspect current CoreGuard + reuse. P1 Pi Integration Architecture. P2 working `Verified Pi Commerce`. P3 Integration Kit. P4 payment+verification+rejection. P5 user+merchant. P6 judge demo + submission. Independent stage after Technical Audit. 

## Acceptance
Working Pi app, actual Pi integration, correct server-side lifecycle, CoreGuard connected, successful+adversarial scenarios, independently verifiable receipts, reproducible developer example, no unsupported claims. **No `PASS=SAFE`, no production, no `proofBackend`, no `proofVerdict=NOT_PROVEN` override.** 

## Org structure
`coreguard-global/CoreGuard` unchanged engine. `coreguard-global/CoreGuard-Verify` standalone. `CoreGuard-Integration-Kit` optional later. No secrets. 
