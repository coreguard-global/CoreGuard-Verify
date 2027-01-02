/**
 * Post-quantum attestation for BNPL plans.
 *
 * Every quote the server issues can carry a hybrid Ed25519 + ML-DSA-65
 * signature over the canonical plan JSON. Both signatures must verify
 * (AND combiner): a future quantum computer that breaks Ed25519 still
 * cannot forge the ML-DSA half, and a lattice-library bug still leaves
 * the Ed25519 half bound to the same preimage.
 *
 * Why ML-DSA and not XMSS here: a quote endpoint signs many plans and
 * cannot afford a stateful one-time key per request, or exhaustion. The
 * stateful XMSS / XMSS^MT families stay where they fit: long-lived
 * evidence and robot authorizations.
 *
 * Honest bounds: the ML-DSA implementation is pure JS validated against
 * NIST ACVP vectors, not a FIPS-validated module and not side-channel
 * hardened. The attestation proves integrity and signer identity; it does
 * not encrypt the plan, because a plan is not secret.
 */

import { createHash, createHmac, randomBytes } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { DATA_DIR } from "./paths.mjs";
import { ed25519IssuerFromSeedHex, signHybridMlDsa, verifyHybridMlDsa } from "../pq/src/hybrid.js";
import { mldsaKeyGen } from "../pq/src/mldsa.js";

const KEYS_FILE = join(DATA_DIR, "pq-bnpl-keys.json");
const KIND = "CG_BNPL_PQ_ATTESTATION";
const ALGORITHM = "Ed25519+ML-DSA-65";
const NOTE =
  "Pure-JS ML-DSA-65 (FIPS 204, ACVP-validated) AND Ed25519 over the canonical plan JSON. Not a FIPS-validated module, not side-channel hardened, not audited. Integrity only: the plan is not encrypted.";

let cachedKeys = null;

/** Deterministic JSON: sorted object keys, no whitespace. */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

function readKeys() {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(KEYS_FILE, "utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const { ed25519SeedHex, mldsaSeedHex } = parsed;
  const isSeed = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
  if (!isSeed(ed25519SeedHex) || !isSeed(mldsaSeedHex)) return null;
  return parsed;
}

function writeKeysAtomically(keys) {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${KEYS_FILE}.tmp-${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(keys)}\n`, { flag: "w", mode: 0o600 });
  const fd = openSync(tmpPath, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmpPath, KEYS_FILE);
}

function createKeys() {
  const keys = { v: 1, ed25519SeedHex: randomBytes(32).toString("hex"), mldsaSeedHex: randomBytes(32).toString("hex") };
  writeKeysAtomically(keys);
  return keys;
}

function keys() {
  if (cachedKeys) return cachedKeys;
  // Serverless filesystems are read-only and local key files do not
  // coordinate instances. Derive purpose- and network-separated plan keys.
  const seed = String(process.env.PI_BNPL_PLAN_SEED_HEX || process.env.PI_PQ_RECEIPT_SEED_HEX || '').trim().toLowerCase();
  let stored;
  if (seed) {
    if (!/^[0-9a-f]{64}$/.test(seed)) throw new Error('BNPL plan signing seed must be 32 bytes of hex');
    const network = String(process.env.PI_NETWORK || 'testnet').toLowerCase();
    const derive = role => createHmac('sha256', Buffer.from(seed, 'hex'))
      .update(`coreguard/bnpl-plan/v1/${network}/${role}`).digest('hex');
    stored = { v: 1, ed25519SeedHex: derive('ed25519'), mldsaSeedHex: derive('mldsa65') };
  } else {
    if (process.env.VERCEL) throw new Error('A stable BNPL signing seed must be configured for this deployment');
    stored = readKeys() || createKeys();
  }
  const issuer = ed25519IssuerFromSeedHex(stored.ed25519SeedHex);
  const mldsa = mldsaKeyGen({ parameterSet: "ML-DSA-65", seedHex: stored.mldsaSeedHex });
  cachedKeys = {
    issuer,
    mldsaSecretKey: mldsa.secretKey,
    publicKeys: {
      algorithm: ALGORITHM,
      ed25519PublicKeyHex: issuer.publicKeyHex,
      mldsaPublicKeyHex: mldsa.publicKey.toString("hex"),
      mldsaParameterSet: mldsa.parameterSet,
    },
  };
  return cachedKeys;
}

/** Public keys, so a verifier can pin them out of band. */
export function pqPlanPublicKeys() {
  return { ...keys().publicKeys, note: NOTE };
}

function planMessage(plan, subject = null) {
  const payload = { v: 1, kind: "CG_BNPL_PLAN", currency: "PI", plan };
  // The subject is inside the signed payload when present. A quote that
  // names the Pioneer it was issued to cannot be re-labelled for another.
  if (subject) {
    payload.subject = { uid: String(subject.uid || ""), username: String(subject.username || "") };
  }
  return Buffer.from(canonicalJson(payload), "utf8");
}

/**
 * Sign the canonical plan JSON. Returns the attestation, or throws.
 * Callers decide whether a plan without an attestation may proceed; the
 * server never invents a signature.
 */
export function attestBnplPlan({ plan, subject = null } = {}) {
  if (!plan || typeof plan !== "object") throw new TypeError("plan is required");
  const state = keys();
  const message = planMessage(plan, subject);
  const envelope = signHybridMlDsa({
    classicalIssuer: state.issuer,
    mldsaSecretKey: state.mldsaSecretKey,
    message,
  });
  return {
    v: 1,
    kind: KIND,
    algorithm: ALGORITHM,
    planDigestSha256: createHash("sha256").update(message).digest("hex"),
    subject: subject ? { uid: String(subject.uid || ""), username: String(subject.username || "") } : null,
    signer: state.publicKeys,
    envelope,
    note: NOTE,
  };
}

/**
 * Verify an attestation against a plan and pinned public keys.
 * Fail-closed: malformed input returns BLOCK, never throws.
 */
export function verifyBnplPlanAttestation({ attestation, plan, classicalPublicKeys, mldsaPublicKey } = {}) {
  try {
    if (!attestation || typeof attestation !== "object" || attestation.kind !== KIND) {
      return { decision: "BLOCK", code: "MALFORMED_ATTESTATION", checks: [] };
    }
    if (!plan || typeof plan !== "object") {
      return { decision: "BLOCK", code: "MALFORMED_PLAN", checks: [] };
    }
    const message = planMessage(plan, attestation.subject || null);
    const digest = createHash("sha256").update(message).digest("hex");
    const pinned = classicalPublicKeys || [keys().publicKeys.ed25519PublicKeyHex];
    const pqKey = mldsaPublicKey || keys().publicKeys.mldsaPublicKeyHex;
    const result = verifyHybridMlDsa({
      envelope: attestation.envelope,
      message,
      classicalPublicKeys: pinned,
      mldsaPublicKey: pqKey,
    });
    const digestOk = attestation.planDigestSha256 === digest;
    const checks = [{ id: "PLAN_DIGEST", ok: digestOk, detail: "attestation digest matches the plan" }, ...(result.checks || [])];
    const ok = digestOk && result.decision === "PASS";
    return {
      decision: ok ? "PASS" : "BLOCK",
      code: ok ? null : digestOk ? result.code : "PLAN_DIGEST_MISMATCH",
      algorithm: attestation.algorithm,
      planDigestSha256: digest,
      checks,
    };
  } catch (err) {
    return { decision: "BLOCK", code: "MALFORMED_INPUT", detail: String(err?.message || err), checks: [] };
  }
}
