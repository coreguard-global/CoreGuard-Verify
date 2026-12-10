# v0.45.6 — assurance acceptance mapping: every previous NOT_BUILT row answered with evidence

This release adds no new runtime behaviour. It adds the auditable mapping the
review asked for: each row of the old status table (`NOT_BUILT` /
`NOT_PROVEN`), each of the five layers, each technical solution, the five
linked elements, the failure policy and all twelve adversarial scenarios —
mapped to the implementing file and the executed check.

## `docs/ASSURANCE-ACCEPTANCE.md`

- Previous table → current status per row, with the scope limits stated next
  to the claim (proof backend is signed Merkle inclusion, not ZK;
  authorization provenance is Pi-session + issuer seal, not a user-held key
  Pi Auth does not issue).
- L1–L5 → modules and their independent checks. L3 keeps the Pi Payment
  Adapter and the Soroban guard semantics as two distinct paths; no Soroban
  contract is deployed and none is claimed.
- The ten problem/solution rows → mechanism + test section.
- The five elements (`intent_commitment`, `authorization_proof`,
  `execution_commitment`, `settlement_evidence`, `verification_result`) and
- the failure policy (`UNKNOWN` stays `PENDING_RECONCILIATION`, `BLOCKED`
  is terminal, `SETTLED` is immutable).
- The twelve adversarial scenarios by name, each with what it asserts.
- The remaining external items, listed as not done: live mainnet Pi proof,
  Developer Portal redirect registration, deployed Soroban contract, ZK
  system, external adopter, third-party audit.

`npm run verify` now fails if the mapping stops naming all five elements,
the layers, the failure policy, the previous-table rows, or any of the
twelve scenarios — so the acceptance evidence cannot silently rot.

## Verification

- `npm run verify` — **520/520** checks (previously 518).
- `npm run verify:assurance` — **45/45**.
- `npm run check:p5` — **94/94**.
- `npm run smoke` — **134/134**.
- `npm run verify:postgres` — **32/32**.

## What this release does not claim

Unchanged: no live Pi mainnet payment, no deployed Soroban contract, no ZK
proof system, no `VERIFIED = SAFE`. See `docs/ASSURANCE-ACCEPTANCE.md` §7.
