/**
 * Hybrid post-quantum + classical signatures (AND combiner).
 *
 * A hybrid signature here is valid only if BOTH signatures validate over the
 * same domain-separated preimage:
 *
 *   Ed25519 (classical, what CoreGuard already issues with) AND
 *   XMSS-SHA2 (hash-based, RFC 8391 — no Shor-vulnerable math)
 *
 * An AND combiner stays secure if either component stays secure: a future
 * cryptographically relevant quantum computer breaks the Ed25519 half and
 * still cannot forge the XMSS half; a bug in one implementation still
 * leaves the other. Verification is fail-closed: missing, malformed,
 * unpinned or mismatched material is BLOCK, never an exception-as-pass.
 *
 * The preimage binds both public keys, so a signature made for one key
 * pair cannot be replayed under another:
 *
 *   preimage = SHA-256("COREGUARD-PQ-HYBRID-v1" || 0x00 ||
 *                      classicalPk || stable(pqPk) || message)
 *
 * Signing order is deliberate: the XMSS one-time key is burned (and, in the
 * state-file variant, persisted) BEFORE the classical signature is even
 * requested, and the envelope is returned only after both exist. A failure
 * anywhere after the burn wastes one index — safe, never reused.
 */

import { createHash, createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from "node:crypto";

import {
  slhdsaSign,
  slhdsaSizes,
  slhdsaVerify,
} from "./slhdsa.js";
import {
  mldsaPublicKeyFromSecretKey,
  mldsaSign,
  mldsaVerify,
} from "./mldsa.js";
import {
  XmssError,
  encodeXmssPublicKey,
  loadXmssStateFile,
  signWithXmssStateFile,
  xmssPublicKeyFromState,
  xmssSign,
  xmssVerify,
} from "./xmss.js";

export const HYBRID_VERSION = 1;
export const HYBRID_DOMAIN = "COREGUARD-PQ-HYBRID-v1";

const fail = (code, message) => new XmssError(code, message);

const sha256 = (...parts) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};

const stable = (value) => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
};

const messageBytes = (message) => {
  if (typeof message === "string") return Buffer.from(message, "utf8");
  if (message instanceof Uint8Array) return Buffer.from(message);
  throw fail("MALFORMED_INPUT", "message must be bytes or a string");
};

/* ------------------------------------------------------------- Ed25519 side */

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** Build a house-style issuer { publicKeyHex, sign(bytes)->hex } from a 32-byte seed hex. */
export function ed25519IssuerFromSeedHex(seedHex) {
  if (typeof seedHex !== "string" || !/^[0-9a-f]{64}$/.test(seedHex)) {
    throw fail("MALFORMED_INPUT", "Ed25519 seed must be 32 bytes of lowercase hex");
  }
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(seedHex, "hex")]),
    format: "der",
    type: "pkcs8",
  });
  const spki = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  const publicKeyHex = spki.subarray(spki.length - 32).toString("hex");
  return {
    publicKeyHex,
    sign: (bytes) => cryptoSign(null, Buffer.from(bytes), privateKey).toString("hex"),
  };
}

