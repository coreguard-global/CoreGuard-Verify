# Community critique response — claims, weaknesses W1–W4, improvements 1–5

This document answers the community critique literally, item by item, with
the implementing code and the executed check for each row. Where a scope
limit is real, it is stated next to the claim instead of being smoothed
over.

## A. The six community claims

| # | claim | verdict now | evidence |
| --- | --- | --- | --- |
| 1 | data is committed before execution → hash (SHA-256) → compared after execution | **Accurate description** | `server/receipts.mjs` `digestOf()` chains every step; schema v2 (`cg-pi-receipt/2`) binds the canonical steps, a Merkle root, `checksDigest`, reason and `issuedAt` into the sealed header. `server/cg-guard.mjs` binds input (`preHash`) before the effect and output (`postHash`) after it. |
| 2 | an output PDF/JSON is unnecessary because the blockchain is a deterministic machine | **False from the start, and nothing to build** | (a) No PDF anywhere: the test suite now walks the tree and fails if any `.pdf` appears. (b) No blockchain in this payment path: Pi payments are server-side via the Platform API. (c) The JSON receipt is the verification artifact: `scripts/verify-receipt.mjs` re-checks chain, Merkle root and Ed25519 seal with no CoreGuard code. |
| 3 | the answer could be a smart contract (ExecutionGuard) | **Partial — different architecture, answered at module level** | `server/cg-guard.mjs` implements the guarded-operation semantics (input binding → single execution → output binding) as a platform-neutral module with a durable log and standalone verifier. It is **not** a deployed Soroban contract, and Pi settlement is not Soroban semantics. The on-chain mapping is documented in `docs/CG-GUARD.md`; deploying a contract remains external and unclaimed. |
| 4 | replay/auth gaps allow attacks | **Already handled** | sequential per-actor nonces (now durable, see W2/assurance store), server-side `/v2/me` session verification, signed acknowledgements (receipt seals, authorization seals). Exercised by the replay and concurrent-nonce tests (`npm run verify:assurance` §4–§5). |
| 5 | reduce DEX slippage loss | **Not applicable as a product feature; covered as guard semantics** | this product is Pi payments, not a DEX. Where a guarded operation approves a minimum output, a result below it is refused as `ROLLED_BACK`/`OUTPUT_MISMATCH`, never `COMMITTED`. Test section: "cg-guard covers slippage and simulation-to-execution" in `npm run verify`. |
| 6 | protect execution from off-chain RPC results | **Covered as guard semantics** | the simulated result is committed as `expectOutput` at approval; a divergent execution is refused with `OUTPUT_MISMATCH` and `rollbackAvailable: false`, so the divergence is visible instead of silently accepted. Same test section as #5. The Pi flow itself is sequential server-side (await, then compare), and simulation is advisory, never settlement evidence. |

## B. The four real weaknesses

### W1 — canonical encoding was not injective — **fixed in v2**

`server/canonical.mjs` is now a total, injective encoder over the values it
accepts:

- `undefined` members are **refused**, not dropped: `{a: undefined, b: 1}`
  throws instead of aliasing `{b: 1}`.
- functions, symbols, bigints, `NaN`, `Infinity`, and non-plain objects
  (Date, class instances) are refused instead of being stringified.
- booleans, numbers and strings carry distinct type tags (`b:1`, `n:…`,
  `"…"`), so `true`, `1`, `"1"` and `null` are four different encodings;
  `-0` is preserved and distinct from `0`; object keys are sorted, so key
  order is irrelevant by construction.
- Honest limit, asserted by a test rather than hidden: `1` and `1.0` are the
  same JavaScript number and therefore encode identically. Injectivity
  holds over distinct runtime values; JS cannot distinguish two spellings
  of one double after parsing.

The old encoder is retained only as `canonicalV1`, used to prove the
aliasing existed and to keep verifying legacy v1 receipts.

### W2 — receipts storage was append-only only by convention — **fixed at the database**

- SQLite: `BEFORE UPDATE` / `BEFORE DELETE` triggers on `receipts` abort
  with `receipts are append-only: UPDATE refused` (`server/storage.mjs`).
- Postgres: the same guard raises `receipts are append-only: % refused`
  (`TG_OP`) on update/delete.
- Supabase: `supabase/migrations/20261210000100_coreguard_append_only.sql`
  installs the equivalent triggers for hosted deployments.

Direct SQL can no longer quietly rewrite evidence; the application-side
INSERT-only pattern is now backed by the storage layer. Behavioural proof:
the "Evidence is append-only" section of `npm run verify` (SQLite) and the
trigger proof in `npm run verify:postgres`; the suite also asserts the
trigger SQL exists for both engines and in the migration file.

### W3 — linear hash chain vs Merkle anchor — **fixed per-step, honestly scoped**

