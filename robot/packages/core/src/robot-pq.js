/**
 * Robot Payment Guard — post-quantum hybrid attestation over an authorization.
 *
 * The guard already signs authorizations with Ed25519. Ed25519 is secure
 * today and forgeable by a cryptographically relevant quantum computer
 * later (Shor). This sidecar adds an XMSS-SHA2 signature (RFC 8391,
 * hash-based, pq/src/xmss.js) over the same attestation core, AND-combined
 * with the classical signature: a verifier requires BOTH.
 *
 * The attestation is a sidecar envelope; the frozen authorization shape and
 * digest are untouched. A verifier checks: the core digest, that the core
 * names this authorization's receipt digest, the validity window, and the
 * hybrid proof (pinned classical key + pinned XMSS key, both signatures
 * over the canonical core).
 *
 * Honest limits: this protects signature authenticity against quantum
 * forgery. It is not QKD, not ML-KEM key establishment, and the XMSS key
 * is stateful — each attestation burns exactly one one-time key, and the
 * state must be persisted (see signWithXmssStateFile) before the
 * attestation is released. See docs/POST-QUANTUM.md.
 */

import { createHash } from "node:crypto";

import { canonicalJson } from "../../../../piar1/packages/core/src/canonical.js";
import { signHybrid, signHybridMlDsa, signHybridSlhDsa, verifyHybrid, verifyHybridMlDsa, verifyHybridSlhDsa } from "../../../../pq/src/hybrid.js";
import { mldsaPublicKeyFromSecretKey } from "../../../../pq/src/mldsa.js";
import { slhdsaSizes } from "../../../../pq/src/slhdsa.js";
import { xmssPublicKeyFromState } from "../../../../pq/src/xmss.js";

export const PQ_HYBRID_VERSION = "RPG/1";
export const PQ_HYBRID_KIND = "PQ_HYBRID_ATTESTATION";
export const PQ_HYBRID_FIELDS = Object.freeze([
  "v",
  "kind",
  "receiptDigest",
  "classicalPublicKeyHex",
  "pqPublicKey",
  "issuedAt",
  "expiresAt",
  "digest",
  "hybrid",
]);

const sha256HexOf = (value) => createHash("sha256").update(canonicalJson(value)).digest("hex");

function attestationCore(input) {
  return {
    v: PQ_HYBRID_VERSION,
    kind: PQ_HYBRID_KIND,
    receiptDigest: input.receiptDigest,
    classicalPublicKeyHex: input.classicalPublicKeyHex,
    pqPublicKey: input.pqPublicKey,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
}

/**
 * Issuer side: hybrid-sign { receiptDigest, classicalPk, pqPk, window }.
 * The XMSS one-time key is burned inside signHybrid before the classical
 * signature is requested; persist the PQ state before releasing the
 * attestation (or sign through signHybridWithStateFile in pq/).
 */
export function attestAuthorizationPqHybrid({ authorization, classicalIssuer, pqState, nowSeconds, ttlSeconds = 600 } = {}) {
  const failResult = (code, error) => ({ ok: false, code, error, attestation: null });

  if (!authorization || authorization.kind !== "AUTHORIZATION") {
    return failResult("MALFORMED_INPUT", "a guard authorization envelope is required");
  }
  const receiptDigest = authorization.receipt?.digest;
  if (typeof receiptDigest !== "string" || !/^[0-9a-f]{64}$/.test(receiptDigest)) {
    return failResult("MALFORMED_INPUT", "authorization has no receipt digest");
  }
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0 || !Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
    return failResult("MALFORMED_INPUT", "nowSeconds/ttlSeconds are invalid");
  }

  try {
    // The PQ public key is bound into the hybrid preimage by signHybrid;
    // derive the core from the same state here so both agree.
    const pqPublicKey = xmssPublicKeyFromState(pqState);
    const core = attestationCore({
      receiptDigest,
      classicalPublicKeyHex: classicalIssuer?.publicKeyHex,
      pqPublicKey,
      issuedAt: nowSeconds,
      expiresAt: nowSeconds + ttlSeconds,
    });
    const hybrid = signHybrid({ classicalIssuer, pqState, message: canonicalJson(core) });
    return { ok: true, code: null, error: null, attestation: { ...core, digest: sha256HexOf(core), hybrid } };
  } catch (e) {
    return failResult(e.code || "MALFORMED_INPUT", e.message);
  }
}