function defaultClassicalVerify(publicKeyHex, message, signatureHex) {
  try {
    const key = createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(publicKeyHex, "hex")]),
      format: "der",
      type: "spki",
    });
    return cryptoVerify(null, Buffer.from(message), key, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

function validateClassicalIssuer(issuer) {
  if (!issuer || typeof issuer.sign !== "function" || typeof issuer.publicKeyHex !== "string" || !/^[0-9a-f]{64}$/.test(issuer.publicKeyHex)) {
    throw fail("MALFORMED_INPUT", "classical issuer must be { publicKeyHex, sign(bytes) }");
  }
  return issuer;
}

/* ---------------------------------------------------------------- preimage */

function pqKeyBinding(pqPublicKey) {
  try {
    return encodeXmssPublicKey(pqPublicKey);
  } catch {
    return sha256(Buffer.from(stable(pqPublicKey), "utf8"));
  }
}

export function hybridPreimage(message, classicalPublicKeyHex, pqPublicKey) {
  return sha256(
    Buffer.from(HYBRID_DOMAIN, "utf8"),
    Buffer.from([0]),
    Buffer.from(classicalPublicKeyHex, "hex"),
    pqKeyBinding(pqPublicKey),
    messageBytes(message),
  );
}

/* ------------------------------------------------------------------- sign */

function signCore({ classicalIssuer, pqPublicKey, pqSignOnce, message }) {
  const issuer = validateClassicalIssuer(classicalIssuer);
  const msg = messageBytes(message);
  const preimage = hybridPreimage(msg, issuer.publicKeyHex, pqPublicKey);

  // Burn (and persist, in the file variant) the XMSS one-time key first.
  const pqResult = pqSignOnce(preimage);

  let classicalSignatureHex;
  try {
    const produced = issuer.sign(preimage);
    classicalSignatureHex = Buffer.isBuffer(produced) || produced instanceof Uint8Array
      ? Buffer.from(produced).toString("hex")
      : produced;
  } catch (e) {
    throw fail("CLASSICAL_SIGN_FAILED", `classical sign failed after the PQ index was burned; no envelope released: ${e.message}`);
  }
  if (typeof classicalSignatureHex !== "string" || !/^[0-9a-f]{128}$/.test(classicalSignatureHex)) {
    throw fail("CLASSICAL_SIGN_FAILED", "classical issuer.sign must return 64 bytes of lowercase hex");
  }

  return {
    v: HYBRID_VERSION,
    algorithm: `Ed25519+${pqPublicKey.algorithm}`,
    classical: { publicKeyHex: issuer.publicKeyHex, signatureHex: classicalSignatureHex },
    pq: { publicKey: pqPublicKey, signatureHex: Buffer.from(pqResult.signature).toString("hex"), idx: pqResult.idx },
    messageDigestHex: sha256(msg).toString("hex"),
  };
}

/**
 * Sign with a classical issuer and an in-memory XMSS state.
 * The XMSS state's index advances before this returns (see xmssSign):
 * persist it (serializeXmssState) before releasing the envelope.
 */
export function signHybrid({ classicalIssuer, pqState, message }) {
  const pqPublicKey = xmssPublicKeyFromState(pqState);
  return signCore({
    classicalIssuer,
    pqPublicKey,
    pqSignOnce: (preimage) => xmssSign(pqState, preimage),
    message,
  });
}

/**
 * Sign with a classical issuer and a file-backed XMSS state. The advanced
 * state is persisted to disk BEFORE the envelope exists; a persist failure
 * throws and releases nothing.
 */
export function signHybridWithStateFile({ classicalIssuer, pqStatePath, message }) {
  // The PQ public key is bound into the preimage, so read it up front.
  // signWithXmssStateFile then reloads, burns one index and persists the
  // advanced state before the envelope is built — persist-before-release.
  const pqPublicKey = xmssPublicKeyFromState(loadXmssStateFile(pqStatePath));
  return signCore({
    classicalIssuer,
    pqPublicKey,
    pqSignOnce: (preimage) => signWithXmssStateFile(pqStatePath, preimage),
    message,
  });
}

/* ----------------------------------------------------------------- verify */

/**
 * Verify a hybrid envelope. Fail-closed structured result; never throws on
 * malformed input.
 *
 * @param {object} args
 * @param {object} args.envelope
 * @param {Uint8Array|string} args.message
 * @param {string[]} args.classicalPublicKeys pinned Ed25519 keys (hex)
 * @param {object} args.pqPublicKey pinned XMSS public key
 * @param {(publicKeyHex:string, message:Uint8Array, signatureHex:string)=>boolean} [args.classicalVerifier]
 */
export function verifyHybrid({ envelope, message, classicalPublicKeys, pqPublicKey, classicalVerifier } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  let msg;
  try {
    msg = messageBytes(message);
  } catch {
    add("MALFORMED_INPUT", false, "message must be bytes or a string");
    return finish();
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    add("MALFORMED_INPUT", false, "hybrid envelope is required");
    return finish();
  }
  if (envelope.v !== HYBRID_VERSION || !envelope.classical || !envelope.pq) {
    add("MALFORMED_INPUT", false, "unsupported hybrid envelope shape");
    return finish();
  }
  if (typeof envelope.messageDigestHex === "string") {
    add("MESSAGE_DIGEST_MATCH", envelope.messageDigestHex === sha256(msg).toString("hex"), "message digest");
  }

  // PQ public key must be exactly the pinned one.
  const pqMatches = stable(envelope.pq.publicKey ?? null) === stable(pqPublicKey ?? null);
  add("PQ_PUBLIC_KEY_PINNED", pqMatches && Boolean(pqPublicKey), "envelope PQ key is the pinned key");

  const pinnedClassical = (Array.isArray(classicalPublicKeys) ? classicalPublicKeys : classicalPublicKeys ? [classicalPublicKeys] : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.publicKeyHex))
    .filter((key) => typeof key === "string" && /^[0-9a-f]{64}$/.test(key.toLowerCase()))
    .map((key) => key.toLowerCase());
  const envelopeClassicalHex = typeof envelope.classical.publicKeyHex === "string" ? envelope.classical.publicKeyHex.toLowerCase() : "";
  add("CLASSICAL_KEY_PINNED", pinnedClassical.includes(envelopeClassicalHex), "envelope classical key is pinned");

  const preimage = (() => {
    try {
      if (!/^[0-9a-f]{64}$/.test(envelopeClassicalHex) || !pqPublicKey) return null;
      return hybridPreimage(msg, envelopeClassicalHex, pqPublicKey);
    } catch {
      return null;
    }
  })();

  const verifyFn = classicalVerifier || defaultClassicalVerify;
  let classicalOk = false;
  if (preimage && typeof envelope.classical.signatureHex === "string" && /^[0-9a-f]{128}$/.test(envelope.classical.signatureHex)) {
    classicalOk = pinnedClassical.some((key) => {
      try { return Boolean(verifyFn(key, preimage, envelope.classical.signatureHex)); } catch { return false; }
    });
  }
  add("CLASSICAL_SIGNATURE_VALID", classicalOk, "Ed25519 signature over the hybrid preimage");

  let pqOk = false;
  if (preimage && pqPublicKey && typeof envelope.pq.signatureHex === "string" && /^[0-9a-f]*$/.test(envelope.pq.signatureHex)) {
    pqOk = xmssVerify(pqPublicKey, preimage, Buffer.from(envelope.pq.signatureHex, "hex"));
  }
  add("PQ_SIGNATURE_VALID", pqOk, "XMSS signature over the hybrid preimage");

  return finish();
}

