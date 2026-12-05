/**
 * XDR helpers — NODE ONLY.
 *
 * PIAR/1 does not parse XDR. It fingerprints the exact envelope string and
 * performs one cheap structural sanity check so a random string cannot be
 * presented as a transaction envelope. Amount/destination display for XDR
 * receipts requires an external XDR library and is intentionally out of scope
 * for the zero-dependency verifier.
 */

import { xdrFingerprint, MAX_XDR_CHARS } from "../../core/src/binding.js";

export { xdrFingerprint };

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const ENVELOPE_TX = 2;
const ENVELOPE_FEE_BUMP = 5;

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
