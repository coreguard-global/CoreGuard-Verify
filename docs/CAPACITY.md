# Capacity assessment — honest numbers (2026-12-21)

Written after a full code audit of the storage path. This page states
what the current architecture **can** carry, what it **cannot yet**,
and the upgrade path — no marketing numbers.

## What the production lanes run today

- Vercel serverless functions (auto-scaling instances, no server to
  provision) in front of **Neon Postgres**, `PI_MULTIINSTANCE=1`
  (active-active, optimistic concurrency).
- Live verification on 2026-12-21: both lanes healthy, storage
  `postgres`, mainnet receipt rows in the hundreds, state document
  small. The system is comfortable at pilot scale today.

## The three hard limits (from `server/storage.mjs`)

1. **Whole-document state.** The entire application state (facilities,
   sanads, profiles, intents, payments…) lives as one JSON document
   (`state` table, one row). Every write serializes and replaces the
   whole document under a revision CAS. Two instances writing at the
   same moment collide; one retries and folds the other's changes in
   (bounded retry), the rest answer `409` and the client retries.
   Correct, but it caps **sustained write throughput per lane** and
   grows linearly worse as state grows.
2. **All receipts in memory.** At boot every receipt row is loaded
   into `pgReceipts`, and list/read paths scan/filter that array in
   process. Fine at thousands; wrong shape at millions.
3. **Full scans on hot reads.** `computeProfile`, dashboards and
   `bnpl/mine` iterate all facilities/receipts per request. Latency
   grows with total data, not with the caller's data.

What is **not** a limit: Vercel function concurrency (instances scale
horizontally for reads that hit the in-memory snapshot), Neon storage
itself (rows scale fine), or the Pi rail (per-payment, stateless).

## Honest capacity statement

- **Today (pilot):** one partner mall, thousands of customers,
  thousands of facilities — comfortably within limits. The 20/20
  end-to-end partner journey and the 749-check suite run against this
  exact code path.
- **Tens of thousands of concurrent writers:** expect rising `409
  STATE_CONFLICT` retries and slower writes as the state document
  grows. Correctness holds (CAS + bounded retry + fold-in); latency
  degrades before correctness does.
- **Millions of registered users / hundreds of millions of rows:**
  **not supported by the current storage shape.** Anyone claiming
  otherwise without the migration below is guessing.

## Staged upgrade path (each stage is independently shippable)

1. **Receipts out of memory (stage 1, smallest):** paginated SQL
   queries (`LIMIT/OFFSET`, `WHERE receipt_id = $1`, verdict/kind
   indexes) instead of loading all rows at boot. Read endpoints keep
   their shape; memory stops growing with history.
2. **Hot collections to tables (stage 2):** facilities, sanads,
   settlement profiles, platform fees become real tables with indexes
   on `borrowerUid`, `merchantId`, `status`. `computeProfile` and
   dashboards become indexed queries instead of full scans.
3. **State document slimming (stage 3):** keep only truly global
   config in the single-row document; per-user/per-tenant state moves
   to stage-2 tables with row-level CAS. Write collisionsdrop to
   per-row contention.
4. **Read scaling (stage 4):** Neon read endpoints/replicas for
   dashboards; writes stay on the primary. Pi payment finality path
   unchanged.

## Load-testing method (when a stage lands)

- Seeded-volume runs against a staging lane: N facilities, N
  receipts, concurrent authorize/complete pairs; measure p50/p95,
  `409` rate, and state-document size. Numbers go in this file with
  the commit that produced them — never before.

## What stays true at every stage

- Permanent Postgres on both lanes (never ephemeral storage).
- Append-only sealed receipts; verification is offline and free of
  CoreGuard internals.
- Pi-only settlement; lane identity (testnet/mainnet) never mixes.