/* ------------------------------------------------- Ed25519 + ML-DSA hybrid */

export const MLDSA_HYBRID_DOMAIN = "COREGUARD-PQ-MLDSA-HYBRID-v1";

function mldsaHybridPreimage(message, classicalPublicKeyHex, mldsaPublicKeyBytes) {
  return sha256(
    Buffer.from(MLDSA_HYBRID_DOMAIN, "utf8"),
    Buffer.from([0]),
    Buffer.from(classicalPublicKeyHex, "hex"),
    mldsaPublicKeyBytes,
    messageBytes(message),
  );
}

const mldsaKeyBytes = (value) => {
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && /^[0-9a-fA-F]*$/.test(value) && value.length % 2 === 0) return Buffer.from(value, "hex");
  return null;
};

/**
 * Sign with Ed25519 AND ML-DSA over one key-bound preimage. Stateless
 * counterpart to the XMSS hybrid above: safe if either component holds.
 */
export function signHybridMlDsa({ classicalIssuer, mldsaSecretKey, message } = {}) {
  const issuer = validateClassicalIssuer(classicalIssuer);
  const { parameterSet, publicKey } = mldsaPublicKeyFromSecretKey(mldsaSecretKey);
  const msg = messageBytes(message);
  const preimage = mldsaHybridPreimage(msg, issuer.publicKeyHex, publicKey);

  const pqSigned = mldsaSign({ secretKey: mldsaSecretKey, message: preimage });
  let classicalSignatureHex;
  try {
    const produced = issuer.sign(preimage);
    classicalSignatureHex = Buffer.isBuffer(produced) || produced instanceof Uint8Array
      ? Buffer.from(produced).toString("hex")
      : produced;
  } catch (e) {
    throw fail("CLASSICAL_SIGN_FAILED", `classical sign failed; no envelope released: ${e.message}`);
  }
  if (typeof classicalSignatureHex !== "string" || !/^[0-9a-f]{128}$/.test(classicalSignatureHex)) {
    throw fail("CLASSICAL_SIGN_FAILED", "classical issuer.sign must return 64 bytes of lowercase hex");
  }
  return {
    v: HYBRID_VERSION,
    algorithm: `Ed25519+${parameterSet}`,
    classical: { publicKeyHex: issuer.publicKeyHex, signatureHex: classicalSignatureHex },
    mldsa: { publicKeyHex: publicKey.toString("hex"), signatureHex: pqSigned.signature.toString("hex") },
    messageDigestHex: sha256(msg).toString("hex"),
  };
}

