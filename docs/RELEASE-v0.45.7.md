# v0.45.7 — community critique answered item by item (claims 1–6, W1–W4, improvements 1–5)

No runtime behaviour changes. This release closes the documentation and
guard gaps the audit of the community critique found, and records the
honest scope limits next to each claim.

## `docs/CRITIQUE-RESPONSE.md`

- **Claims 1–6**, verdict by verdict: commitment chaining is an accurate
  description; the PDF/blockchain claim is false from the start (no PDF
  exists — now asserted by walking the tree — and no blockchain sits in the
  Pi payment path; the JSON receipt is the standalone verification
  artifact); ExecutionGuard is answered by the `cg-guard` module semantics,
  with no deployed Soroban contract claimed; replay/auth was already
  handled and is now durable; DEX slippage and simulation divergence are
  covered as guard semantics (approved minimum-out, refusal below it;
  committed `expectOutput`, refusal on divergence), not as a DEX product or
  RPC interception.
- **W1** (canonical injectivity): v2 refuses `undefined`, functions,
  `NaN`/`Infinity` and non-plain objects instead of aliasing them, tags
  booleans/numbers/strings distinctly and preserves `-0`. The stated
  boundary — `1 ≡ 1.0`, the same JS number — is asserted by an explicit
  test, not hidden.
- **W2** (append-only): database triggers now enforce it on SQLite
  (`RAISE(ABORT)`) and Postgres (`RAISE EXCEPTION`), with the equivalent
  Supabase migration; the suite asserts the SQL in all three places and
  proves behaviour on SQLite and Postgres.
- **W3** (linear chain vs Merkle): v2 receipts bind a Merkle root in the
  sealed header; single-step inclusion verifies in O(log n). Full-receipt
  audit remains O(n) by necessity and says so.
- **W4** (profile fingerprint): `cg-profile/2-full` hashes the whole
  profile; the portable `cg-profile-core/2` fingerprint is published under
  its own name alongside it.

A new "Community critique response" section in `npm run verify` fails if
the response document drops any item, if a PDF appears anywhere in the
repository, or if any of the three append-only trigger definitions
disappears.

## Verification

- `npm run verify` — **523/523** checks (previously 520).
- `npm run verify:assurance` — **45/45**.
- `npm run check:p5` — **94/94**.
- `npm run smoke` — **134/134**.
- `npm run verify:postgres` — **32/32**.

## What this release does not claim

Unchanged: no deployed Soroban contract, no live Pi mainnet payment proof,
no ZK proof system, no `VERIFIED = SAFE`. See `docs/CRITIQUE-RESPONSE.md` §D.
