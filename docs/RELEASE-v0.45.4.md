# v0.45.4 — unified execution assurance, durable nonces, signed evidence proofs

This release adds the layer that ties the existing primitives together. It does
not rewrite the payment flow: PIAR/1 intents, the policy engine, the Pi
transport, sealed receipts and `cg-guard` keep their jobs. What is new is one
case that links them and one verifier that recomputes the links.

## 1. `cg-assurance/1` (`server/assurance.mjs`)

One case carries five elements, each bound to the operation, the protocol
version and the case id:

- `intent_commitment` — the normalized PIAR/1 intent;
- `authorization_proof` — the policy decision, every check, the actor and the
  nonce, sealed with Ed25519;
- `execution_commitment` — the authorization it executed under, the exact input
  commitment, the outcome and the adapter result;
- `settlement_evidence` — the platform observation;
- `verification_result` — the signed verdict over the other four.

The state machine is explicit: `AUTHORIZED`, `EXECUTED`, `SETTLED`, `BLOCKED`,
`PENDING_RECONCILIATION`. `UNKNOWN` never becomes `SETTLED`; a transport failure
stays pending; a `BLOCK` records the failed check that caused it.

The independent verifier `scripts/verify-assurance-case.mjs` imports no
CoreGuard code and re-derives the canonical encoding, every element digest, the
case id, the event chain and the seals from the file.

## 2. Durable nonce and idempotency (`server/assurance-store.mjs`)

- SQLite `UNIQUE(actor, nonce)`, inserted under `BEGIN IMMEDIATE`: concurrent
  writers cannot both authorize the same nonce.
- `UNIQUE(idempotency_key)`: a retry returns the original case.
- `case_events` is append-only by trigger; `UPDATE` and `DELETE` abort.
- The tests race two real processes against one database and assert exactly one
  winner and one stored case.

## 3. Pi Payment Adapter (`server/pi-adapter.mjs`)

Server-side only: allowlisted destination, amount ceiling, well-formed operation
and payment id, approve/complete through the transport, duplicate callback
idempotency, and `TXID_MISMATCH` for a callback that disagrees with the platform.
A transport failure is recorded as `FAILED` and leaves the case pending; it is
never reported as success. The live transport's `simulatePayment()` thrower is
never called in live mode.

## 4. Evidence proof backend (`server/proof-backend.mjs`)

`cg-proof/1` signs a Merkle root over receipts and/or assurance-case digests,
with an inclusion path per item. `scripts/verify-proof.mjs` verifies items,
inclusion paths, root, digest, and Ed25519 signature without importing CoreGuard
code. This is signed Merkle inclusion — **not** a ZK proof and not a proof of
execution correctness.

## 5. HTTP surface

`POST /api/assurance/authorize`, `/execute`, `/settle`, `/verify`;
`GET /api/assurance/:caseId` and `/api/assurance`; `POST /api/proof/build` and
`/api/proof/verify`. All eight are documented in the OpenAPI spec, and the
route-coverage check fails if a future route is undocumented.

## 6. The twelve adversarial scenarios

The suite implements each one as its own named check:

amount change after approval; payee change; forged frontend approval; replay of
the authorization/transaction; two concurrent processes with one nonce;
duplicate/forged callback; settlement changed after simulation; connection
failure during confirmation; `UNKNOWN` instead of `SUCCESS`; AI-agent
privilege escalation; evidence-receipt tampering; verification without the
original server.

## Verification

- `npm run verify` — **514/514** checks (previously 499).
- `npm run verify:assurance` — **45/45**, including all twelve scenarios, the
  proof backend, the standalone verifiers and the durable reload.
- `npm run check:p5` — **94/94**.
- `npm run smoke` — **134/134**.
- `npm run verify:postgres` — **32/32**.

## What this release does not claim

No live Pi mainnet payment, no deployed Soroban contract, no ZK proof system, no
external adopter, no third-party audit, no `VERIFIED = SAFE`. `UNKNOWN` is still
not success. The live device proof and the Pi Developer Portal redirect
registration remain external steps. See `docs/PI-INTEGRATION-STATUS.md`.
