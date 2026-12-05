/**
 * Browser-safe Ed25519 verification wrapper.
 *
 * The primitive itself is vendored from PiProof's web-ed25519.js (PiOS, see
 * vendor/piproof/NOTICE): a verify-only, pure-JS RFC 8032 implementation that
 * works where WebCrypto Ed25519 is missing (including older Pi Browser
 * builds). There is deliberately no signing path in the browser bundle.
 */

import { ed25519Verify, sha512 } from "../../../vendor/piproof/web-ed25519.js";
import { hexToBytes, utf8Bytes } from "./sha256.js";

export { ed25519Verify, sha512 };

/**
 * @param {string} publicKeyHex 32-byte Ed25519 public key as hex
 * @param {Uint8Array} message
 * @param {string} signatureHex 64-byte signature as hex
 * @returns {boolean}
 */
export function verifySignatureHex(publicKeyHex, message, signatureHex) {
  if (typeof publicKeyHex !== "string" || !/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) return false;
  if (typeof signatureHex !== "string" || !/^[0-9a-fA-F]{128}$/.test(signatureHex)) return false;
  if (!(message instanceof Uint8Array)) return false;
  try {
    return ed25519Verify(hexToBytes(publicKeyHex), message, hexToBytes(signatureHex));
  } catch {
    return false;
  }
}

export function verifySignatureUtf8(publicKeyHex, message, signatureHex) {
  if (typeof message !== "string") return false;
  return verifySignatureHex(publicKeyHex, utf8Bytes(message), signatureHex);
}

export function verifySignatureBytes(publicKeyHex, message, signature) {
  if (!(message instanceof Uint8Array) || !(signature instanceof Uint8Array)) return false;
  try {
    return ed25519Verify(hexToBytes(publicKeyHex), message, signature);
  } catch {
    return false;
  }
}
