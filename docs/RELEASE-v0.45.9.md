# v0.45.9 — Postgres-backed assurance store, event-chain head binding, exhaustive tamper mutations

Two core strengthenings, both found by testing cross-instance behaviour
rather than by reading the code:

## 1. Assurance cases now follow the main storage backend

When `PI_STORE=postgres`, cases and their events live in Postgres
(`assurance_cases`, `assurance_events` with an append-only trigger
installed by `initStorage`), instead of a local SQLite file or — on
serverless hosts with an ephemeral filesystem — volatile memory.

- Same constraints, enforced by the database: `UNIQUE(actor, nonce)`,
  `UNIQUE(idempotency_key)`, case primary key. A cross-process nonce race
  loses at the constraint and is reported as `NONCE_REUSED`.
- Read-through freshness: `get`/`findByIdempotencyKey`/`put` consult the
  database row, so another instance's execute/settle is never masked by a
  stale cache (the mutation/cross-instance tests caught exactly this
  failure mode first).
- `npm run verify:postgres` now drives the full flow across two instances
  sharing one database: authorize on A → execute on B → settle on B →
  verify settled on A. (Settlement completes on the executing instance
  because the sandbox Pi ledger is per-process; in live mode the transport
  is the shared Platform API.)

The store contract became async-capable (`authorizeCase`/`settleCase` now
await store operations); the memory and SQLite stores are unchanged
semantically.

## 2. Event-chain truncation is now detectable

The new tamper-mutation section edits 32 fields across a case, a receipt
and a proof — and immediately found that deleting the last case event
passed verification: a truncated chain is still an internally consistent
prefix. Fixed properly, not by special-casing the test:

- the verification result now binds `eventsHead` (the event-chain head at
  settle time) inside its sealed core, mirrored by the standalone
  verifier;
- verification also requires the execution/settlement events implied by
  the elements present to actually exist in the trail.

## Verification

- `npm run verify` — **523/523** checks.
- `npm run verify:assurance` — **77/77** (was 45; +32 tamper mutations).
- `npm run verify:postgres` — **36/36** (was 32; +4 cross-instance assurance).
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

Unchanged: no deployed Soroban contract, no live mainnet Pi payment proof,
no ZK proof system, no `VERIFIED = SAFE`. In live mode the Pi transport
state is the Platform API's; the sandbox ledger remains per-process by
design.