/**
 * Verifier side. Fail-closed structured result; never throws on malformed
 * input.
 */
export function verifyAuthorizationPqHybrid({ attestation, authorization, classicalPublicKeys, pqPublicKey, nowSeconds } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  if (!attestation || typeof attestation !== "object" || Array.isArray(attestation)) {
    add("MALFORMED_INPUT", false, "PQ hybrid attestation is required");
    return finish();
  }
  const keys = Object.keys(attestation).sort();
  const expected = [...PQ_HYBRID_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((field) => !keys.includes(field))) {
    add("MALFORMED_INPUT", false, `attestation must contain exactly: ${PQ_HYBRID_FIELDS.join(", ")}`);
    return finish();
  }
  if (attestation.v !== PQ_HYBRID_VERSION || attestation.kind !== PQ_HYBRID_KIND) {
    add("MALFORMED_INPUT", false, "wrong PQ hybrid attestation version or kind");
    return finish();
  }

  const core = attestationCore(attestation);
  add("DIGEST_MATCH", sha256HexOf(core) === attestation.digest, "attestation core digest");
  add(
    "RECEIPT_MATCH",
    authorization?.receipt?.digest === attestation.receiptDigest,
    "attestation names this authorization's receipt",
  );
  add(
    "NOT_EXPIRED",
    Number.isSafeInteger(nowSeconds) && nowSeconds >= attestation.issuedAt && nowSeconds <= attestation.expiresAt,
    "attestation window",
  );

  const hybridResult = verifyHybrid({
    envelope: attestation.hybrid,
    message: canonicalJson(core),
    classicalPublicKeys,
    pqPublicKey,
  });
  for (const check of hybridResult.checks) add(`HYBRID_${check.id}`, check.ok, check.detail);

  return finish();
}

/* ------------------------------------------- ML-DSA hybrid attestation */

export const PQ_MLDSA_KIND = "PQ_HYBRID_MLDSA_ATTESTATION";
export const PQ_MLDSA_FIELDS = Object.freeze([
  "v",
  "kind",
  "receiptDigest",
  "classicalPublicKeyHex",
  "mldsaPublicKeyHex",
  "issuedAt",
  "expiresAt",
  "digest",
  "hybrid",
]);

function mldsaCore(input) {
  return {
    v: PQ_HYBRID_VERSION,
    kind: PQ_MLDSA_KIND,
    receiptDigest: input.receiptDigest,
    classicalPublicKeyHex: input.classicalPublicKeyHex,
    mldsaPublicKeyHex: input.mldsaPublicKeyHex,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
}

/**
 * Issuer side (ML-DSA variant): Ed25519 AND ML-DSA (FIPS 204, stateless)
 * over the attestation core. Prefer this when state management for XMSS
 * is operationally awkward; the trust condition is the same (both halves
 * must validate) over a different assumption family.
 */
export function attestAuthorizationPqHybridMlDsa({ authorization, classicalIssuer, mldsaSecretKey, nowSeconds, ttlSeconds = 600 } = {}) {
  const failResult = (code, error) => ({ ok: false, code, error, attestation: null });
  if (!authorization || authorization.kind !== "AUTHORIZATION") {
    return failResult("MALFORMED_INPUT", "a guard authorization envelope is required");
  }
  const receiptDigest = authorization.receipt?.digest;
  if (typeof receiptDigest !== "string" || !/^[0-9a-f]{64}$/.test(receiptDigest)) {
    return failResult("MALFORMED_INPUT", "authorization has no receipt digest");
  }
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0 || !Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
    return failResult("MALFORMED_INPUT", "nowSeconds/ttlSeconds are invalid");
  }
  try {
    const { publicKey } = mldsaPublicKeyFromSecretKey(mldsaSecretKey);
    const core = mldsaCore({
      receiptDigest,
      classicalPublicKeyHex: classicalIssuer?.publicKeyHex,
      mldsaPublicKeyHex: publicKey.toString("hex"),
      issuedAt: nowSeconds,
      expiresAt: nowSeconds + ttlSeconds,
    });
    const hybrid = signHybridMlDsa({ classicalIssuer, mldsaSecretKey, message: canonicalJson(core) });
    return { ok: true, code: null, error: null, attestation: { ...core, digest: sha256HexOf(core), hybrid } };
  } catch (e) {
    return failResult(e.code || "MALFORMED_INPUT", e.message);
  }
}

