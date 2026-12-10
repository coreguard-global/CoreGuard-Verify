# v0.45.8 — README evidence block: verify it yourself, no trust required

Documentation-only change. The top of the README now carries a compact
"Verify it yourself" block — the live testnet URL, the CI workflow link,
the exact commands that reproduce every claim (`npm run verify`,
`npm run verify:assurance`, and the three standalone verifiers), the
signed-release link, and pointers to the two acceptance documents
(`docs/ASSURANCE-ACCEPTANCE.md`, `docs/CRITIQUE-RESPONSE.md`).

The block deliberately hardcodes no test count: the commands print their
own totals, so the page cannot go stale when the suite grows.

## Verification

- `npm run verify` — **523/523** checks (unchanged).
- CI green on the pull request and on `main` after merge.

## What this release does not claim

Unchanged: no deployed Soroban contract, no live mainnet Pi proof, no ZK
proof system, no `VERIFIED = SAFE`.
