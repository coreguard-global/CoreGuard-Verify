/**
 * Hybrid post-quantum sealing: ML-KEM + X25519 -> AES-256-GCM.
 *
 * Encrypting to a recipient needs a KEM, not a signature. This module
 * AND-combines two KEMs so the sealing key is recoverable only if BOTH
 * decapsulations succeed:
 *
 *   ML-KEM-768 (FIPS 203, pq/src/mlkem.js) — post-quantum confidentiality
 *   X25519 ephemeral key agreement       — classical baseline
 *
 *   key = SHA-256(domain || mlkemSS || x25519SS || binding)
 *   binding = SHA-256(domain || mlkemCT || ephemeralPk || recipientPkHash...)
 *
 * A harvest-now-decrypt-later attacker who records the envelope today
 * still needs the ML-KEM shared secret after CRQCs arrive; an attacker
 * against a hypothetical ML-KEM implementation flaw still faces X25519.
 * Decapsulation of a tampered ML-KEM ciphertext yields the implicit
 * rejection secret, so the derived AES key is wrong and GCM
 * authentication fails the open — no decryption oracle, no partial
 * plaintext, exactly one error surface (`UNSEAL_FAILED`).
 *
 * This protects data at rest / in transit between CoreGuard components.
 * It is not QKD (quantum key distribution needs optical hardware; see
 * pq/src/qkd.js) and the pure-JS ML-KEM is test-vector validated, not
 * side-channel hardened or FIPS-validated.
 */

import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, randomBytes as nodeRandomBytes } from "node:crypto";

import { MlKemError, mlkemDecaps, mlkemEncaps } from "./mlkem.js";

export { MlKemError };

const fail = (code, message) => new MlKemError(code, message);

const SEAL_DOMAIN = "COREGUARD-PQ-SEAL-v1";
export const SEAL_VERSION = 1;

const sha256 = (...parts) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};

const PKCS8_X25519_PREFIX = Buffer.from("302e020100300506032b656e04220420", "hex");
const SPKI_X25519_PREFIX = Buffer.from("302a300506032b656e032100", "hex");

const hexToBuffer = (hex, label, bytes) => {
  if (typeof hex !== "string" || !/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) {
    throw fail("MALFORMED_INPUT", `${label} must be even-length hex`);
  }
  const buf = Buffer.from(hex, "hex");
  if (bytes !== undefined && buf.length !== bytes) throw fail("MALFORMED_INPUT", `${label} must be ${bytes} bytes`);
  return buf;
};

const bufferFrom = (value, label) => {
  if (typeof value === "string") return Buffer.from(value, "utf8");
  if (value instanceof Uint8Array) return Buffer.from(value);
  throw fail("MALFORMED_INPUT", `${label} must be bytes or a string`);
};

/** House-style X25519 key pair from a 32-byte seed (tests/deterministic setups). */
export function x25519KeyPairFromSeedHex(seedHex) {
  const seed = hexToBuffer(seedHex, "x25519 seed", 32);
  return x25519KeyPairFromSeed(seed);
}

function x25519KeyPairFromSeed(seed) {
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_X25519_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  return { privateKey, publicKeyHex: spki.subarray(spki.length - 32).toString("hex") };
}

function x25519PublicKeyObject(rawBytes) {
  return createPublicKey({
    key: Buffer.concat([SPKI_X25519_PREFIX, rawBytes]),
    format: "der",
    type: "spki",
  });
}

function randomBytesExact(rng, n, label) {
  const produced = rng(n);
  if (!(produced instanceof Uint8Array) || produced.length !== n) {
    throw fail("MALFORMED_INPUT", `randomBytes for ${label} must return ${n} bytes`);
  }
  return Buffer.from(produced);
}

function validateRecipientPublic(recipientPublic) {
  if (!recipientPublic || typeof recipientPublic !== "object") {
    throw fail("MALFORMED_INPUT", "recipientPublic { parameterSet, mlkemEncapsulationKeyHex, x25519PublicKeyHex } is required");
  }
  const mlkemEk = hexToBuffer(recipientPublic.mlkemEncapsulationKeyHex, "mlkemEncapsulationKeyHex");
  const xPublic = hexToBuffer(recipientPublic.x25519PublicKeyHex, "x25519PublicKeyHex", 32);
  return { parameterSet: recipientPublic.parameterSet ?? "ML-KEM-768", mlkemEk, xPublic };
}

function sealBinding({ mlkemCiphertext, ephemeralPublic, mlkemPkHash, x25519PkHash }) {
  return sha256(
    Buffer.from(SEAL_DOMAIN, "utf8"),
    Buffer.from([0]),
    mlkemCiphertext,
    ephemeralPublic,
    mlkemPkHash,
    x25519PkHash,
  );
}

function sealingKey({ mlkemSharedSecret, x25519SharedSecret, binding }) {
  return sha256(
    Buffer.from(SEAL_DOMAIN, "utf8"),
    Buffer.from([1]),
    mlkemSharedSecret,
    x25519SharedSecret,
    binding,
  );
}

/**
 * Seal plaintext to a recipient hybrid public key.
 *
 * @param {object} args
 * @param {Uint8Array|string} args.plaintext
 * @param {{parameterSet?:string, mlkemEncapsulationKeyHex:string, x25519PublicKeyHex:string}} args.recipientPublic
 * @param {(n:number)=>Uint8Array} [args.randomBytes]
 * @returns {object} JSON-serializable seal envelope
 */
