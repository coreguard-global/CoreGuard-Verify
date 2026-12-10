# v0.45.5 — bidirectional OpenAPI coverage, stale status labels removed everywhere

Follow-up to v0.45.4. The assurance layer itself did not change; this release
closes the two documentation-coverage gaps an audit found afterward.

## 1. OpenAPI coverage is now checked in both directions

The suite previously failed when a server route was missing from the spec.
It now also fails when the spec documents an operation with no route behind
it, so the document cannot promise what the server cannot do. Both directions
pass today: 109 routes, 109 spec operations, no duplicates, no phantom.

## 2. No stale `NOT_BUILT` / `PLAN_ONLY` claims for built surfaces

- `docs/PI-NEXT-JUDGE-DEMO-PLAN.md` and `docs/PI-NEXT-PRODUCT-REQUIREMENTS.md`
  now carry the same superseded banner as the other historical Pi plan
  documents, pointing at `docs/PI-INTEGRATION-STATUS.md`.
- `docs/PI-CAPABILITY-MATRIX.md`: A2U payments and rewarded-ads verification
  are `BUILT` (gated / by credential), not `PLAN_ONLY`; rows added for the
  unified assurance case, the durable nonce store, the Pi adapter, agent
  scopes, the `cg-proof/1` backend and the standalone verifiers. The only
  remaining `PLAN_ONLY` rows are the PiNet subdomain and mainnet settlement,
  which genuinely wait on the Pi Developer Portal and Core Team approval.
- `docs/PI-INTEGRATION.md`: the receipt-verification section now describes the
  `cg-pi-receipt/2` chain + Merkle root + Ed25519 seal (v1 HMAC receipts still
  verify), and a new section documents the `cg-assurance/1` and `cg-proof/1`
  endpoints.
- `docs/OFFICIAL-SURFACES.md`: rows added for Pi Ads rewarded verification and
  the assurance/proof layer.

A new "Documentation status" section in `npm run verify` fails if a historical
plan document loses its banner, if the status file stops naming the remaining
external gates, or if a built surface regains a `PLAN_ONLY` row.

## Verification

- `npm run verify` — **518/518** checks (previously 514).
- `npm run verify:assurance` — **45/45**.
- `npm run check:p5` — **94/94**.
- `npm run smoke` — **134/134**.
- `npm run verify:postgres` — **32/32**.

## What this release does not claim

Unchanged from v0.45.4: no live Pi mainnet payment, no deployed Soroban
contract, no ZK proof system, no external adopter, no third-party audit, no
`VERIFIED = SAFE`. See `docs/PI-INTEGRATION-STATUS.md`.
