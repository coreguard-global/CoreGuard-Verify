# Architecture decisions

Recorded 2026-12-15 after the external architecture audit. Each decision
names what we deliberately will **not** build, and why — so nobody has to
re-litigate them or, worse, build them by accident.

## ADR-001 — Consistency model: lease + locks, not CRDT

**Decision:** Money state (payments, facilities, tranches, reserve) stays
single-writer by construction: the store lease (default) or optimistic
concurrency with 409 retries (`PI_MULTIINSTANCE=1`), now complemented by
per-invoice/per-intent async mutexes around the check-then-act windows
that network awaits open, and the stuck-payment sweeper.

**Rejected:** CRDT-based replicated ledger. CRDTs give eventual
consistency for commutative data; settlement state transitions
(unpaid → paid exactly once, reserve draw/credit) are not commutative —
two concurrent completions merged by a CRDT can both look valid, which is
precisely a double-spend window. A financial ledger needs linearizable
per-object ordering, which the lease + locks already provide. CRDTs remain
appropriate for non-money collaborative data (notes, presence) if such a
surface ever appears; they will not touch money state.

**Consequence:** horizontal scaling is bounded by the single-writer lease
(or active-active optimistic mode with 409s surfaced to clients, already
implemented). The honest scaling lever is Postgres-backed storage +
short critical sections (the locks), not weaker consistency.

## ADR-002 — ZK ceremony: tooling now, ceremony when it can be real

**Decision:** The shipped Groth16 keys remain the documented single-party
**dev setup** (`zk/scripts/ceremony.mjs`, status `DEV_SETUP_NOT_AUDITED` in
its transcript). `zk/scripts/ceremony-contribute.mjs` now implements the
multi-party continuation step (Phase 1 ptau and Phase 2 zkey contributions
with hash-chained transcripts), so a real ceremony can be run with
independent contributors (e.g. Pi developer-community volunteers) without
new code.

**Rejected:** running a one-person "ceremony" and calling it trusted. One
contributor who knows their entropy adds zero security over the dev setup
and would be a false claim — worse than no ceremony.

**Production conditions (all required):** contributions from multiple
independent operators on their own machines with operator-supplied
entropy; published transcript chain that anyone can re-verify
(`snarkjs zkey verify` + hash chain); external circuit audit. Until all
three hold, ZK is described exactly as the dev ceremony it is
(`docs/ZK-DISCLOSURE.md`). No production path depends on the dev zkey
for fund safety today: receipts are sealed by Ed25519 + HMAC (+ ML-DSA),
and the ZK layer binds amounts only where explicitly invoked.

## ADR-003 — Agents advise; humans and counterparties decide

**Decision:** Risk intelligence is **advisory and deterministic**
(`assessInstallmentRisk` in `server/pi-bnpl.mjs`, served at
`GET /api/bnpl/risk-advisory`): evidence-based tiers (LOW/WATCH/HIGH) with
reasons and a suggested human action. It mutates nothing.

**Rejected:** an autonomous micro-agent that reschedules installments or
freezes plans on its own. Moving a borrower's dates without their consent
(and the seller's acceptance) would breach the plan contract the collar
and shield terms publish, create consumer-protection liability in every
jurisdiction we operate in, and make default evidence legally contestable
("the machine moved my due date"). Any future learned scoring may
prioritize human review queues; state changes stay consensual through the
existing accept flows (direct deals, early settlement) where both parties
agree on the record.

**Consequence:** the safety net is deterministic — collar bounds, reserve
circuit breaker, tranche locks, settled-evidence-only counters, and the
stuck-payment sweeper — with humans in every consequential loop.
