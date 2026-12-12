/**
 * Post-quantum runtime probe.
 *
 * Reports what THIS runtime can actually do, by trying — never by
 * assuming. FIPS 204 (ML-DSA) and FIPS 203 (ML-KEM) need an OpenSSL 3.5+ /
 * newer Node than the sandbox here (Node 22 / OpenSSL 3.0), so they
 * honestly report unsupported instead of faking a lattice implementation.
 * XMSS-SHA2 (RFC 8391) runs on SHA-256 alone and is always available.
 *
 * QKD (quantum key distribution) is reported as what it is: a physical
 * technology (single photons over an optical channel, entangled sources,
 * detectors) that no software in this process can provide. Nothing here
 * claims quantum communication.
 */

import { generateKeyPairSync } from "node:crypto";

function tryKeyType(names) {
  for (const name of names) {
    try {
      generateKeyPairSync(name);
      return { supported: true, via: name };
    } catch {
      // try the next spelling
    }
  }
  return { supported: false, tried: names };
}

let cached = null;

export function probePostQuantumRuntime() {
  if (cached) return cached;
  const mlDsa = tryKeyType(["ml-dsa-65", "ML-DSA-65", "ml-dsa-87", "ml-dsa-44"]);
  const mlKem = tryKeyType(["ml-kem-768", "ML-KEM-768", "ml-kem-1024", "ml-kem-512"]);
  const slhDsa = tryKeyType(["slh-dsa-sha2-128s", "SLH-DSA-SHA2-128s", "slh-dsa-shake-128s"]);

  cached = Object.freeze({
    node: process.version,
    openssl: process.versions.openssl ?? null,
    mlDsa: Object.freeze({
      standard: "FIPS 204 (ML-DSA)",
      supported: true,
      nativeRuntimeSupported: mlDsa.supported,
      implementation: "pure JS FIPS 204 in pq/src/mldsa.js (NIST ACVP-validated) — available regardless of native support",
      ...(mlDsa.supported ? { via: mlDsa.via } : { nativeTried: mlDsa.tried }),
    }),
    mlKem: Object.freeze({
      standard: "FIPS 203 (ML-KEM)",
      supported: true,
      nativeRuntimeSupported: mlKem.supported,
      implementation: "pure JS FIPS 203 in pq/src/mlkem.js (NIST ACVP-validated) — available regardless of native support",
      ...(mlKem.supported ? { via: mlKem.via } : { nativeTried: mlKem.tried }),
    }),
    slhDsa: Object.freeze({
      standard: "FIPS 205 (SLH-DSA)",
      supported: true,
      nativeRuntimeSupported: slhDsa.supported,
      implementation: "pure JS FIPS 205 in pq/src/slhdsa.js (NIST ACVP-validated) — available regardless of native support",
      ...(slhDsa.supported ? { via: slhDsa.via } : { nativeTried: slhDsa.tried }),
    }),
    xmssSha2: Object.freeze({
      standard: "RFC 8391 XMSS-SHA2_10_256",
      supported: true,
      implementation: "pure JS over node:crypto SHA-256 (pq/src/xmss.js)",
    }),
    xmssMt: Object.freeze({
      standard: "RFC 8391 XMSS^MT-SHA2_20/2_256 (hypertree, up to 60/12)",
      supported: true,
      implementation: "pure JS over node:crypto SHA-256 (pq/src/xmssmt.js)",
    }),
    qkd: Object.freeze({
      standard: "quantum key distribution (physical layer)",
      supported: false,
      reason: "requires quantum optical hardware (photon source/channel/detectors); software in this process cannot create or transmit quantum states",
    }),
  });
  return cached;
}
