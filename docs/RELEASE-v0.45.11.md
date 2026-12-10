# v0.45.11 — lexical canonical mode, receipt root seal + spot audit, streaming evidence audit

Addresses the two stated bounds head-on, with their honest limits kept
explicit:

## 1. `1` vs `1.0` — solved for raw-JSON producers, by design for values

Value-canonical encoding still identifies `1` and `1.0`: they are one
JavaScript number, and canonicalization *should* identify equal values.
New `canonicalJsonText` (with a strict lexeme-preserving JSON parser) serves
producers that sign raw JSON text: number spellings are preserved verbatim
(`1`, `1.0`, `1.00`, `1e0` are four distinct encodings), while key order and
whitespace are normalized, strings compare by decoded value, duplicate keys
and malformed numbers (`01`, `1.`, `+1`, trailing commas) are refused. For
values produced by `JSON.stringify`, lexical and value modes agree — asserted
by test. Stored receipts intentionally keep value mode: their numbers were
serialized with minimal spelling at issue time, so no original spelling
exists to recover.

## 2. O(n) full audit — bounded where bounded is possible, honest where not

Deterministic full verification remains Ω(n) in input size: you cannot audit
data you refuse to read, and that bound is information-theoretic. Everything
around it is now sublinear or streaming:

- **Root seal.** New receipts carry `rootSeal`, an Ed25519 signature directly
  over `{merkleRoot, checksDigest, verdict, subject}` — verifiable without
  the chain head. Full verification checks it when present; receipts without
  one verify exactly as before.
- **Spot audit.** `auditReceiptSample` verifies the root seal plus inclusion
  proofs for sampled steps only: O(k log n) cryptographic work for k samples,
  `SAMPLE_OK` / `TAMPERED` / `INCOMPLETE`, `sampledOnly: true`, deterministic
  `sampleIndices` sampling. The probabilistic contract is tested, not just
  documented: a tampered sampled step fails spot audit; a tampered
  *unsampled* step passes spot audit but fails full verification; a forged
  root seal fails both; a missing root seal yields `INCOMPLETE`.
- **Streaming audit.** `auditEvidenceFile` verifies an NDJSON evidence file
  one receipt at a time (O(1) memory in file size) and pinpoints tampered
  lines by number — tested on a 30-receipt file with line 15 rewritten.

The standalone receipt verifier mirrors the root-seal check (including
pinned-key matching when `--key` is supplied).

## Verification

- `npm run verify` — **539/539** checks (previously 524; +15).
- `npm run verify:assurance` — **97/97**.
- `npm run verify:postgres` — **36/36**.
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

Spot audit is probabilistic by design and says so in its output; it does not
replace full verification. Lexical mode does not retroactively recover number
spellings from stored value-mode receipts. Unchanged otherwise: no deployed
Soroban contract, no live mainnet Pi proof, no ZK system, no
`VERIFIED = SAFE`.
