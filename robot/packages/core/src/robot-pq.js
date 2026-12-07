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
import { signHybrid, signHybridMlDsa, verifyHybrid, verifyHybridMlDsa } from "../../../../pq/src/hybrid.js";
import { mldsaPublicKeyFromSecretKey } from "../../../../pq/src/mldsa.js";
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