export function sealHybrid({ plaintext, recipientPublic, randomBytes: rng = nodeRandomBytes } = {}) {
  const recipient = validateRecipientPublic(recipientPublic);
  const data = bufferFrom(plaintext, "plaintext");

  const encapsulation = mlkemEncaps({ encapsulationKey: recipient.mlkemEk, randomBytes: rng });
  const ephemeral = x25519KeyPairFromSeed(randomBytesExact(rng, 32, "x25519 ephemeral seed"));
  const ephemeralPublic = Buffer.from(ephemeral.publicKeyHex, "hex");
  const x25519SharedSecret = diffieHellman({
    privateKey: ephemeral.privateKey,
    publicKey: x25519PublicKeyObject(recipient.xPublic),
  });

  const mlkemPkHash = sha256(recipient.mlkemEk);
  const x25519PkHash = sha256(recipient.xPublic);
  const binding = sealBinding({
    mlkemCiphertext: encapsulation.ciphertext,
    ephemeralPublic,
    mlkemPkHash,
    x25519PkHash,
  });
  const key = sealingKey({ mlkemSharedSecret: encapsulation.sharedSecret, x25519SharedSecret, binding });

  const nonce = randomBytesExact(rng, 12, "AES-GCM nonce");
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    v: SEAL_VERSION,
    algorithm: `${encapsulation.parameterSet}+X25519/AES-256-GCM`,
    parameterSet: encapsulation.parameterSet,
    recipient: { mlkemPkHashHex: mlkemPkHash.toString("hex"), x25519PkHashHex: x25519PkHash.toString("hex") },
    mlkem: { ciphertextHex: encapsulation.ciphertext.toString("hex") },
    x25519: { ephemeralPublicKeyHex: ephemeral.publicKeyHex },
    nonceHex: nonce.toString("hex"),
    ciphertextHex: ciphertext.toString("hex"),
    tagHex: tag.toString("hex"),
  };
}

/**
 * Open a seal with the recipient hybrid private key.
 * Throws MlKemError: MALFORMED_SEAL for shape errors, UNSEAL_FAILED for
 * any authentication/decapsulation mismatch (wrong key, tampered bytes —
 * deliberately indistinguishable).
 *
 * @param {object} args
 * @param {object} args.envelope
 * @param {{mlkemDecapsulationKeyHex:string, x25519PrivateSeedHex:string}} args.recipientPrivate
 * @param {object} [args.recipientPublic] when supplied, must match the seal's recipient hashes
 * @returns {Buffer} plaintext
 */
export function openHybridSeal({ envelope, recipientPrivate, recipientPublic } = {}) {
  const malformed = (message) => fail("MALFORMED_SEAL", message);
  if (!envelope || typeof envelope !== "object" || envelope.v !== SEAL_VERSION || !envelope.mlkem || !envelope.x25519 || !envelope.recipient) {
    throw malformed("unsupported seal envelope shape");
  }
  if (!recipientPrivate || typeof recipientPrivate !== "object") {
    throw fail("MALFORMED_INPUT", "recipientPrivate { mlkemDecapsulationKeyHex, x25519PrivateSeedHex } is required");
  }

  let mlkemCiphertext;
  let ephemeralPublic;
  let nonce;
  let ciphertext;
  let tag;
  let mlkemPkHash;
  let x25519PkHash;
  try {
    mlkemCiphertext = hexToBuffer(envelope.mlkem.ciphertextHex, "mlkem.ciphertextHex");
    ephemeralPublic = hexToBuffer(envelope.x25519.ephemeralPublicKeyHex, "x25519.ephemeralPublicKeyHex", 32);
    nonce = hexToBuffer(envelope.nonceHex, "nonceHex", 12);
    ciphertext = hexToBuffer(envelope.ciphertextHex, "ciphertextHex");
    tag = hexToBuffer(envelope.tagHex, "tagHex", 16);
    mlkemPkHash = hexToBuffer(envelope.recipient.mlkemPkHashHex, "recipient.mlkemPkHashHex", 32);
    x25519PkHash = hexToBuffer(envelope.recipient.x25519PkHashHex, "recipient.x25519PkHashHex", 32);
  } catch (e) {
    throw malformed(e.message);
  }

  if (recipientPublic) {
    const recipient = validateRecipientPublic(recipientPublic);
    const matches = sha256(recipient.mlkemEk).equals(mlkemPkHash)
      && sha256(recipient.xPublic).equals(x25519PkHash);
    if (!matches) throw fail("UNSEAL_FAILED", "recipient public key does not match this seal");
  }

  const mlkemDk = hexToBuffer(recipientPrivate.mlkemDecapsulationKeyHex, "mlkemDecapsulationKeyHex");
  const xSeed = hexToBuffer(recipientPrivate.x25519PrivateSeedHex, "x25519PrivateSeedHex", 32);

  let mlkemSharedSecret;
  let x25519SharedSecret;
  try {
    mlkemSharedSecret = mlkemDecaps({ decapsulationKey: mlkemDk, ciphertext: mlkemCiphertext }).sharedSecret;
    const recipientKeys = x25519KeyPairFromSeed(xSeed);
    x25519SharedSecret = diffieHellman({
      privateKey: recipientKeys.privateKey,
      publicKey: x25519PublicKeyObject(ephemeralPublic),
    });
  } catch (e) {
    if (e instanceof MlKemError && e.code === "MALFORMED_CIPHERTEXT") throw malformed(e.message);
    throw fail("UNSEAL_FAILED", `key establishment failed: ${e.message}`);
  }

  const binding = sealBinding({ mlkemCiphertext, ephemeralPublic, mlkemPkHash, x25519PkHash });
  const key = sealingKey({ mlkemSharedSecret, x25519SharedSecret, binding });

  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw fail("UNSEAL_FAILED", "seal authentication failed (wrong key or tampered seal)");
  }
}
