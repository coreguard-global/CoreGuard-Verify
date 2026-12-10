# Unified Execution Assurance (`cg-assurance/1`)

**Status:** built and exercised. Sandbox execution is proven end-to-end; live Pi
settlement is not proven without a real Pi Browser/device session.

This is the layer that was still missing while the individual primitives —
PIAR/1 intent, the `ALLOW`/`BLOCK`/`UNKNOWN` policy engine, the Pi transport,
`cg-pi-receipt/2` evidence receipts, `cg-guard`, and Merkle anchoring — already
existed. It does not replace any of them. It links them into one authorization
record and gives an independent verifier one thing to check.

## What one case proves

A case (`cg-assurance-case/1`) carries five elements. Each has a separate job,
and no element is allowed to stand in for another.

| element | field | what it commits to | what a verifier recomputes |
| --- | --- | --- | --- |
| Intent | `intent_commitment` | the normalized PIAR/1 payment intent: network, payment id, amount, asset, destination, memo | hashes the intent with domain separation and the protocol version |
| Authorization | `authorization_proof` | the `ALLOW`/`BLOCK`/`UNKNOWN` decision, every policy check, the actor commitment and the actor nonce, signed with Ed25519 | rebuilds the authorization core, hashes it, and checks the seal against a pinned key |
| Execution | `execution_commitment` | which authorization proof was executed, the exact input commitment, the adapter outcome and the adapter result | rebuilds the execution core and checks it is bound to the same authorization and case |
| Settlement | `settlement_evidence` | the platform observation: amount, payee, txid, verification flag, status, reference | rebuilds the settlement core and checks it is bound to the same execution |
| Verification | `verification_result` | the independent `ALLOW`/`BLOCK`/`UNKNOWN` verdict over all four elements, the checks, and a signed proof | rebuilds the verdict core and checks the seal, the check digest and every element link |

Every element hash includes `cg-assurance-element/1` and `cg-assurance/1`; an
element moved between protocols, domains, cases or operations does not
recompute.

The case id is derived from the operation, the intent commitment, the actor
commitment and the nonce. Changing the amount, destination, actor or nonce
produces a different case id, not an edited version of the old case.

## State machine

```
authorize(ALLOW)        -> AUTHORIZED
authorize(BLOCK)        -> BLOCKED
authorize(UNKNOWN)      -> PENDING_RECONCILIATION (not executable; a new intent is needed)
execute                 -> EXECUTED
execute transport error -> PENDING_RECONCILIATION
settle(ALLOW)           -> SETTLED
settle(UNKNOWN)         -> PENDING_RECONCILIATION
settle(BLOCK)           -> BLOCKED
```

The failure policy is part of the type, not a convention:

- `UNKNOWN` never becomes `SETTLED` and `settled` is `false`;
- an `ALLOW` authorization cannot carry a failed policy check;
- a case with no verification result cannot be `SETTLED`;
- an `ALLOW` verdict cannot be attached to a non-`SETTLED` state;
- a transport failure records `FAILED` and leaves the case pending. It does not
  guess that the payment did or did not happen.

## Durable nonce and idempotency

`server/assurance-store.mjs` enforces two properties at the storage layer:

- `UNIQUE(actor, nonce)` on the `cases` table. Two concurrent writers can open
  the same database; `BEGIN IMMEDIATE` serializes the insert, and exactly one
  wins. The loser gets `NONCE_REUSED`, not a second payment.
- `UNIQUE(idempotency_key)`, so retrying the same request returns the original
  case instead of minting another authorization.

`case_events` is append-only by SQLite triggers: `UPDATE` and `DELETE` abort.
The case JSON on every row carries its own hash-chained event list, so a
database-level edit is visible even without the trigger.

The default server store is SQLite (`node:sqlite`, Node 22+). If the runtime has
no SQLite, the server logs the downgrade and uses an in-memory store. That
fallback is explicitly **not durable** and is unsuitable for a multi-instance
deployment.

When the main storage backend is Postgres (`PI_STORE=postgres`), assurance
cases live in Postgres instead (`assurance_cases` + append-only
`assurance_events`), with the same `UNIQUE(actor, nonce)` and
`UNIQUE(idempotency_key)` constraints enforced by the database. Reads are
read-through: the database row is the reference, so a case authorized on one
instance can be executed and settled by another, and a stale process-local
cache can never resurrect an old state into a transition. This matters on
serverless hosts, where the local filesystem is ephemeral and an in-memory
or local-file store would lose cases between cold starts. The cross-instance
flow is exercised end-to-end by `npm run verify:postgres`.

## Pi Payment Adapter and Soroban Guard are different paths

`server/pi-adapter.mjs` is the Pi execution path:

- the destination must be the merchant wallet or on the adapter allowlist;
- the amount must be at or below the adapter ceiling
  (`PI_ASSURANCE_MAX_PI`, default `100`);
- the operation and payment id must be well formed;
- approve and complete go through the server-side transport, never a frontend
  claim;
