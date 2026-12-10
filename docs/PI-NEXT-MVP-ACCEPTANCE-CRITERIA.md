# Pi Next MVP Acceptance Criteria

> **Superseded for the built capabilities (2026-12-10).** This document records
> the pre-implementation gap analysis. Pi identity, server-side payment
> lifecycle, PIAR/1, sealed receipts, replay protection, durable nonces,
> `cg-assurance/1`, and the signed `cg-proof/1` evidence backend are now built
> and exercised by the local suite. The remaining gaps — live Pi mainnet proof,
> a deployed Soroban contract, ZK, an external adopter and a third-party audit —
> are listed in `docs/PI-INTEGRATION-STATUS.md`. Treat the `NOT_BUILT` labels
> below as historical, not current.


**Not claiming any are met yet.**

## Product
- [ ] working `Verified Pi Commerce` Pi app (not static mockup). 
- [ ] actual Pi payment environment. 
- [ ] CoreGuard `CoreGuard-Verify` standalone repo; `CoreGuard` unchanged. 
- [ ] no copy/reimplement CoreGuard verification. 
- [ ] no Pi-specific logic in CoreGuard engine. 
- [ ] secrets server-side. 

## Payment + verification scenarios
Successful:
- [ ] authorized payment (50 Pi) + `ALLOW`. 
- [ ] server-side completion + actual-vs-authorized match. 
- [ ] `Evidence Receipt` + independent verification. 

Adversarial:
- [ ] modified amount (50→100). 
- [ ] modified recipient. 
- [ ] duplicate payment request. 
- [ ] replayed authorization. 
- [ ] uncertain payment. 
- [ ] missing/incomplete execution evidence. 
- [ ] verification service failure. 
- [ ] `UNKNOWN`/missing evidence != success. 

## Three experiences
- [ ] user `Pay & Verify`. 
- [ ] merchant invoices + payments + evidence. 
- [ ] independent developer API/SDK reproducible integration. 

## `CoreGuard Pi Integration Kit`
- [ ] documented API. 
- [ ] examples. 
- [ ] working reference app. 
- [ ] quick-start. 
- [ ] error + verification-state docs. 
- [ ] `Pi` vs `CoreGuard` boundary. 

## Boundaries
`VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != VERIFIED`, `integration=NOT_BUILT` until evidence, `proofBackend=NOT_BUILT`, `proofVerdict=NOT_PROVEN`, `L4=RESEARCH / NOT CLAIMABLE`, no production, no `Pi protocol-level interception/protection`, no customers/funding/partnerships/incubation. 

## Stop conditions
`UNKNOWN`/missing evidence/verification error → not success. Founder approval before implementation/scope/security/release/external claims. 
