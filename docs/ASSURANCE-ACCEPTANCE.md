# Assurance acceptance mapping

**Question this file answers:** the previous status table said Pi
integration, the Pi adapter, the Pi API integration, durable replay
protection, authenticated approval provenance, the proof backend and the
proof verdict were `NOT_BUILT` / `NOT_PROVEN`. Which of those still hold,
and where is the evidence for the ones that changed?

Every row below names the implementing file and the executable check that
exercises it. A claim without a check is not made here.

## 1. Previous status table → current status

| previous label | current status | evidence |
| --- | --- | --- |
| CoreGuard-Verify Pi Integration `NOT_BUILT` | **BUILT, sandbox-executed** | `server/index.mjs` (session, intents, authorize/complete/resume/cancel, store), `server/pi.mjs`; `npm run verify`. Remaining: a live Pi Browser/device proof (external). |
| PiNetworkAdapter `NOT_BUILT` | **BUILT** | `server/pi-adapter.mjs` (server-side Pi execution adapter: owned-wallet allowlist, amount ceiling, duplicate/forged callback handling). Distinct from the Soroban path, by design. |
| Pi API integration `NOT_BUILT` | **BUILT** (live by credential) | `server/pi.mjs`: `/me` session verification, approve, complete, cancel, payment read-back, incomplete payments, A2U, notifications. Sandbox ledger and live Platform calls share the same four operations. |
| Durable replay protection for Pi `NOT_BUILT` | **BUILT** | `server/assurance-store.mjs`: SQLite `UNIQUE(actor, nonce)`, `BEGIN IMMEDIATE`, `UNIQUE(idempotency_key)`, append-only `case_events` triggers — and, when the main store is Postgres, the same constraints in `assurance_cases` with read-through freshness (the database row is the reference; another instance's execute/settle is never masked by a stale cache). Exercised by the concurrent-writer race (two real processes, one winner), the durable reload test, and the cross-instance Postgres flow in `npm run verify:postgres` (authorize on A → execute on B → settle → verify on A). |
| Authenticated approval provenance `NOT_PROVEN` | **PROVEN within one stated scope** | the actor is a Pi session verified server-side via `/v2/me`; the approval is sealed with the issuer's Ed25519 key over the intent commitment, policy decision, actor commitment, nonce and expiry (`server/assurance.mjs`, `verifyAuthorizationSeal`). Scope limit, stated plainly: this is **not** a signature made with a user-held private key — Pi Auth exposes none. Anyone claiming that would be inventing a credential Pi does not issue. |
| Proof backend `NOT_BUILT` | **BUILT** | `server/proof-backend.mjs` (`cg-proof/1`): signed Merkle inclusion proof over evidence items the server resolves itself. It is **not** a zero-knowledge proof system. |
| Proof verdict `NOT_PROVEN` | **PROVEN/NOT_PROVEN implemented** | `verifyEvidenceProof` returns `PROVEN` only when items, inclusion paths, root, digest and pinned signature all agree; otherwise `NOT_PROVEN`. The verdict covers evidence integrity, not execution correctness. |

## 2. The five layers

| layer | implementation | independent check |
| --- | --- | --- |
| L1 Intent & Authorization | `commitIntent` over the normalized PIAR/1 intent (`piar1/packages/core/src/intent.js`); canonical serialization + domain separation in `server/canonical.mjs`; signed `authorization_proof` (Ed25519) bound to actor, nonce, policy and expiry | `verifyAuthorizationSeal`, recomputed by every verifier |
| L2 Independent Policy Verification | `server/policy.mjs` (`evaluateAuthorization`, `verifyExecution`): `ALLOW`/`BLOCK`/`UNKNOWN`, amount, payee, nonce, expiry, duplicate, session | `verifyAssuranceCase` recomputes the policy digest and refuses an `ALLOW` carrying a failed check |
| L3 Execution Enforcement | Pi path: `server/pi-adapter.mjs`. Soroban path: `server/cg-guard.mjs` guarded-operation semantics (input commitment → single execution → output commitment, `COMMITTED`/`ROLLED_BACK`/`OUTPUT_MISMATCH`). The two are deliberately separate: Pi settlement is verified through Platform API evidence, not Soroban semantics, and no Soroban contract is deployed | adapter refuses non-allowlisted targets and over-ceiling amounts before touching the platform, and in live mode re-reads the payment state before approving so an already-approved payment is never approved twice; `cg-guard` verifier is standalone |
| L4 Settlement Verification | `settlementChecks` in `server/assurance.mjs`: observed payment, amount, payee, txid, platform-verified flag, completed status, reference — all compared with the authorized intent, never with the client's claim | `settleCase` seals the observation; a moved amount is `BLOCK`, missing evidence is `UNKNOWN` |
| L5 Evidence & Independent Replay | `server/receipts.mjs` (`cg-pi-receipt/2`), `server/proof-backend.mjs` (`cg-proof/1`), append-only stores | three standalone verifiers that import no CoreGuard code: `scripts/verify-receipt.mjs`, `scripts/verify-assurance-case.mjs`, `scripts/verify-proof.mjs` |

## 3. Technical solution per problem

| problem | solution in this codebase | test |
| --- | --- | --- |
| Hash manipulation | canonical serialization (`server/canonical.mjs`), domain-separated element digests including protocol version, signed intent/authorization | canonical injectivity checks in `npm run verify`; tampered intent refused by `verify-assurance-case.mjs` |
| Forged authorization | Ed25519 authorization seal verified against pinned issuer keys; execution refuses an unpinned seal | §3 forged approval |
| Replay attacks | durable atomic nonce (`UNIQUE(actor, nonce)` under `BEGIN IMMEDIATE`) + idempotency keys | §4 replay, §5 concurrent nonce race |
| Frontend bypass | server-side enforcement: authorize/execute/settle all happen server-side; the client supplies ids, never verdicts. On-chain enforcement is **not** claimed (no deployed contract) | §3, HTTP section of `npm run verify` (outsider execute → 403) |
| Malicious execution | allowlisted targets (deployment-owned wallets only) + strict policies (amount ceiling, operation allowlist, agent scopes) | adapter refusal checks; §10 agent escalation |
| Unexpected outcomes | actual settlement verification against the platform observation (and Horizon read-back in the main payment flow) | §7 settlement changed |
| Simulation mismatch | simulation is advisory: the sandbox simulation is never treated as settlement evidence; guarded operations commit the simulated output and refuse divergence | §7; `cg-guard` simulation-divergence checks in `npm run verify` |
| Duplicate payments | atomic state transitions (`AUTHORIZED → EXECUTED → SETTLED`, exactly once) + reconciliation state for uncertain outcomes | §4, §6 duplicate callback |
| Evidence manipulation | signed, versioned, independently verifiable receipts (`cg-pi-receipt/2`, legacy v1 still verifies) | §11 tampered receipt |
| Unknown outcomes | explicit `PENDING_RECONCILIATION`; `UNKNOWN` is never `SETTLED` and never reported as success; a `BLOCKED` case cannot be re-settled into success | §8, §9 |

## 4. The five linked elements

One case (`cg-assurance-case/1`) binds, each to the operation and
`cg-assurance/1`:

- `intent_commitment` — cryptographic commitment to the original intent;
- `authorization_proof` — proof the approval was valid (sealed decision,
  checks digest, actor commitment, nonce, expiry);
- `execution_commitment` — commitment to the execution data, bound to the
  authorization proof it ran under;
- `settlement_evidence` — evidence of the actual settlement observation,
  bound to the execution commitment;
- `verification_result` — the independent verification outcome, bound to
  all four elements above and sealed, and also to the event-chain head
  (`eventsHead`) at settle time, so truncating the event trail breaks the
  verification proof. (Found by the tamper-mutation section; fixed before
  shipping.)

Input hashes and output hashes are never compared as if they were the same
thing: execution is bound to authorization, settlement is bound to
execution, and the verdict is bound to all of them. `verifyAssuranceCase`
and `scripts/verify-assurance-case.mjs` recompute every link.

## 5. Failure policy

- Transport failure during execution → `FAILED` recorded, state
  `PENDING_RECONCILIATION`.
- Missing/incomplete settlement evidence → verdict `UNKNOWN`, state
  `PENDING_RECONCILIATION`, `settled: false`.
- Contradicted evidence → `BLOCK`, state `BLOCKED`, terminal: a later
  callback cannot launder it into success.
- `SETTLED` is immutable evidence: re-settling is a replay, not a new
  verdict.
- An `UNKNOWN` authorization is pending and cannot execute.

## 6. Adversarial suite (all twelve, by name)

`npm run verify:assurance` (97 checks: happy path, the twelve scenarios,
proof backend, durable reload, and an exhaustive tamper-mutation section
that edits, flips, truncates, grafts and reorders fields across the case,
the receipt and the proof — every mutation must be refused):

1. Changing the amount after approval → `INPUT_MISMATCH`, adapter never runs.
2. Changing the recipient after approval → `INPUT_MISMATCH`, adapter never runs.
3. Forged approval from the frontend → edited core breaks the proof; unpinned signer refused.
4. Reusing the same authorization or transaction → replay, not a second effect; reused nonce refused.
5. Two concurrent processes with the same nonce → exactly one SQLite writer wins.
6. Duplicate and forged settlement callbacks → same txid idempotent; different txid `TXID_MISMATCH`.
7. Settlement state changed after the simulation → moved amount is `BLOCK`/`BLOCKED`.
8. Connection failure during confirmation → pending, then `UNKNOWN` with no evidence.
9. UNKNOWN instead of SUCCESS → pending, never SETTLED.
10. AI agent privilege escalation → scope violations block at authorization; blocked case cannot execute.
11. Tampering with an evidence receipt → `TAMPERED`.
12. Verification without the original CoreGuard server → standalone verifiers accept valid files, refuse edited ones.

## 7. What is still not done (external, not claimed)

- A live Pi mainnet payment proof (real Pioneer, Pi Browser, `PI_API_KEY`).
- Registering the OAuth redirect URI in the Pi Developer Portal.
- A deployed Soroban ExecutionGuard contract (off-chain `cg-guard` semantics only).
- A zero-knowledge proof system (`cg-proof/1` is signed Merkle inclusion).
- A user-held signing key (Pi Auth issues none; provenance is Pi-session + issuer seal).
- An external adopter and a third-party security audit.

`VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != success`.

## 8. Reproduce

```
npm run verify              # end-to-end suite incl. OpenAPI + documentation-status guards
npm run verify:assurance    # 97 checks incl. the 12 adversarial scenarios + tamper mutations + malformed-input fuzz
node scripts/verify-assurance-case.mjs case.json --key <base64 SPKI>
node scripts/verify-proof.mjs proof.json --key <base64 SPKI>
node scripts/verify-receipt.mjs receipt.json --key <base64 SPKI>
```