Schema v2 receipts carry a Merkle root bound into the sealed header, with
one inclusion proof per step (`server/merkle.mjs`, `verifyStepInclusion` in
`server/receipts.mjs`). Verifying that **one named step** belongs to the
receipt is O(log n) — the suite asserts a 3-step proof for an 8-step tree
and that a rewritten step no longer proves inclusion.

Honest scope: auditing a whole receipt still reads every step, O(n) by
necessity — you cannot audit data you refuse to read. The improvement is
that single-step inclusion, anchoring and proof-carrying are logarithmic,
and tampering is detected either way.

### W4 — profile fingerprint covered only a subset — **fixed, both fingerprints named honestly**

- `cg-profile/2-full`: the full-profile fingerprint hashes the **whole**
  profile; the suite recomputes it independently and compares.
- `cg-profile-core/2`: the portable core fingerprint is still published
  alongside it, under its own name, so nothing claims the core *is* the
  full profile.
- A wrong fingerprint does not validate; a forged (edited-profile)
  fingerprint does not verify against current evidence.

## C. The five proposed improvements

| # | improvement | delivered as |
| --- | --- | --- |
| 1 | `cg-canonical@2`: total and injective, tagged encoding, refuse `undefined`, deceptive-value tests | `server/canonical.mjs` v2 encoder + the canonical test section (`undefined`/function/`NaN`/`Infinity`/Date refused, four-way type distinction, `-0` distinct, old-encoder aliasing demonstrated). The one honest boundary is `1 ≡ 1.0`, asserted explicitly. |
| 2 | append-only triggers on receipts (Postgres + SQLite) | SQLite triggers and Postgres `RAISE EXCEPTION` guard in `server/storage.mjs`, plus the Supabase migration. Behaviourally tested on SQLite and Postgres. |
| 3 | Merkle-root receipts: root in header, Merkle tree per step, O(log n) verification | `cg-pi-receipt/2` header binds `merkleRoot`, `checksDigest`, reason and `issuedAt`; per-step inclusion proofs verify in O(log n). Full-receipt audit remains O(n) by necessity (see W3). |
| 4 | per-issuer HMAC key instead of one shared key | `receiptKeyFor(publicKeyHex)` in `server/index.mjs`: each issuer version derives its own HMAC key; `GET /api/issuer-key` states `scheme: per-issuer-key`, `published: false`. Historical v1 receipts still verify through the documented legacy path, which is a verification allowance, not a signing key. |
| 5 | `cg-guard` guarded-operation model, usable off-chain or on Soroban | `server/cg-guard.mjs` + durable log (`server/guard-store.mjs`) + standalone verifier (`scripts/verify-guard.mjs`); semantics cover slippage (#5) and simulation divergence (#6). **No Soroban contract is deployed** — the model is ready to port, and claiming deployment would be false. |

## D. What remains genuinely open

- Deployment of a Soroban ExecutionGuard contract (the off-chain model
  exists; the on-chain artifact does not).
- A live Pi mainnet payment proof and Developer Portal registration
  (external account/device steps).
- A zero-knowledge proof system (`cg-proof/1` is signed Merkle inclusion).
- An external adopter and a third-party audit.

## E. Addendum (v0.45.11): the two stated bounds, addressed

**`1 ≡ 1.0` (W1 boundary).** Value-canonical encoding still identifies
them — correctly, for JS-value producers, because they are one number.
For producers that sign *raw JSON text*, `canonicalJsonText` in
`server/canonical.mjs` now preserves number lexemes: `1`, `1.0`, `1.00`
and `1e0` are four distinct encodings, while key order and whitespace are
normalized and strings compare by decoded value. The strict parser
refuses malformed numbers, duplicate keys and trailing data. For values
produced by `JSON.stringify`, lexical and value modes agree (asserted).
Stored receipts keep value-canonical digests — their numbers were
serialized by `JSON.stringify` at issue time, so no spelling information
survives to recover, and pretending otherwise would be dishonest.

**Full-audit O(n) (W3 boundary).** Deterministic full verification is
Ω(n) in the input size — you cannot audit data you refuse to read — so
that bound is information-theoretic, not an implementation flaw. What is
now sublinear, and tested:

- **Root seal + spot audit.** New receipts carry `rootSeal`, an Ed25519
  signature directly over `{merkleRoot, checksDigest, verdict, subject}`.
  `auditReceiptSample` verifies that seal (pinned when keys are supplied)
  plus `verifyStepInclusion` for sampled steps: O(k log n) cryptographic
  work for k sampled steps, `SAMPLE_OK`/`TAMPERED`/`INCOMPLETE` verdicts,
  `sampledOnly: true`. Probabilistic scope is explicit and tested: a
  tampered *unsampled* step passes spot audit but fails full
  verification; a tampered sampled step or a forged root seal fails both.
  Receipts without a root seal return `INCOMPLETE` for spot audit and
  keep verifying fully, unchanged.
- **Streaming evidence audit.** `auditEvidenceFile` verifies an NDJSON
  evidence file one receipt per line in O(1) memory relative to file
  size, pinpointing tampered lines by number.

`VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != success`.
