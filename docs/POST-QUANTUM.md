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
| XMSS^MT hypertree | `pq/src/xmssmt.js` | RFC 8391 section 4.2: d layers of h/d trees. All eight SHA2-256 sets (20/2, 20/4, 40/2, 40/4, 40/8, 60/3, 60/6, 60/12) carry their real IANA OIDs; one key covers up to 2^60 signatures. BigInt index arithmetic, per-(layer, tree) seeds, burn-before-sign, MAC'd state file that persists before the signature is released, exhaustion refuses. Key generation costs one h/d tree, not one h tree. |
| Hybrid AND combiner | `pq/src/hybrid.js` | Ed25519 **and** XMSS must both validate over a domain-separated preimage binding both public keys. Secure if either half remains secure. |
| Stateful signer, safe by construction | `pq/src/xmss.js` | Index burned before signing; state-file signer persists the advanced state **before** releasing the signature; exhaustion refuses instead of reusing a one-time key; state file MAC-checked. |
| Authenticated tree cache | `pq/src/xmss.js` | Derived levels cached next to the state file (MAC + root cross-check) so file signing does not rebuild 2^h leaves per signature. |
| Runtime probe | `pq/src/runtime.js` | Tries ML-DSA/ML-KEM key generation and reports the result; never fakes support. On Node 22 / OpenSSL 3.0 here: unsupported, XMSS available. |
| BNPL plan seal | `server/pq-plan.mjs` | Every quote from `POST /api/bnpl/quote` can carry an Ed25519 **and** ML-DSA-65 signature over the canonical plan JSON. `POST /api/bnpl/pq/verify` re-checks it with the pinned keys from `GET /api/bnpl/pq/keys`; one changed byte of the plan returns BLOCK. Stateless, so it never exhausts a one-time key. |
| Robot authorization sidecar | `robot/packages/core/src/robot-pq.js` | `PQ_HYBRID_ATTESTATION` over a guard authorization's receipt digest; frozen envelopes unchanged. |
| ML-KEM key encapsulation (all FIPS 203 sets, default 768) | `pq/src/mlkem.js` | Pure JS Module-LWE KEM: K-PKE + Fujisaki-Okamoto wrapper with implicit rejection, section 7 input checks. Validated byte-for-byte against NIST ACVP vectors (keygen/encaps/decaps, incl. modified-ciphertext rejection). Runs in milliseconds. |
| Hybrid seal (PQ confidentiality) | `pq/src/seal.js` | ML-KEM + X25519 AND-combiner -> SHA-256 transcript-bound key -> AES-256-GCM. Tamper and wrong keys surface as one `UNSEAL_FAILED`, no oracle. |
| Sealed authorizations | `robot/packages/core/src/robot-pq-seal.js` | `PQ_SEALED_AUTHORIZATION` carries the canonical authorization to the robot's hybrid key; the opened envelope still goes through ordinary `verifyAuthorization`. |
| ML-DSA signatures (all FIPS 204 sets, default 65) | `pq/src/mldsa.js` | Pure JS lattice signatures (Fiat-Shamir with aborts): stateless alternative/complement to XMSS, validated byte-for-byte against NIST ACVP vectors (deterministic keygen/sign, valid + modified verification). Ed25519+ML-DSA hybrid in `pq/src/hybrid.js`. |
| SLH-DSA signatures (all 12 FIPS 205 sets) | `pq/src/slhdsa.js` | Stateless hash-only signatures (SHA2 + SHAKE families): ACVP-validated keygen for every set and deterministic signing/verification for 128s in both families. Ed25519+SLH-DSA hybrid in `pq/src/hybrid.js`. Signing the -s sets takes seconds in pure JS (auth-path recomputation); -f sets are fast. |
| QKD interface | `pq/src/qkd.js` | Fail-closed adapter contract: without quantum-optical hardware it throws `QKD_HARDWARE_UNAVAILABLE`. No simulation is offered as cryptography. |

Sizes for the default set (XMSS-SHA2_10_256): public key 68 bytes
(OID‖root‖seed), signature 2,500 bytes — the RFC 8391 Table 3 figures.
Pure-JS key generation computes 1,024 leaves and takes seconds; signing
with the cached tree and verification are milliseconds (`npm --prefix pq
run demo` prints measured timings on the machine that runs it).

## What is NOT built (and not claimed)

