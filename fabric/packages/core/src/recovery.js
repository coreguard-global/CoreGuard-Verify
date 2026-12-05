/**
 * FABRIC node recovery signatures.
 *
 * A FABRIC node proves it still owns its identity by signing a server-issued
 * challenge. The signed message is exactly:
 *
 *   fabric-recovery:<challenge_id>:<nonce>
 *
 * with an Ed25519 key. The public key is sent at bootstrap
 * (`recovery_public_key`); the private key never leaves the caller. Signing is
 * node-only (it needs node:crypto); verification is browser-safe.
 *
 * Matches the official SDK (fabric-protocol/fabric, sdk/src/recovery.ts).
 */

import { createPrivateKey, sign } from "node:crypto";

import { verifySignatureHex } from "../../../../piar1/packages/core/src/ed25519.js";

const HEX64_RE = /^[0-9a-f]{64}$/;

export function buildRecoveryMessage(challengeId, nonce) {
  if (typeof challengeId !== "string" || !challengeId) throw new TypeError("challengeId is required");
  if (typeof nonce !== "string" || !nonce) throw new TypeError("nonce is required");
  return `fabric-recovery:${challengeId}:${nonce}`;
}

/**
 * Sign the recovery message with an Ed25519 private key.
 * @param {string} message
 * @param {string|Buffer|{key:string|Buffer, passphrase?:string}} privateKey  PKCS#8 PEM/DER or object
 * @param {"base64"|"hex"} [encoding="base64"]  the official SDK default is base64
 */
export function signRecoveryMessage(message, privateKey, encoding = "base64") {
  if (typeof message !== "string" || !message) throw new TypeError("message is required");
  // Accept a KeyObject, { key, passphrase }, or raw key material.
  const key =
    privateKey && typeof privateKey === "object" && typeof privateKey.asymmetricKeyType === "string"
      ? privateKey
      : privateKey && typeof privateKey === "object" && "key" in privateKey
        ? createPrivateKey(privateKey)
        : createPrivateKey({ key: privateKey });
  const signature = sign(null, Buffer.from(message, "utf8"), key);
  return signature.toString(encoding);
}

/**
 * Verify a recovery signature against a 32-byte Ed25519 public key (hex).
 * @param {string} signature  base64 by default, or hex when encoding is hex
 */
export function verifyRecoverySignature({ message, signature, publicKeyHex, encoding = "base64" } = {}) {
  if (typeof message !== "string" || !message) return false;
  if (typeof signature !== "string" || !signature) return false;
  if (typeof publicKeyHex !== "string" || !HEX64_RE.test(publicKeyHex.toLowerCase())) return false;
  const bytes = Buffer.from(signature, encoding);
  if (bytes.length !== 64) return false;
  return verifySignatureHex(publicKeyHex.toLowerCase(), Buffer.from(message, "utf8"), bytes.toString("hex"));
}
