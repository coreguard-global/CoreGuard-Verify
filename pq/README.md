# CoreGuard PQ — post-quantum hybrid signatures

Real post-quantum **signatures** for CoreGuard receipts and robot
authorizations: the existing Ed25519 signature **and** an XMSS-SHA2
signature (RFC 8391, hash-based), AND-combined so a verifier requires both.
No quantum hardware and no QKD. ML-KEM, ML-DSA and SLH-DSA are pure-JS,
ACVP-validated implementations — not platform FIPS-validated modules and not
audited; see `docs/POST-QUANTUM.md` for exactly what is and is not built.

## Quick start

```sh
npm --prefix pq test    # 74 tests: XMSS, XMSS^MT, ML-KEM + ML-DSA + SLH-DSA (ACVP vectors), hybrid seal/sign, QKD fail-closed, probe
npm --prefix pq run demo
```

## Usage

```js
import {
  createXmssStateFile,
  ed25519IssuerFromSeedHex,
  signHybridWithStateFile,
  verifyHybrid,
} from "./pq/src/index.js";

const classical = ed25519IssuerFromSeedHex(seedHex); // house-style issuer
const { publicKey } = createXmssStateFile("xmss-state.json", { h: 10 }); // once

// The advanced XMSS state is persisted BEFORE the envelope is returned.
const envelope = signHybridWithStateFile({
  classicalIssuer: classical,
  pqStatePath: "xmss-state.json",
  message: canonicalReceiptJson,
});

const result = verifyHybrid({
  envelope,
  message: canonicalReceiptJson,
  classicalPublicKeys: [classical.publicKeyHex], // pinned
  pqPublicKey: publicKey,                        // pinned
});
// result.decision === "PASS" only if BOTH signatures validate.
```

Post-quantum *signatures* now come in three families: XMSS (hash-based,
stateful), ML-DSA (FIPS 204 lattice, stateless, ACVP-validated pure
JS in `pq/src/mldsa.js`), and SLH-DSA (FIPS 205 hash-only, stateless,
all 12 sets in `pq/src/slhdsa.js`), each AND-combinable with Ed25519.
XMSS^MT (`pq/src/xmssmt.js`) adds the RFC 8391 hypertree: up to 2^60
signatures from one key, all eight SHA2-256 sets with real OIDs, same
state rules as XMSS.

Post-quantum *encryption* (confidentiality) is also here: ML-KEM
(FIPS 203, ACVP-validated pure JS) AND-combined with X25519 into an
AES-256-GCM seal — see `sealHybrid` / `openHybridSeal` in
`pq/src/seal.js`. QKD remains hardware-only (`pq/src/qkd.js` refuses
without an adapter); nothing simulates it.

Robot Payment Guard integration: `robot/packages/core/src/robot-pq.js`
signs a `PQ_HYBRID_ATTESTATION` sidecar over a guard authorization's
receipt digest (`attestAuthorizationPqHybrid` /
`verifyAuthorizationPqHybrid`); sealed authorizations to a robot's
`sealAuthorization` / `openAuthorization` (`robot-pq-seal.js`).

## State rules (read these)

XMSS is **stateful**: each index is a one-time key. Never restore an old
state file, never copy one state file to two signers, and rotate the key
pair when the tree is exhausted (h=10 → 1,024 signatures). The state file
is MAC-protected against tampering/rollback of the file contents, and the
file signer persists the next index before releasing any signature.
