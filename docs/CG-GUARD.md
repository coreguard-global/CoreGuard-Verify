# cg-guard: guarded operations with input/output binding

`server/cg-guard.mjs` is a small, platform-neutral primitive for one question:

> Did this effect run against exactly the input the user approved, and did it
> produce exactly the output the user expected — once?

It is the off-chain reference implementation of the same *idea* the community
proposal called **ExecutionGuard**: commit to the input (`pre_hash`), run the
effect once, commit to the output (`post_hash`), and refuse to record success if
either commitment disagrees. The difference is honesty about scope: a guarded
record can only prove what this guard decided and recorded. It cannot prove
that an external payment network settled, and it does not pretend to be a
consensus system.

## Lifecycle

```
approve  ->  preHash  = H(cg-guard/1:input  | actor, operation, nonce, input)
execute  ->  the effect runs exactly once
verify   ->  postHash = H(cg-guard/1:output | actor, operation, nonce, preHash, output)
commit   ->  append a chained record; advance the actor's nonce atomically
rollback ->  on an expected-output mismatch, undo the effect when a rollback
             function was supplied and record ROLLED_BACK
```

Two failure modes are explicit and recorded, never hidden:

| outcome | when |
| --- | --- |
| `COMMITTED` | input matched the approval and output matched the expectation (or no expectation was supplied) |
| `ROLLED_BACK` | output did not match; the caller's rollback ran successfully |
| `OUTPUT_MISMATCH` | output did not match and no rollback was available |
| `FAILED` | `execute` threw; the failure itself is recorded so the audit log is complete |

An input mismatch is refused **before execution** (`INPUT_MISMATCH`) and leaves
no record, because nothing happened.

## Record shape

```json
{
  "v": "cg-guard-record/1",
  "actor": "agent_42",
  "operation": "pay",
  "nonce": 7,
  "input": { "amountPi": 5, "payee": "G..." },
  "preHash": "…64 hex…",
  "postHash": "…64 hex…",
  "output": { "paid": true, "txid": "…" },
  "outcome": "COMMITTED",
  "at": "2026-12-10T13:00:00.000Z",
  "prev": "…previous record id or null…",
  "id": "…sha256 of the canonical record core…",
  "seal": { "alg": "ed25519", "publicKey": "…", "value": "…" }
}
```

`id` is `SHA-256(canonical(core))`, and `prev` links each record to the one
before it. Editing, reordering, or splicing records breaks `verifyGuardLog`.
Per-actor nonces start at 1 and must be strictly sequential; the store contract
makes the append and the nonce advance one atomic step.

## Usage

```js
import {
  createGuard,
  createMemoryGuardStore,
  inputCommitment,
} from '../server/cg-guard.mjs';

const store = createMemoryGuardStore();
const guard = createGuard({ store });

// What the user approved, computed once at approval time:
const approved = inputCommitment({
  actor: 'agent_42',
  operation: 'pay',
  nonce: 1,
  input: { amountPi: 5, payee: 'GPAYEE' },
});

// Later, the agent submits the payment:
await guard.run({
  actor: 'agent_42',
  operation: 'pay',
  input: { amountPi: 5, payee: 'GPAYEE' },
  expectInput: approved,
  expectOutput: expectedPostHash, // optional
  execute: async ({ nonce }) => {
    const txid = await pay({ amountPi: 5, payee: 'GPAYEE' });
    return {
      output: { paid: true, txid, nonce },
      rollback: async () => refund(txid), // optional
    };
  },
});
```

`verifyGuardLog(records, { publicKey, hmacKey })` checks every record's hash,
chain link, nonce order, input/output commitments and optional seals, and
returns `{ valid, failures, records }`.

### Durable log and independent verifier

`createMemoryGuardStore` is only for tests. `server/guard-store.mjs` adds a
file-backed store that appends one canonical JSON record per line, `fsync`s the
file before returning, drops an unacknowledged partial last line after a crash,
and rebuilds its head and per-actor nonces from the log on start. It refuses to
open a log that does not verify, so a tampered history cannot be extended.