/** Verifier side (ML-DSA variant). Fail-closed; never throws. */
export function verifyAuthorizationPqHybridMlDsa({ attestation, authorization, classicalPublicKeys, mldsaPublicKey, nowSeconds } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  if (!attestation || typeof attestation !== "object" || Array.isArray(attestation)) {
    add("MALFORMED_INPUT", false, "ML-DSA hybrid attestation is required");
    return finish();
  }
  const keys = Object.keys(attestation).sort();
  const expected = [...PQ_MLDSA_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((field) => !keys.includes(field))) {
    add("MALFORMED_INPUT", false, `attestation must contain exactly: ${PQ_MLDSA_FIELDS.join(", ")}`);
    return finish();
  }
  if (attestation.v !== PQ_HYBRID_VERSION || attestation.kind !== PQ_MLDSA_KIND) {
    add("MALFORMED_INPUT", false, "wrong ML-DSA hybrid attestation version or kind");
    return finish();
  }
  const core = mldsaCore(attestation);
  add("DIGEST_MATCH", sha256HexOf(core) === attestation.digest, "attestation core digest");
  add("RECEIPT_MATCH", authorization?.receipt?.digest === attestation.receiptDigest, "attestation names this authorization's receipt");
  add(
    "NOT_EXPIRED",
    Number.isSafeInteger(nowSeconds) && nowSeconds >= attestation.issuedAt && nowSeconds <= attestation.expiresAt,
    "attestation window",
  );
  const hybridResult = verifyHybridMlDsa({
    envelope: attestation.hybrid,
    message: canonicalJson(core),
    classicalPublicKeys,
    mldsaPublicKey,
  });
  for (const check of hybridResult.checks) add(`HYBRID_${check.id}`, check.ok, check.detail);
  return finish();
}

/* ------------------------------------------- SLH-DSA hybrid attestation */

export const PQ_SLHDSA_KIND = "PQ_HYBRID_SLHDSA_ATTESTATION";
export const PQ_SLHDSA_FIELDS = Object.freeze([
  "v",
  "kind",
  "receiptDigest",
  "classicalPublicKeyHex",
  "slhdsaPublicKeyHex",
  "slhdsaParameterSet",
  "issuedAt",
  "expiresAt",
  "digest",
  "hybrid",
]);