/**
 * Verify an Ed25519+ML-DSA hybrid envelope. Fail-closed; never throws.
 * `mldsaPublicKey` may be bytes or hex.
 */
export function verifyHybridMlDsa({ envelope, message, classicalPublicKeys, mldsaPublicKey, classicalVerifier } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  let msg;
  try {
    msg = messageBytes(message);
  } catch {
    add("MALFORMED_INPUT", false, "message must be bytes or a string");
    return finish();
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) || envelope.v !== HYBRID_VERSION || !envelope.classical || !envelope.mldsa) {
    add("MALFORMED_INPUT", false, "unsupported ML-DSA hybrid envelope shape");
    return finish();
  }
  if (typeof envelope.messageDigestHex === "string") {
    add("MESSAGE_DIGEST_MATCH", envelope.messageDigestHex === sha256(msg).toString("hex"), "message digest");
  }

  const pinnedPkBytes = mldsaKeyBytes(mldsaPublicKey);
  const envelopePkHex = typeof envelope.mldsa.publicKeyHex === "string" ? envelope.mldsa.publicKeyHex.toLowerCase() : "";
  add(
    "PQ_PUBLIC_KEY_PINNED",
    Boolean(pinnedPkBytes) && envelopePkHex === pinnedPkBytes.toString("hex"),
    "envelope ML-DSA key is the pinned key",
  );

  const pinnedClassical = (Array.isArray(classicalPublicKeys) ? classicalPublicKeys : classicalPublicKeys ? [classicalPublicKeys] : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.publicKeyHex))
    .filter((key) => typeof key === "string" && /^[0-9a-f]{64}$/.test(key.toLowerCase()))
    .map((key) => key.toLowerCase());
  const envelopeClassicalHex = typeof envelope.classical.publicKeyHex === "string" ? envelope.classical.publicKeyHex.toLowerCase() : "";
  add("CLASSICAL_KEY_PINNED", pinnedClassical.includes(envelopeClassicalHex), "envelope classical key is pinned");

  const preimage = (() => {
    try {
      if (!/^[0-9a-f]{64}$/.test(envelopeClassicalHex) || !pinnedPkBytes) return null;
      return mldsaHybridPreimage(msg, envelopeClassicalHex, pinnedPkBytes);
    } catch {
      return null;
    }
  })();

  const verifyFn = classicalVerifier || defaultClassicalVerify;
  let classicalOk = false;
  if (preimage && typeof envelope.classical.signatureHex === "string" && /^[0-9a-f]{128}$/.test(envelope.classical.signatureHex)) {
    classicalOk = pinnedClassical.some((key) => {
      try { return Boolean(verifyFn(key, preimage, envelope.classical.signatureHex)); } catch { return false; }
    });
  }
  add("CLASSICAL_SIGNATURE_VALID", classicalOk, "Ed25519 signature over the hybrid preimage");

  let pqOk = false;
  if (preimage && pinnedPkBytes && typeof envelope.mldsa.signatureHex === "string" && /^[0-9a-f]*$/.test(envelope.mldsa.signatureHex)) {
    pqOk = mldsaVerify({
      publicKey: pinnedPkBytes,
      message: preimage,
      signature: Buffer.from(envelope.mldsa.signatureHex, "hex"),
    });
  }
  add("PQ_SIGNATURE_VALID", pqOk, "ML-DSA signature over the hybrid preimage");

  return finish();
}

