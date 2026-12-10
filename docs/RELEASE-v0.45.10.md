# v0.45.10 — live re-read idempotency in the Pi adapter, money-bucket rate limits for assurance, malformed-input fuzz

Third core-hardening round. No protocol changes; three real gaps closed:

## 1. The Pi adapter re-reads live state before approving

Execution used to approve unconditionally after the per-process attempts
cache. Across instances (or after a crash between approve and recording),
the same payment could be approved twice — a repeated money mutation.

In live mode the adapter now re-reads the payment from the Platform API
first: already `approved` or `completed` returns the observed state as a
duplicate with **no second approve**; a failed re-read propagates and
approval is refused rather than guessed. The gate is live-only because the
sandbox transport reports `approved` from its simulated ledger entry
before `approve()` runs, so its state cannot distinguish the two cases.
Covered by stub-transport checks (pending → one approve; approved →
zero; completed → zero, duplicate).

## 2. Assurance money routes join the money rate-limit bucket

`rateKind` previously classified `/api/assurance/*` mutations as generic
reads (the loosest bucket). Authorize/execute/settle now share the
per-session/per-IP **money** budget with `/api/payments/*`, reads and
`/api/assurance/verify` stay in the read bucket, and `POST /api/proof/build`
(a signing operation) is a write. Proven behaviourally on a spawned
server with a 4-per-session money budget: a session that spent 1 gets
three handler 404s through, then a 429 before the handler runs.

## 3. Malformed inputs are refusals, not crashes

All three standalone verifiers gain an `uncaughtException` guard that
prints the verdict (`NOT ACCEPTED` / `NOT PROVEN — malformed input
refused: …`) and exits 1 with no stack trace. The assurance suite fuzzes
every verifier (server functions and CLIs) with nulls, numbers, strings,
arrays, empty objects and wrong-typed fields: all must refuse gracefully.

## Verification

- `npm run verify` — **524/524** checks (previously 523).
- `npm run verify:assurance` — **97/97** (was 77: +3 live re-read, +17 malformed).
- `npm run verify:postgres` — **36/36**.
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

Unchanged: no deployed Soroban contract, no live mainnet Pi payment proof,
no ZK proof system, no `VERIFIED = SAFE`. The live re-read path is covered
by a stub transport; a real Platform API double-approve response cannot be
exercised without live credentials.
