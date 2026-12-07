/**
 * QKD (quantum key distribution) — fail-closed interface, no simulation.
 *
 * QKD creates shared secret keys using quantum states over a physical
 * optical channel (photon sources, fiber/free-space links, single-photon
 * detectors). It cannot be implemented in software: any "QKD" computed
 * inside one process has no quantum channel and therefore no quantum
 * security. This module refuses to pretend otherwise.
 *
 * The contract for real deployments: supply an `adapter` backed by actual
 * QKD hardware (a vendor SDK over the device's control channel). The
 * adapter returns key material the hardware distilled; software here can
 * validate its length and provenance metadata, but cannot verify its
 * quantum origin — hence `quantumOriginVerifiedBySoftware: false` on
 * every session, always. Trust in the quantum part lives in the hardware
 * and its certification, not in this code.
 *
 * For post-quantum confidentiality in software today, use ML-KEM
 * (pq/src/mlkem.js) through the hybrid seal (pq/src/seal.js).
 */

export class QkdError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "QkdError";
    this.code = code;
  }
}
const fail = (code, message) => new QkdError(code, message);

export function probeQkd() {
  return Object.freeze({
    technology: "quantum key distribution",
    supported: false,
    requires: "quantum optical hardware (photon source, quantum channel, single-photon detectors) with a vendor driver exposing establishSession()",
    configuredAdapter: false,
    note: "software in this process cannot create, transmit, or detect quantum states; no simulation is offered as cryptography",
  });
}

/**
 * Open a QKD session through a hardware adapter.
 *
 * @param {object} args
 * @param {{establishSession: (opts:{keyLength:number}) => {keyBytes:Uint8Array, keyId?:string}}} [args.adapter]
 *   hardware-backed adapter; absent -> QKD_HARDWARE_UNAVAILABLE (fail closed)
 * @param {number} [args.keyLength=32]
 */
export function openQkdSession({ adapter, keyLength = 32 } = {}) {
  if (!Number.isSafeInteger(keyLength) || keyLength < 16 || keyLength > 512) {
    throw fail("MALFORMED_INPUT", "keyLength must be an integer in [16, 512]");
  }
  if (!adapter || typeof adapter.establishSession !== "function") {
    throw fail(
      "QKD_HARDWARE_UNAVAILABLE",
      "no QKD hardware adapter configured: quantum key distribution requires physical quantum-optical hardware and cannot be provided by software",
    );
  }
  const produced = adapter.establishSession({ keyLength });
  if (!produced || !(produced.keyBytes instanceof Uint8Array) || produced.keyBytes.length !== keyLength) {
    throw fail("MALFORMED_ADAPTER_OUTPUT", `QKD adapter must return exactly ${keyLength} key bytes`);
  }
  return Object.freeze({
    keyBytes: Buffer.from(produced.keyBytes),
    keyId: typeof produced.keyId === "string" ? produced.keyId : null,
    source: "external-qkd-adapter",
    quantumOriginVerifiedBySoftware: false,
  });
}
