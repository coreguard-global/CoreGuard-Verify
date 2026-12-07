/**
 * XDR helpers — NODE ONLY.
 *
 * PIAR/1 does not parse XDR. It fingerprints the exact envelope string and
 * performs one cheap structural sanity check so a random string cannot be
 * presented as a transaction envelope. Amount/destination display for XDR
 * receipts requires an external XDR library and is intentionally out of scope
 * for the zero-dependency verifier.
 */

import { createHash } from "node:crypto";

import { xdrFingerprint, MAX_XDR_CHARS } from "../../core/src/binding.js";

export { xdrFingerprint };

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const ENVELOPE_TX = 2;
const ENVELOPE_FEE_BUMP = 5;

// DecoratedSignature sizes: Stellar's fixed hint(4)+signature(64) = 68, and
// Pi's length-prefixed variant hint(4)+length(4)+signature(64) = 72.
const SIGNATURE_SIZES = [68, 72];

/**
 * @returns {{valid:boolean, reason:string|null, size:number|null, envelopeType:number|null}}
 */
export function inspectEnvelopeXdr(xdr) {
  if (typeof xdr !== "string" || xdr.length === 0) {
    return { valid: false, reason: "xdr must be a non-empty string", size: null, envelopeType: null };
  }
  if (xdr.length > MAX_XDR_CHARS) {
    return { valid: false, reason: "xdr is unreasonably large", size: null, envelopeType: null };
  }
  if (xdr.length % 4 !== 0 || !BASE64_RE.test(xdr)) {
    return { valid: false, reason: "xdr must be standard base64 with padding", size: null, envelopeType: null };
  }
  let bytes;
  try {
    bytes = Buffer.from(xdr, "base64");
  } catch {
    return { valid: false, reason: "xdr is not valid base64", size: null, envelopeType: null };
  }
  if (bytes.length < 100) {
    return { valid: false, reason: "xdr is too short to be a transaction envelope", size: bytes.length, envelopeType: null };
  }
  // XDR union discriminant: EnvelopeTypeTx = 2, EnvelopeTypeTxFeeBump = 5.
  const envelopeType = bytes.readUInt32BE(0);
  if (envelopeType !== ENVELOPE_TX && envelopeType !== ENVELOPE_FEE_BUMP) {
    return {
      valid: false,
      reason: `unexpected envelope type ${envelopeType} (expected ${ENVELOPE_TX} or ${ENVELOPE_FEE_BUMP})`,
      size: bytes.length,
      envelopeType,
    };
  }
  return { valid: true, reason: null, size: bytes.length, envelopeType };
}

export function assertEnvelopeXdr(xdr) {
  const info = inspectEnvelopeXdr(xdr);
  if (!info.valid) throw new TypeError(`invalid XDR envelope: ${info.reason}`);
  return info;
}

/**
 * Recompute the Stellar transaction hash from the envelope itself:
 *   hash = SHA256(networkId || envelopeType || transaction)
 * where networkId = SHA256(network passphrase). The transaction boundary is
 * located from the trailing signature array, which is the only structure at
 * the end of the envelope. If the boundary is not unique the function throws:
 * it never guesses.
 *
 * @returns {string} lowercase 64-char hex hash
 */
export function transactionHashFromEnvelope(xdr, networkPassphrase) {
  const info = inspectEnvelopeXdr(xdr);
  if (!info.valid) throw new TypeError(`invalid XDR envelope: ${info.reason}`);
  if (info.envelopeType !== ENVELOPE_TX) {
    throw new Error("fee-bump envelopes are not supported for hash recomputation");
  }
  if (typeof networkPassphrase !== "string" || networkPassphrase.length === 0) {
    throw new TypeError("networkPassphrase is required");
  }
  const bytes = Buffer.from(xdr, "base64");
  const length = bytes.length;

  const boundaries = new Set();
  for (const perSignature of SIGNATURE_SIZES) {
    for (let count = 1; count <= 20; count++) {
      const offset = length - 4 - count * perSignature;
      if (offset > 4 && offset < length && bytes.readUInt32BE(offset) === count) boundaries.add(offset);
    }
  }
  if (boundaries.size !== 1) {
    throw new Error(`cannot determine the transaction boundary uniquely (${boundaries.size} candidates)`);
  }
  const txEnd = [...boundaries][0];

  const networkId = createHash("sha256").update(Buffer.from(networkPassphrase, "utf8")).digest();
  const discriminant = Buffer.alloc(4);
  discriminant.writeUInt32BE(ENVELOPE_TX);
  return createHash("sha256")
    .update(Buffer.concat([networkId, discriminant, bytes.subarray(4, txEnd)]))
    .digest("hex");
}