- in live mode, execution re-reads the platform payment state before
  approving: an already approved or completed payment is returned as a
  duplicate instead of repeating the approve mutation, and a failed re-read
  refuses approval instead of guessing (sandbox keeps its deterministic
  simulate-then-approve path, whose transport reports pre-approval state
  differently);
- a duplicate callback with the same txid is idempotent; a callback whose txid
  disagrees with the platform observation is refused;
- in sandbox, a deterministic ledger stands in for the Platform API; in live
  mode the same four calls go to `api.minepi.com`.

`server/cg-guard.mjs` is a separate, platform-neutral guarded-operation
primitive with its own durable log and verifier. It is not a deployed Soroban
contract, and the Pi path does not use Soroban settlement semantics. See
`docs/CG-GUARD.md`.

## Evidence proof backend (`cg-proof/1`)

`server/proof-backend.mjs` signs a Merkle root over a set of evidence items
(receipt chain heads and/or assurance-case digests). The proof contains:

- the sorted item list and per-item inclusion paths;
- the Merkle root and the canonical proof digest;
- an Ed25519 signature by the issuer key;
- `proofVerdict: PROVEN` only when the proof is internally consistent.

This is **not a zero-knowledge proof**. It proves that the named evidence
existed in exactly that set and was signed by the issuer. It does not prove that
an execution was correct, and it does not prove settlement by itself.

## HTTP surface

| route | purpose |
| --- | --- |
| `POST /api/assurance/authorize` | build the PIAR/1 intent from an authorized intent record, evaluate policy, seal the case; idempotent |
| `POST /api/assurance/execute` | execute the exact authorized input once through the Pi adapter |
| `POST /api/assurance/settle` | complete through the adapter, verify the platform observation, seal the verdict |
| `POST /api/assurance/verify` | recompute a case without trusting stored digests |
| `GET /api/assurance/:caseId` | read one case and its verification |
| `GET /api/assurance` | recent cases (state, verdict, amount) |
| `POST /api/proof/build` | sign a `cg-proof/1` proof over recent receipts/cases, or over ids the server resolves against its own store (a caller never supplies the digest) |
| `POST /api/proof/verify` | verify a proof against the published issuer key |

## Independent verification

Two standalone verifiers import no CoreGuard verification code. They re-derive
the canonical encoding, every digest and the Ed25519 checks from the file.

```
node scripts/verify-assurance-case.mjs case.json --key <base64 SPKI>
node scripts/verify-proof.mjs proof.json --key <base64 SPKI>
```

Exit code is `0` only when every link holds. A case with a valid hash chain but
an `UNKNOWN` verdict exits 0 for integrity and still reports `UNKNOWN` — hash
validity is not payment success.

## The twelve adversarial scenarios

`npm run verify:assurance` implements all twelve as executable checks:

1. amount changed after approval — `INPUT_MISMATCH`, adapter never called;
2. destination changed after approval — `INPUT_MISMATCH`, adapter never called;
3. forged frontend approval — edited core breaks the proof; an unpinned signer
   is refused with `AUTHORIZATION_INVALID`;
4. replay of the same authorization or transaction — second execute is a replay,
   a reused nonce returns `NONCE_REUSED`;
5. two concurrent processes, same nonce — one SQLite writer wins, one gets
   `NONCE_REUSED`, one case exists;
6. duplicate/forged settlement callback — same txid is idempotent, a different
   txid is `TXID_MISMATCH`;
7. settlement changed after simulation — a moved amount is `BLOCK`, never
   settled;
8. connection failure during confirmation — `PENDING_RECONCILIATION`, then
   `UNKNOWN` with no evidence;
9. `UNKNOWN` instead of `SUCCESS` — missing txid/verification stays pending;
10. AI-agent privilege escalation — amount, destination and operation scopes are
    enforced at authorization, and a blocked case cannot execute;
11. evidence receipt tampering — the edited receipt is `TAMPERED`, the untouched
    one is `VALID`;
12. verification without the original server — the standalone case, receipt and
    proof verifiers accept valid files and refuse edited ones.

The suite also ends with an exhaustive tamper-mutation section: 32
mutations (verdict flips, zeroed digests, truncated seals, grafted
executions, reordered/removed events and steps, swapped proof leaves)
across the case, the receipt and the proof — every one must be refused.
This section found a real bug during development (truncating the last
event was not detected); the verification result now binds the event-chain
head, and the mutation stays as a regression test.

## What this does not claim

- `VERIFIED != SAFE`; `PASS != SAFE`.
- A live Pi mainnet payment has not been executed in this repo. Sandbox transport
  and live transport share the same calls, but live completion still needs a
  registered app, `PI_API_KEY`, and a real Pi Browser session.
- The authorization seal is issued by the server's Ed25519 key after Pi identity
  verification. It is not a signature made with a user-held private key; Pi Auth
  does not expose one.
- Settlement is verified against the Pi Platform API's observation. It is not
  verified by a Pi consensus light client.
- The proof backend is signed Merkle inclusion, not ZK, and not a proof of
  execution correctness.
- No Soroban contract is deployed.
