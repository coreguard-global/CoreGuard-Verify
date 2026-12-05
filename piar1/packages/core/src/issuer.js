/**
 * Ed25519 issuer — NODE ONLY.
 *
 * Never import this module from a browser bundle. It holds the only signing
 * path in the repository; the verifier never needs it. In production the
 * issuer key lives in a KMS/HSM and the service exposes only `sign(bytes)`.
 * The in-memory issuer exists so the CLI, tests and the demo are runnable.
 */

import {
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign as nodeSign,
  verify as nodeVerify,
} from "node:crypto";

import { verifySignatureHex } from "./ed25519.js";

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;

export function generateSeedHex() {
  return randomBytes(32).toString("hex");
}

function privateKeyFromSeed(seedHex) {
  if (typeof seedHex !== "string" || !HEX64_RE.test(seedHex)) {
    throw new TypeError("seedHex must be exactly 32 bytes of lowercase hex");
  }
  const der = Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(seedHex, "hex")]);
  return createPrivateKey({ key: der, format: "der", type: "pkcs8" });
}

export function publicKeyFromSeed(seedHex) {
  const priv = privateKeyFromSeed(seedHex);
  const spki = createPublicKey(priv).export({ type: "spki", format: "der" });
  return Buffer.from(spki.subarray(spki.length - 32)).toString("hex");
}

/**
 * Create an issuer object: `{ publicKeyHex, algorithm, sign(bytes) -> hex }`.
 * The seed is not exposed on the returned object.
 */
export function createIssuer({ seedHex, demoOnly = true } = {}) {
  const seed = seedHex ?? generateSeedHex();
  const priv = privateKeyFromSeed(seed);
  const spki = createPublicKey(priv).export({ type: "spki", format: "der" });
  const publicKeyHex = Buffer.from(spki.subarray(spki.length - 32)).toString("hex");

  return {
    publicKeyHex,
    algorithm: "Ed25519",
    demoOnly,
    sign(bytes) {
      if (!(bytes instanceof Uint8Array)) throw new TypeError("issuer.sign expects a Uint8Array");
      return nodeSign(null, Buffer.from(bytes), priv).toString("hex");
    },
  };
}

/** Independent Node-crypto verification, used by tests and issuance self-checks. */
export function verifyWithNode(publicKeyHex, message, signatureHex) {
  if (typeof publicKeyHex !== "string" || !HEX64_RE.test(publicKeyHex)) return false;
  if (typeof signatureHex !== "string" || !HEX128_RE.test(signatureHex)) return false;
  if (!(message instanceof Uint8Array)) return false;
  try {
    const spki = Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(publicKeyHex, "hex"),
    ]);
    const key = createPublicKey({ key: spki, format: "der", type: "spki" });
    return nodeVerify(null, Buffer.from(message), key, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

/**
 * Issuance mirror check: the signature must verify against the issuer's own
 * declared public key using the independent pure-JS verifier. This catches an
 * issuer object whose sign() is bound to a different key than it declares.
 */
export function assertIssuerSelfConsistent(issuer, message, signatureHex) {
  if (!issuer || typeof issuer.publicKeyHex !== "string") return false;
  return verifySignatureHex(issuer.publicKeyHex, message, signatureHex);
}