/* ------------------------------------------------ Ed25519 + SLH-DSA hybrid */

export const SLHDSA_HYBRID_DOMAIN = "COREGUARD-PQ-SLHDSA-HYBRID-v1";

function slhdsaHybridPreimage(message, classicalPublicKeyHex, slhdsaPublicKeyBytes) {
  return sha256(
    Buffer.from(SLHDSA_HYBRID_DOMAIN, "utf8"),
    Buffer.from([0]),
    Buffer.from(classicalPublicKeyHex, "hex"),
    slhdsaPublicKeyBytes,
    messageBytes(message),
  );
}

/**
 * Sign with Ed25519 AND SLH-DSA over one key-bound preimage.
 * `slhdsaParameterSet` is required (key lengths alone are ambiguous
 * across sets). The SLH-DSA public key is read from the secret key's
 * embedded pk part (pk.seed || pk.root), so no recomputation is needed.
 */
export function signHybridSlhDsa({ classicalIssuer, slhdsaSecretKey, slhdsaParameterSet, message } = {}) {
  const issuer = validateClassicalIssuer(classicalIssuer);
  if (!slhdsaParameterSet) throw fail("MALFORMED_INPUT", "slhdsaParameterSet is required (e.g. SLH-DSA-SHA2-128f)");
  
  const sizes = slhdsaSizes(slhdsaParameterSet);
  const sk = slhdsaSecretKey instanceof Uint8Array ? Buffer.from(slhdsaSecretKey) : Buffer.from(String(slhdsaSecretKey), "hex");
  if (sk.length !== sizes.secretKeyLength) throw fail("MALFORMED_INPUT", `secret key must be ${sizes.secretKeyLength} bytes for ${slhdsaParameterSet}`);
  const n = sizes.publicKeyLength / 2;
  const publicKey = sk.subarray(2 * n, 4 * n);
  const msg = messageBytes(message);
  const preimage = slhdsaHybridPreimage(msg, issuer.publicKeyHex, publicKey);

  const pqSigned = slhdsaSign({ secretKey: sk, message: preimage, parameterSet: slhdsaParameterSet });
  let classicalSignatureHex;
  try {
    const produced = issuer.sign(preimage);
    classicalSignatureHex = Buffer.isBuffer(produced) || produced instanceof Uint8Array
      ? Buffer.from(produced).toString("hex")
      : produced;
  } catch (e) {
    throw fail("CLASSICAL_SIGN_FAILED", `classical sign failed; no envelope released: ${e.message}`);
  }
  if (typeof classicalSignatureHex !== "string" || !/^[0-9a-f]{128}$/.test(classicalSignatureHex)) {
    throw fail("CLASSICAL_SIGN_FAILED", "classical issuer.sign must return 64 bytes of lowercase hex");
  }
  return {
    v: HYBRID_VERSION,
    algorithm: `Ed25519+${slhdsaParameterSet}`,
    classical: { publicKeyHex: issuer.publicKeyHex, signatureHex: classicalSignatureHex },
    slhdsa: {
      parameterSet: slhdsaParameterSet,
      publicKeyHex: publicKey.toString("hex"),
      signatureHex: pqSigned.signature.toString("hex"),
    },
    messageDigestHex: sha256(msg).toString("hex"),
  };
}