- **QKD / quantum channels** — hardware, see above. `pq/src/qkd.js` is only the fail-closed adapter contract for real hardware; it refuses to operate without it.
- **Native ML-KEM/ML-DSA from the platform crypto library** — this
  runtime (Node 22/OpenSSL 3.0) does not expose them, so ML-KEM here is a
  pure-JS FIPS 203 implementation validated against NIST ACVP vectors
  (not a FIPS-validated module, not side-channel hardened; see the limits
  in `pq/src/mlkem.js`).
- **Post-quantum TLS in transit** — TLS is terminated by the hosting
  proxy (Vercel), not by this Node process, so the key-exchange group is
  not ours to set; Node 22 / OpenSSL 3.0 here also has no ML-KEM. What is
  available is the application-layer hybrid seal above, which encrypts a
  payload with ML-KEM + X25519 before it leaves the process.
- **Native ML-DSA from the platform library** — same situation as
  ML-KEM above: the ML-DSA here is the pure-JS FIPS 204 implementation
  (ACVP-validated), not a platform FIPS-validated module, and not
  side-channel hardened (the signer's rejection loop is the sensitive
  part; hedged signing is the default).
- **Native SLH-DSA from the platform library** — same situation: the
  implementation here is pure JS (ACVP-validated), not a platform
  FIPS-validated module.
- **XMSS^MT byte-compatibility with the xmss-reference codebase** — the
  hypertree here follows RFC 8391 section 4.2 and is tested against its
  own pinned regression vectors and the RFC section 5.4 sizes. Key
  derivation uses the RFC 4.2.6 per-tree seed shape plus the same per-leaf
  derivation as `pq/src/xmss.js`; it is not the reference PRFkeygen byte
  layout, so signatures are not interchangeable with that codebase.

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

`pq/test/` (74 tests) covers every family: XMSS^MT (deterministic pinned
root and signature digest, RFC section 5.4 sizes for all eight sets, OID
byte form, tree-boundary indices, tamper matrix, exhaustion, state MAC and
state file), XMSS deterministic regression
vectors (pinned root and signature digest for fixed seeds, plus the
XMSS-SHA2_10_256 REQUIRED-set root/OID/signature size), successive-index
behaviour, the tamper matrix (message, r, WOTS, auth, wrong key, truncation →
all `false`, never throws), exhaustion refusal, state MAC tamper/rollback
detection, state-file persist-before-release across reloads, hybrid PASS and
BLOCK paths (each half forged alone still BLOCKs), the runtime probe; ML-KEM
ACVP vectors (keygen, encapsulation, valid and modified-ciphertext
decapsulation); ML-DSA ACVP vectors; SLH-DSA (all 12 sets, ACVP keygen for
every set, deterministic sign/verify for 128s in both families, ACVP
verification vectors for every set); parameter-set sizes,
NTT-vs-schoolbook, byte encoding, malformed-key refusal, hybrid-seal
round-trip/tamper/wrong-key, the QKD fail-closed contract, and seeded mutation
fuzzing across the parsers (including SLH-DSA signatures and hybrids).
`python/slhdsa_verify.py` is an independent stdlib-only SLH-DSA-SHA2
verifier (128s/128f) checked against the same NIST vectors and a
JS-produced signature — a second implementation agreeing with the first
and with NIST, not with itself (CI conformance job). Robot sidecar tests
cover hybrid attestation, sealed authorizations and the SLH-DSA attestation
(`robot/test/robot-pq-seal.test.js`, `robot/test/robot-pq-slhdsa.test.js`).
`robot/test/robot-pq.test.js` covers the authorization sidecar end to end.
`pq/test/fuzz.test.js` adds seeded mutation fuzzing across every PQ
parser/verifier (XMSS, ML-KEM, ML-DSA, hybrids, seals): mutated inputs
must verify BLOCK/false, decapsulate to a different secret, or throw
only typed seal errors — never crash, never accept.
`python/slhdsa_verify.py` is an independent stdlib-only SLH-DSA-SHA2
verifier (128s/128f) checked against the same NIST vectors and a
JS-produced signature — a second implementation agreeing with the first
and with NIST, not with itself.

No security audit of the XMSS, ML-KEM, ML-DSA, or SLH-DSA implementations has been
performed; the constructions follow RFC 8391, FIPS 203, and FIPS 204
section by section and are validated against NIST vectors, which is a
reason to audit them cheaply, not a reason to skip the audit.