`scripts/verify-guard.mjs` verifies a log with **no CoreGuard code at all** — it
re-derives the canonical encoding, every `id`, every chain link, every nonce,
and every input/output commitment:

```
node scripts/verify-guard.mjs guard.ndjson
node scripts/verify-guard.mjs guard.ndjson --key <base64 SPKI>
```

It exits non-zero on any disagreement. The suite spawns it against a durable
log, then edits one record and confirms the verifier refuses it.

### Slippage and simulation-to-execution

The same primitive answers the two scenarios a community reviewer raised:

- **A swap that settles below the approved minimum.** The approval commits the
  input and the simulated output (`minOut`); if the executed output differs,
  the guard records `ROLLED_BACK` (or `OUTPUT_MISMATCH`) and never `COMMITTED`.
- **An invocation that differs from its simulation.** The simulated result is
  committed as `expectOutput`; a divergent execution is refused and recorded as
  `OUTPUT_MISMATCH` with `rollbackAvailable: false`, so the divergence is
  visible instead of hidden behind a success.

These are guard semantics, not a claim that a Pi payment settles on-chain: the
guard proves what this process compared and recorded. It is the off-chain
sibling of an on-chain wrapper, usable by any caller that needs input binding
and single execution.

## Why not just a smart contract?

For a chain-native effect, a contract wrapper is the right tool: the chain gives
atomicity and consensus for free. `cg-guard` answers a different deployment
reality — the payment flow here is authorized and attested off-chain (Pi
Platform API, server-side `/v2/me`, signed acknowledgements and receipts). There
is no Soroban contract in that path to wrap.

The record shape is deliberately portable. An on-chain adapter can store the
same three values (`preHash`, `postHash`, actor/nonce) and enforce the same
comparison:

```
// Conceptual Soroban-style wrapper; not deployed by this repository.
fn guarded_call(env, actor, op, approved_pre: BytesN<32>, approved_post: Option<BytesN<32>>, args) {
    let nonce = next_nonce(env, actor);            // sequential, persistent
    let pre = sha256(canonical(actor, op, nonce, args));
    require!(pre == approved_pre, "input mismatch");
    let out = invoke_target(env, args);            // rolls back on panic
    if let Some(expected) = approved_post {
        require!(sha256(canonical(actor, op, nonce, pre, out)) == expected, "output mismatch");
    }
    record(env, actor, nonce, pre, out);
}
```

That wrapper gives atomic rollback by chain semantics. The off-chain guard gives
the same comparison and an auditable chained log, but rollback is only as strong
as the caller's rollback function. The two are complementary, not substitutes.

## Honest limits

- **No execution proof from the guard alone.** A `COMMITTED` record proves that
  this process ran the callback and observed the output it recorded. Independent
  settlement evidence is still required.
- **Rollback is caller-supplied.** If no rollback is passed, an output mismatch
  is recorded as `OUTPUT_MISMATCH` and the effect is not undone.
- **The store is the trust boundary.** `createMemoryGuardStore` is for tests;
  `createFileGuardStore` is durable for a **single writer**. Multi-process
  writers still need an external lock or a database transaction (a row + nonce
  update in one transaction), because a plain file has no cross-process lock.
- **Nonces order requests, they do not make them idempotent.** A retried call
  gets the next nonce and is a new operation unless the caller reuses the same
  approved `preHash`, which then fails with `INPUT_MISMATCH`.
- **Canonical encoding is strict.** `undefined`, functions, `NaN`, `Infinity`
  and non-plain objects are refused rather than silently changed. Callers must
  serialise those explicitly.

## Tests

`scripts/verify-all.mjs` proves: an approved input executes once; a stale
approval cannot authorize a different amount; a post-condition mismatch rolls
back and records `ROLLED_BACK`; a swap below its approved minimum and an
invocation that differs from its simulation are both refused and recorded; the
durable store reloads the same head and nonces; the independent verifier accepts
the log and refuses an edited record; edited or reordered in-memory records are
rejected. The core module has no runtime dependency beyond `node:crypto` and
`server/canonical.mjs`.