/** Verify an Ed25519+SLH-DSA hybrid envelope. Fail-closed; never throws. */
export function verifyHybridSlhDsa({ envelope, message, classicalPublicKeys, slhdsaPublicKey, classicalVerifier } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  let msg;
  try {
    msg = messageBytes(message);
  } catch {
    add("MALFORMED_INPUT", false, "message must be bytes or a string");
    return finish();
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope) || envelope.v !== HYBRID_VERSION || !envelope.classical || !envelope.slhdsa) {
    add("MALFORMED_INPUT", false, "unsupported SLH-DSA hybrid envelope shape");
    return finish();
  }
  if (typeof envelope.messageDigestHex === "string") {
    add("MESSAGE_DIGEST_MATCH", envelope.messageDigestHex === sha256(msg).toString("hex"), "message digest");
  }
  const pinnedBytes = mldsaKeyBytes(slhdsaPublicKey);
  const envelopePkHex = typeof envelope.slhdsa.publicKeyHex === "string" ? envelope.slhdsa.publicKeyHex.toLowerCase() : "";
  add("PQ_PUBLIC_KEY_PINNED", Boolean(pinnedBytes) && envelopePkHex === pinnedBytes.toString("hex"), "envelope SLH-DSA key is the pinned key");

  const pinnedClassical = (Array.isArray(classicalPublicKeys) ? classicalPublicKeys : classicalPublicKeys ? [classicalPublicKeys] : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.publicKeyHex))
    .filter((key) => typeof key === "string" && /^[0-9a-f]{64}$/.test(key.toLowerCase()))
    .map((key) => key.toLowerCase());
  const envelopeClassicalHex = typeof envelope.classical.publicKeyHex === "string" ? envelope.classical.publicKeyHex.toLowerCase() : "";
  add("CLASSICAL_KEY_PINNED", pinnedClassical.includes(envelopeClassicalHex), "envelope classical key is pinned");

  const preimage = (() => {
    try {
      if (!/^[0-9a-f]{64}$/.test(envelopeClassicalHex) || !pinnedBytes) return null;
      return slhdsaHybridPreimage(msg, envelopeClassicalHex, pinnedBytes);
    } catch {
      return null;
    }
  })();

  const verifyFn = classicalVerifier || defaultClassicalVerify;
  let classicalOk = false;
  if (preimage && typeof envelope.classical.signatureHex === "string" && /^[0-9a-f]{128}$/.test(envelope.classical.signatureHex)) {
    classicalOk = pinnedClassical.some((key) => {
      try { return Boolean(verifyFn(key, preimage, envelope.classical.signatureHex)); } catch { return false; }
    });
  }
  add("CLASSICAL_SIGNATURE_VALID", classicalOk, "Ed25519 signature over the hybrid preimage");

  let pqOk = false;
  if (preimage && pinnedBytes && typeof envelope.slhdsa.signatureHex === "string" && /^[0-9a-f]*$/.test(envelope.slhdsa.signatureHex)) {
    pqOk = slhdsaVerify({
      publicKey: pinnedBytes,
      message: preimage,
      signature: Buffer.from(envelope.slhdsa.signatureHex, "hex"),
      parameterSet: envelope.slhdsa.parameterSet,
    });
  }
  add("PQ_SIGNATURE_VALID", pqOk, "SLH-DSA signature over the hybrid preimage");
  return finish();
}

