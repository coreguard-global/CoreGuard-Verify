# v0.45.3 — durable guard log, independent guard verifier, slippage and simulation coverage

This is a follow-up to v0.45.2's evidence hardening. It closes the one gap that
was still a convention rather than an enforced property: the `cg-guard` record
log had only an in-memory store, so a real deployment had no durable, verifiable
history out of the box.

## 1. Durable guard store (`server/guard-store.mjs`)

`createFileGuardStore({ path })` appends one canonical JSON record per line and
`fsync`s the file before returning, so a committed record survives a crash. On
start it:

- drops an unacknowledged partial last line (written but never `fsync`ed) rather
  than treating it as committed;
- re-verifies the whole log and refuses to open a history that does not verify,
  so a tampered log cannot be extended;
- rebuilds the chain head and every per-actor nonce.

It is honest about scope: one writer per file. Multi-process writers still need
an external lock or a database transaction, because a plain file has no
cross-process lock.

## 2. Independent guard verifier (`scripts/verify-guard.mjs`)

A standalone verifier that imports no CoreGuard code. It re-derives the
canonical encoding and recomputes:

- every record `id` from its canonical core;
- every `prev` chain link;
- every per-actor nonce;
- every `preHash` from the recorded input and every `postHash` from the recorded
  output;
- optional Ed25519 seals against a key supplied on the command line.

```
node scripts/verify-guard.mjs guard.ndjson
node scripts/verify-guard.mjs guard.ndjson --key <base64 SPKI>
```

Exit code is 0 only when every record holds up.

## 3. Slippage and simulation-to-execution

The two scenarios named in the critique are now explicit tests and documented
guard semantics:

- **Slippage:** the approved input and the simulated output (including a
  minimum-out) are committed at approval time; a settlement below that minimum
  is recorded `ROLLED_BACK` (or `OUTPUT_MISMATCH`), never `COMMITTED`.
- **Simulation vs execution:** the simulated result is committed as
  `expectOutput`; a divergent execution is refused and recorded
  `OUTPUT_MISMATCH` with `rollbackAvailable: false`, so the divergence is
  visible.

The guard proves what this process compared and recorded. It does not claim to
be the settlement network, and it does not claim a deployed Soroban contract.

## Verification

- `npm run verify` — **499/499** checks, including the durable reload, the
  independent verifier (accept + tampered rejection), and the two scenario
  tests.
- `npm run check:p5` — **94/94**.
- `npm run smoke` — **134/134**.
- `npm run verify:postgres` — **32/32**.

## Critique checklist

| # | claim | how this release answers it |
| --- | --- | --- |
| 1 | commitment before execution, then compare after | accurate; v2 receipts and `cg-guard` both bind the input, execute once, bind the output |
| 2 | output PDF/JSON unnecessary on a deterministic chain | not applicable: no PDF exists, no blockchain in this payment path, and the JSON receipt is what a third party re-hashes |
| 3 | a smart contract (ExecutionGuard) is the answer | partially: `cg-guard` implements the semantics off-chain and documents the on-chain mapping; no contract is deployed |
| 4 | replay/auth gaps | already handled by sequential nonces, `/v2/me` and signed acknowledgements; `cg-guard` applies the same nonce discipline |
| 5 | DEX slippage | covered as guard semantics: a result below the approved minimum is refused (`ROLLED_BACK`), not accepted |
| 6 | execution diverging from off-chain RPC results | covered as guard semantics: `expectOutput` commits the simulated result and a divergence is refused (`OUTPUT_MISMATCH`) |

## What this release does not claim

- No Soroban contract is deployed; `cg-guard` is off-chain and the on-chain
  adapter is described, not shipped.
- A guarded record does not prove that an external network settled a payment.
- The file store is durable for a single writer; multi-writer atomicity needs a
  database transaction or a lock.
- A full receipt audit remains O(n); only per-step Merkle inclusion is O(log n).
