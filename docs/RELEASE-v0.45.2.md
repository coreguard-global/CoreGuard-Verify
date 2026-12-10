# v0.45.2 — evidence hardening: canonical v2, append-only storage, Merkle receipts, full-profile fingerprint, per-issuer HMAC, cg-guard

This release answers the concrete weaknesses raised in the community critique.
Every item below is implemented in code, proven by the test suite, and stated
with its actual limits rather than a slogan.

## 1. Canonical encoding v2 (`server/canonical.mjs`)

The old encoder was deterministic but not injective: it dropped `undefined`
properties, stringified functions and non-JSON objects to `null`, and could not
distinguish `-0` from `0`, so distinct payloads could share a digest.

The new encoder is total and injective on its supported domain:

- throws on `undefined`, functions, symbols, `NaN`, `±Infinity`, and non-plain
  objects instead of silently changing them;
- tags booleans (`b:1`/`b:0`), numbers (`n:…`) and strings, so types cannot
  collide;
- preserves the sign of `-0`;
- sorts keys by code unit, independent of insertion order;
- `1` and `1.0` are the same JavaScript number and encode identically — the
  critique's claim that they were distinct was wrong, and the release notes say
  so.

Receipts now use `cg-pi-receipt/2`. The old `cg-pi-receipt/1` verifier path is
retained, so historical receipts still verify with their original encoder.

## 2. Append-only storage triggers

- SQLite: `receipts_append_only_update` and `receipts_append_only_delete` abort
  `UPDATE`/`DELETE` on `receipts`.
- Postgres: `receipts_append_only_guard` calls
  `coreguard_receipts_append_only()`, which raises `receipts are append-only`.
- Supabase: `supabase/migrations/20261210000100_coreguard_append_only.sql`
  installs the same guard on the public read-model table.

The tests open the SQLite database directly and prove a rewrite is refused and
the row count is unchanged; the Postgres proof does the same with `pg`.

## 3. Merkle-root receipts (`server/merkle.mjs`, schema v2)

Every v2 receipt carries a Merkle root over its steps and one inclusion proof
per step. The root is inside the sealed header, so it cannot be swapped.

- proving one step belongs to the receipt is **O(log n)** and reads no other
  step;
- verifying the entire receipt still re-hashes every step: the Ed25519 seal
  covers the linear chain head, so a full audit is **O(n)**. The release does not
  claim otherwise.
- the sealed header now also commits `issuedAt`, `reason` and a digest of
  `checks`. Editing a timestamp, reason, or check detail breaks verification
  (this was a real gap in v1).

## 4. Full-profile fingerprint (`cg-profile/2-full`)

`GET /api/profile/:username/export` previously fingerprinted only a portable
core subset. It now hashes the **whole** profile object (level, every counter,
limits, usage, diversity, rebate balance and documentary commitments), while
still publishing `coreFingerprint` for partners that only need the portable
core. `POST /api/profile/verify-export` reports whether a full or core digest
matched, and says so explicitly. Exports produced before v0.45.2 are still
accepted and labelled `core-legacy`, because that digest never covered the full
profile and pretending otherwise would be a false positive.

## 5. Per-issuer HMAC key

The internal HMAC seal no longer uses one shared `secret('receipt')`. The key is
derived per issuer key generation:

```
key = HMAC-SHA256(root, "cg-pi-receipt/2:issuer-hmac:" + issuerPublicKeyHex)
```

Rotating the Ed25519 issuer key rotates the HMAC key with it; `seal.kid` names
the generation. The root secret is never published. `GET /api/issuer-key` now
documents the policy and lists the key generations.

## 6. `cg-guard` — platform-neutral guarded operations

`server/cg-guard.mjs` is the off-chain reference implementation of the idea
behind the proposed ExecutionGuard:

- binds the approved input (`preHash`), executes once, binds the output
  (`postHash`);
- refuses an input mismatch **before** execution;
- records `COMMITTED`, `ROLLED_BACK`, `OUTPUT_MISMATCH` or `FAILED`, never a
  silent success;
- sequential per-actor nonces and a chained record log (`prev`, `id`) that
  breaks on edit, reorder, or splice;
- optional Ed25519 and HMAC seals per record.

It does not pretend to be a consensus system, and the documentation states that
rollback is only as strong as the caller's rollback function. The record shape
maps directly to an on-chain wrapper; see `docs/CG-GUARD.md`.

## Verification

- `npm run verify` — **489/489** checks, including the new canonical,
  Merkle-inclusion, tamper-header, append-only, profile-fingerprint, per-issuer
  HMAC, schema-v1 compatibility and cg-guard assertions.
- `npm run check:p5` — **94/94**.
- `npm run smoke` — **134/134** across the 18 HTML shells.
- `npm run verify:postgres` — **32/32**, including the Postgres trigger proof.

## What this release does not claim

- No Soroban contract is deployed by this repository. `cg-guard` is off-chain;
  an on-chain adapter is described, not shipped, because the Pi payment path
  here is authorized and attested off-chain.
- A guarded record does not prove that an external network settled a payment.
- A full receipt audit remains O(n); only per-step inclusion is O(log n).
- Device-side Pi Browser confirmation and Developer Portal redirect registration
  remain human steps outside this repository.