function slhdsaCore(input) {
  return {
    v: PQ_HYBRID_VERSION,
    kind: PQ_SLHDSA_KIND,
    receiptDigest: input.receiptDigest,
    classicalPublicKeyHex: input.classicalPublicKeyHex,
    slhdsaPublicKeyHex: input.slhdsaPublicKeyHex,
    slhdsaParameterSet: input.slhdsaParameterSet,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
}

/**
 * Issuer side (SLH-DSA variant): Ed25519 AND SLH-DSA (FIPS 205,
 * hash-based, stateless) over the attestation core. The public key is
 * read from the secret key's embedded pk part (pk.seed || pk.root).
 */
export function attestAuthorizationPqHybridSlhDsa({ authorization, classicalIssuer, slhdsaSecretKey, slhdsaParameterSet, nowSeconds, ttlSeconds = 600 } = {}) {
  const failResult = (code, error) => ({ ok: false, code, error, attestation: null });
  if (!authorization || authorization.kind !== "AUTHORIZATION") {
    return failResult("MALFORMED_INPUT", "a guard authorization envelope is required");
  }
  const receiptDigest = authorization.receipt?.digest;
  if (typeof receiptDigest !== "string" || !/^[0-9a-f]{64}$/.test(receiptDigest)) {
    return failResult("MALFORMED_INPUT", "authorization has no receipt digest");
  }
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0 || !Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
    return failResult("MALFORMED_INPUT", "nowSeconds/ttlSeconds are invalid");
  }
  try {
    const sizes = slhdsaSizes(slhdsaParameterSet);
    const n = sizes.publicKeyLength / 2;
    const skBytes = slhdsaSecretKey instanceof Uint8Array ? Buffer.from(slhdsaSecretKey) : Buffer.from(String(slhdsaSecretKey), "hex");
    if (skBytes.length !== sizes.secretKeyLength) {
      return failResult("MALFORMED_INPUT", `secret key must be ${sizes.secretKeyLength} bytes for ${slhdsaParameterSet}`);
    }
    const core = slhdsaCore({
      receiptDigest,
      classicalPublicKeyHex: classicalIssuer?.publicKeyHex,
      slhdsaPublicKeyHex: skBytes.subarray(2 * n, 4 * n).toString("hex"),
      slhdsaParameterSet,
      issuedAt: nowSeconds,
      expiresAt: nowSeconds + ttlSeconds,
    });
    const hybrid = signHybridSlhDsa({ classicalIssuer, slhdsaSecretKey, slhdsaParameterSet, message: canonicalJson(core) });
    return { ok: true, code: null, error: null, attestation: { ...core, digest: sha256HexOf(core), hybrid } };
  } catch (e) {
    return failResult(e.code || "MALFORMED_INPUT", e.message);
  }
}

/** Verifier side (SLH-DSA variant). Fail-closed; never throws. */
export function verifyAuthorizationPqHybridSlhDsa({ attestation, authorization, classicalPublicKeys, slhdsaPublicKey, nowSeconds } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  if (!attestation || typeof attestation !== "object" || Array.isArray(attestation)) {
    add("MALFORMED_INPUT", false, "SLH-DSA hybrid attestation is required");
    return finish();
  }
  const keys = Object.keys(attestation).sort();
  const expected = [...PQ_SLHDSA_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((field) => !keys.includes(field))) {
    add("MALFORMED_INPUT", false, `attestation must contain exactly: ${PQ_SLHDSA_FIELDS.join(", ")}`);
    return finish();
  }
  if (attestation.v !== PQ_HYBRID_VERSION || attestation.kind !== PQ_SLHDSA_KIND) {
    add("MALFORMED_INPUT", false, "wrong SLH-DSA hybrid attestation version or kind");
    return finish();
  }
  const core = slhdsaCore(attestation);
  add("DIGEST_MATCH", sha256HexOf(core) === attestation.digest, "attestation core digest");
  add("RECEIPT_MATCH", authorization?.receipt?.digest === attestation.receiptDigest, "attestation names this authorization's receipt");
  add(
    "NOT_EXPIRED",
    Number.isSafeInteger(nowSeconds) && nowSeconds >= attestation.issuedAt && nowSeconds <= attestation.expiresAt,
    "attestation window",
  );
  const hybridResult = verifyHybridSlhDsa({
    envelope: attestation.hybrid,
    message: canonicalJson(core),
    classicalPublicKeys,
    slhdsaPublicKey,
  });
  for (const check of hybridResult.checks) add(`HYBRID_${check.id}`, check.ok, check.detail);
  return finish();
}
