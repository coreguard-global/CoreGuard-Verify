# Post-quantum signatures (and what "quantum encryption" is not)

CoreGuard signatures are Ed25519 today. Ed25519 (like ECDSA/RSA) rests on
discrete-log/factoring problems that Shor's algorithm solves on a
cryptographically relevant quantum computer (CRQC). A signature forged
after a CRQC exists would rewrite the meaning of old receipts, so the
authenticity layer gets a post-quantum half now, while migration is cheap.

## Terminology, honestly

- **Post-quantum cryptography (PQC)** — classical algorithms (lattices,
  hashes, codes) designed to resist quantum attacks. This is software.
  NIST standards: ML-KEM/FIPS 203 (key establishment), ML-DSA/FIPS 204
  (signatures), SLH-DSA/FIPS 205 (stateless hash-based signatures);
  XMSS is RFC 8391 / NIST SP 800-208 (stateful hash-based signatures).
- **QKD (quantum key distribution)** — often called "quantum encryption".
  It is a *physical* technology: quantum states over an optical channel
  with single-photon detectors. Software cannot provide it, and this
  repository does not claim it. A runtime probe reports it as unsupported
  with that reason, instead of dressing a classical protocol in quantum
  vocabulary.
- **Grover** only halves symmetric/hash security: SHA-256 and AES-256
  retain roughly 128-bit post-quantum security. Hash-based signatures
  are built on exactly that footing.

## What is built

| Piece | Where | Notes |
| --- | --- | --- |
| XMSS-SHA2 signatures (WOTS+, Merkle tree) | `pq/src/xmss.js` | RFC 8391 construction, SHA-256 instantiation (section 5.1). Standard sets h=10/16/20 carry the real IANA OIDs; smaller heights are the same construction labelled custom for tests. |
| Hybrid AND combiner | `pq/src/hybrid.js` | Ed25519 **and** XMSS must both validate over a domain-separated preimage binding both public keys. Secure if either half remains secure. |
| Stateful signer, safe by construction | `pq/src/xmss.js` | Index burned before signing; state-file signer persists the advanced state **before** releasing the signature; exhaustion refuses instead of reusing a one-time key; state file MAC-checked. |
| Authenticated tree cache | `pq/src/xmss.js` | Derived levels cached next to the state file (MAC + root cross-check) so file signing does not rebuild 2^h leaves per signature. |
| Runtime probe | `pq/src/runtime.js` | Tries ML-DSA/ML-KEM key generation and reports the result; never fakes support. On Node 22 / OpenSSL 3.0 here: unsupported, XMSS available. |
| Robot authorization sidecar | `robot/packages/core/src/robot-pq.js` | `PQ_HYBRID_ATTESTATION` over a guard authorization's receipt digest; frozen envelopes unchanged. |

Sizes for the default set (XMSS-SHA2_10_256): public key 68 bytes
(OID‖root‖seed), signature 2,500 bytes — the RFC 8391 Table 3 figures.
Pure-JS key generation computes 1,024 leaves and takes seconds; signing
with the cached tree and verification are milliseconds (`npm --prefix pq
run demo` prints measured timings on the machine that runs it).

## What is NOT built (and not claimed)

- **QKD / quantum channels** — hardware, see above.
- **ML-KEM (FIPS 203) key establishment** — so there is no
  post-quantum *confidentiality* claim: data in transit today still
  relies on classical key exchange (harvest-now-decrypt-later applies to
  confidentiality, not to these signatures). The probe detects ML-KEM
  support so a future runtime can wire it in honestly.
- **ML-DSA (FIPS 204)** — lattice signatures; needs a vetted
  implementation, not a hobby transcription. Probe-detected only.
- **SLH-DSA (FIPS 205)** — stateless hash-based; the natural successor
  when state management hurts. Not implemented.
- **XMSS^MT** — the multi-tree hypertree for 2^20+ signatures. Until it
  exists, the answer is rotation: 1,024 signatures per h=10 key, then a
  new key pair whose public key is published; old signatures still verify
  against the old public key.

## State management rules

XMSS security collapses if one index signs twice. Therefore:

1. One state file, one signer. Never copy it to a second machine/process.
2. Never restore an older backup of the state file. The MAC catches
   tampered contents; backups must be taken **after** the index advances
   and restored forward only, with the gap in indices treated as burned.
3. Prefer `signWithXmssStateFile` / `signHybridWithStateFile`: the new
   index is persisted before any signature bytes leave the process.
4. Rotate at exhaustion (`XMSS_STATE_EXHAUSTED` is a stop sign, not a
   suggestion to wrap around).

## Tests

`pq/test/` (13 tests): deterministic regression vectors (pinned root and
signature digest for fixed seeds, plus the XMSS-SHA2_10_256 REQUIRED-set
root/OID/signature size), successive-index behaviour, tamper matrix
(message, r, WOTS, auth, wrong key, truncation → all `false`, never
throws), exhaustion refusal, state MAC tamper/rollback detection, state
file persist-before-release across reloads, hybrid PASS and BLOCK paths
(each half forged alone still BLOCKs), and the runtime probe.
`robot/test/robot-pq.test.js` covers the authorization sidecar end to end.

No security audit of the XMSS implementation has been performed; the
construction follows RFC 8391 section by section, which is a reason to
audit it cheaply, not a reason to skip the audit.
