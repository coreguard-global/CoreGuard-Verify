/**
 * Robot Payment Guard — selective disclosure for authorization envelopes.
 *
 * Sharing a full authorization envelope leaks the destination wallet, the
 * sensor measurement and internal ids. A redacted copy shares only chosen
 * fields; everything else is replaced by a salted commitment.
 *
 * Honest scope (read this before relying on it):
 *   - This is NOT zero-knowledge privacy. The holder signs a manifest binding
 *     the redacted copy to the original envelope digest, so a verifier can
 *     check "this redaction derives from that envelope" without seeing the
 *     hidden fields — but it must trust the holder's signature for the
 *     undisclosed parts.
 *   - Commitments over low-entropy fields (operation names, amounts) are
 *     brute-forceable if a salt ever leaks. Salts stay with the holder (the
 *     `reveal` package) and are never put in the redacted copy or the manifest.
 *   - Full reveal is the audit path: presenting the original envelope + salts
 *     lets an auditor recompute every commitment and the envelope digest.
 *
 * Disclosed fields are committed with an empty salt so any verifier can
 * recompute them. Undisclosed fields use a per-field random salt supplied by
 * the caller's `saltFor(field)` source (required — this module never invents
 * entropy silently).
 */

import { canonicalJson, digestHex, isPlainObject } from "../../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../../piar1/packages/core/src/sha256.js";
import { verifySignatureHex } from "../../../../piar1/packages/core/src/ed25519.js";

export const DISCLOSURE_VERSION = "RPG/1";
export const DISCLOSURE_DOMAIN = "RPG/1:DISCLOSURE";

export const MANIFEST_FIELDS = Object.freeze([
  "v",
  "kind",
  "envelopeDigest",
  "disclosedFields",
  "commitments",
  "holderPublicKeyHex",
  "issuedAt",
  "digest",
  "signature",
]);

const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;

export function commitmentFor(field, value, salt = "") {
  return digestHex(DISCLOSURE_DOMAIN, { field, value, salt });
}

export function envelopeDigestOf(authorization) {
  return sha256Hex(canonicalJson(authorization));
}

function manifestCore(input) {
  return {
    v: DISCLOSURE_VERSION,
    kind: "REDACTED_AUTHORIZATION",
    envelopeDigest: input.envelopeDigest,
    disclosedFields: input.disclosedFields,
    commitments: input.commitments,
    holderPublicKeyHex: input.holderPublicKeyHex,
    issuedAt: input.issuedAt,
  };
}

/**
 * Create a redacted share copy plus the holder-signed manifest.
 *
 * @param {object} args
 * @param {object} args.authorization  guard authorization envelope
 * @param {string[]} [args.discloseFields]  top-level fields to reveal
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.holder
 * @param {number} args.issuedAt
 * @param {(field:string)=>string} [args.saltFor]  required when any field is hidden;
 *        must return a fresh high-entropy hex salt per field. Keep the salts:
 *        they are the `reveal` package an auditor needs later.
 * @param {Function} [args.signatureVerifier] optional native verifier passthrough (unused for signing)
 */
export function createRedactedAuthorization({
  authorization,
  discloseFields = ["robotId", "operation", "amount", "issuedAt"],
  holder,
  issuedAt,
  saltFor,
} = {}) {
  const fail = (code, error) => ({ ok: false, code, error, redacted: null, manifest: null, reveal: null });

  if (!isPlainObject(authorization) || authorization.v !== "RPG/1" || authorization.kind !== "AUTHORIZATION") {
    return fail("MALFORMED_INPUT", "a guard authorization envelope is required");
  }
  if (!Array.isArray(discloseFields) || discloseFields.some((field) => typeof field !== "string")) {
    return fail("MALFORMED_INPUT", "discloseFields must be an array of field names");
  }
  if (!holder || typeof holder.sign !== "function" || typeof holder.publicKeyHex !== "string" || !HEX64_RE.test(holder.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "holder must be { publicKeyHex, sign(bytes) }");
  }
  if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) {
    return fail("MALFORMED_INPUT", "issuedAt must be a non-negative safe integer");
  }

  const disclosed = [...new Set(discloseFields)].filter((field) => field in authorization).sort();
  const hidden = Object.keys(authorization).filter((field) => !disclosed.includes(field));
  if (hidden.length && typeof saltFor !== "function") {
    return fail("SALT_SOURCE_REQUIRED", "saltFor(field) is required when fields are hidden; the caller must supply entropy");
  }

  let envelopeDigest;
  try {
    envelopeDigest = envelopeDigestOf(authorization);
  } catch (e) {
    return fail("MALFORMED_INPUT", `authorization is not canonical: ${e.message}`);
  }

  const redacted = {};
  const commitments = {};
  const salts = {};
  for (const field of Object.keys(authorization)) {
    if (disclosed.includes(field)) {
      redacted[field] = authorization[field];
      commitments[field] = commitmentFor(field, authorization[field], "");
    } else {
      const salt = saltFor(field);
      if (typeof salt !== "string" || !/^[0-9a-fA-F]{16,}$/.test(salt)) {
        return fail("MALFORMED_INPUT", `saltFor("${field}") must return at least 8 bytes of hex`);
      }
      salts[field] = salt.toLowerCase();
      commitments[field] = commitmentFor(field, authorization[field], salts[field]);
      redacted[field] = { commitment: commitments[field] };
    }
  }

  const core = manifestCore({
    envelopeDigest,
    disclosedFields: disclosed,
    commitments,
    holderPublicKeyHex: holder.publicKeyHex,
    issuedAt,
  });
  const bytes = utf8Bytes(canonicalJson(core));
  const digest = sha256Hex(canonicalJson(core));
  let signature;
  try {
    signature = holder.sign(bytes);
  } catch (e) {
    return fail("MALFORMED_INPUT", `holder.sign failed: ${e.message}`);
  }
  if (typeof signature !== "string" || !HEX128_RE.test(signature) ||
      !verifySignatureHex(holder.publicKeyHex, bytes, signature)) {
    return fail("BAD_SIGNATURE", "holder.sign does not sign with holder.publicKeyHex");
  }

  return {
    ok: true,
    code: null,
    error: null,
    redacted,
    manifest: { ...core, digest, signature },
    reveal: { salts },
  };
}

function newResult() {
  const reasons = [];
  const checks = [];
  return {
    reasons,
    checks,
    add(id, ok, detail = "") {
      checks.push({ id, ok: Boolean(ok), detail });
      if (!ok) reasons.push({ code: id, message: detail || id });
    },
    finish() {
      return { decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks };
    },
  };
}

function pinnedKeys(input) {
  const list = Array.isArray(input) ? input : input === undefined || input === null ? [] : [input];
  const out = [];
  for (const entry of list) {
    const key = typeof entry === "string" ? entry : entry?.publicKeyHex;
    if (typeof key !== "string") continue;
    const lower = key.toLowerCase();
    if (HEX64_RE.test(lower) && !out.includes(lower)) out.push(lower);
  }
  return out;
}

/**
 * Verify a redacted copy against its holder-signed manifest.
 * Disclosed fields are recomputed; undisclosed fields are only checked to be
 * commitment placeholders — their values are attested by the holder signature,
 * not proven here (see the module header for the exact trust model).
 */
export function verifyRedactedAuthorization({ redacted, manifest, holderPublicKeys, signatureVerifier } = {}) {
  const { add, finish } = newResult();
  const verifyFn = signatureVerifier || verifySignatureHex;

  if (!isPlainObject(redacted)) {
    add("MALFORMED_INPUT", false, "redacted must be a plain object");
    return finish();
  }
  if (!isPlainObject(manifest)) {
    add("MALFORMED_INPUT", false, "manifest must be a plain object");
    return finish();
  }
  const keys = Object.keys(manifest).sort();
  const expected = [...MANIFEST_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((field) => !keys.includes(field))) {
    add("MALFORMED_INPUT", false, `manifest must contain exactly: ${MANIFEST_FIELDS.join(", ")}`);
    return finish();
  }
  if (manifest.v !== DISCLOSURE_VERSION || manifest.kind !== "REDACTED_AUTHORIZATION") {
    add("MALFORMED_INPUT", false, "wrong manifest version or kind");
    return finish();
  }
  if (!Array.isArray(manifest.disclosedFields) || !isPlainObject(manifest.commitments)) {
    add("MALFORMED_INPUT", false, "manifest fields are malformed");
    return finish();
  }

  const core = manifestCore(manifest);
  let bytes;
  try {
    bytes = utf8Bytes(canonicalJson(core));
  } catch {
    add("MALFORMED_INPUT", false, "manifest core is not canonical");
    return finish();
  }
  add("DIGEST_MATCH", typeof manifest.digest === "string" && sha256Hex(canonicalJson(core)) === manifest.digest, "manifest digest");

  const holderKey = manifest.holderPublicKeyHex;
  const pinned = pinnedKeys(holderPublicKeys);
  if (!pinned.length) {
    add("ISSUER_KEY_NOT_PINNED", false, "no pinned holder key was supplied");
    return finish();
  }
  add("HOLDER_PINNED", pinned.includes(holderKey), "holder is a pinned key");
  add("SIGNATURE_VALID",
    typeof manifest.signature === "string" && HEX128_RE.test(manifest.signature) &&
      verifyFn(holderKey, bytes, manifest.signature),
    "manifest signed by its holder");

  for (const field of Object.keys(manifest.commitments)) {
    const commitment = manifest.commitments[field];
    if (typeof commitment !== "string" || !HEX64_RE.test(commitment)) {
      add("COMMITMENT_FORMAT", false, `${field}: commitment must be lowercase hex`);
      continue;
    }
    if (manifest.disclosedFields.includes(field)) {
      let recomputed = null;
      try {
        recomputed = commitmentFor(field, redacted[field], "");
      } catch {
        recomputed = null;
      }
      add("DISCLOSED_MATCHES_COMMITMENT", recomputed === commitment, `${field} disclosed value matches its commitment`);
    } else {
      const cell = redacted[field];
      const isPlaceholder =
        isPlainObject(cell) && Object.keys(cell).length === 1 && cell.commitment === commitment;
      add("UNDISCLOSED_IS_COMMITMENT", isPlaceholder, `${field} is a commitment placeholder`);
    }
  }
  return finish();
}

/**
 * Audit path: reveal the full authorization + salts and check every
 * commitment and the envelope digest. This is where undisclosed fields stop
 * being attested and start being proven.
 */
export function verifyFullReveal({ authorization, redacted, manifest, salts = {} } = {}) {
  const { add, finish } = newResult();

  if (!isPlainObject(authorization) || !isPlainObject(manifest)) {
    add("MALFORMED_INPUT", false, "authorization and manifest are required");
    return finish();
  }
  let digest;
  try {
    digest = envelopeDigestOf(authorization);
  } catch {
    add("MALFORMED_INPUT", false, "authorization is not canonical");
    return finish();
  }
  add("ENVELOPE_DIGEST_MATCH", digest === manifest.envelopeDigest, "full envelope hashes to the manifest digest");

  const commitments = isPlainObject(manifest.commitments) ? manifest.commitments : {};
  const disclosed = new Set(Array.isArray(manifest.disclosedFields) ? manifest.disclosedFields : []);
  for (const field of Object.keys(authorization)) {
    const salt = disclosed.has(field) ? "" : salts?.[field];
    if (!disclosed.has(field) && (typeof salt !== "string" || !salt)) {
      add("SALT_MISSING", false, `${field}: reveal salt is missing`);
      continue;
    }
    let recomputed;
    try {
      recomputed = commitmentFor(field, authorization[field], salt || "");
    } catch {
      add("COMMITMENT_MATCH", false, `${field}: value is not canonical`);
      continue;
    }
    add("COMMITMENT_MATCH", recomputed === commitments[field], `${field} commitment`);
    if (!disclosed.has(field) && isPlainObject(redacted)) {
      add("REDACTED_CONSISTENT", redacted[field]?.commitment === commitments[field], `${field} redacted cell`);
    }
  }
  return finish();
}

/* ------------------------------------------------- Merkle selective disclosure
 *
 * Stronger than the attested redaction above: every top-level field is a
 * Merkle leaf (salted for hidden fields), and the holder signs the root.
 * A verifier checks disclosed leaves against inclusion proofs to that root —
 * a tampered disclosed value cannot fit. Undisclosed leaves stay hidden
 * behind their salts (kept by the holder), so dictionary attacks need the
 * salt. This is still not zero-knowledge: the holder attests the root, and
 * full reveal is what proves the hidden leaves. It is tamper-evident
 * selective disclosure with cryptographic binding, which is the honest claim.
 */

export const MERKLE_DISCLOSURE_VERSION = "RPG/1";
export const MERKLE_DISCLOSURE_FIELDS = Object.freeze([
  "v",
  "kind",
  "envelopeDigest",
  "root",
  "disclosedFields",
  "disclosed",
  "holderPublicKeyHex",
  "issuedAt",
  "digest",
  "signature",
]);

export function disclosureLeafHash(field, value, salt = "") {
  return digestHex("RPG/1:DISCLOSURE:LEAF", { field, value, salt });
}

function disclosureNodeHash(left, right) {
  return digestHex("RPG/1:DISCLOSURE:NODE", { left, right });
}

function disclosureLevels(leaves) {
  const levels = [leaves];
  while (levels[levels.length - 1].length > 1) {
    const level = levels[levels.length - 1];
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left;
      next.push(disclosureNodeHash(left, right));
    }
    levels.push(next);
  }
  return levels;
}

function proofForIndex(levels, index) {
  const proof = [];
  let position = index;
  for (let depth = 0; depth < levels.length - 1; depth += 1) {
    const level = levels[depth];
    if (position % 2 === 1) proof.push({ side: "left", hash: level[position - 1] });
    else {
      const sibling = position + 1 < level.length ? level[position + 1] : level[position];
      proof.push({ side: "right", hash: sibling });
    }
    position = Math.floor(position / 2);
  }
  return proof;
}

function foldProof(leaf, proof) {
  let current = leaf;
  for (const step of proof) {
    current = step.side === "right" ? disclosureNodeHash(current, step.hash) : disclosureNodeHash(step.hash, current);
  }
  return current;
}

function merkleCore(input) {
  return {
    v: MERKLE_DISCLOSURE_VERSION,
    kind: "MERKLE_DISCLOSURE",
    envelopeDigest: input.envelopeDigest,
    root: input.root,
    disclosedFields: input.disclosedFields,
    disclosed: input.disclosed,
    holderPublicKeyHex: input.holderPublicKeyHex,
    issuedAt: input.issuedAt,
  };
}

/**
 * Create a Merkle selective disclosure.
 *
 * @param {object} args
 * @param {object} args.authorization  guard authorization envelope
 * @param {string[]} [args.discloseFields]
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.holder
 * @param {number} args.issuedAt
 * @param {(field:string)=>string} [args.saltFor]  required when any field is hidden
 * @param {Function} [args.signatureVerifier] optional native verifier for the self-check
 */
export function createMerkleDisclosure({ authorization, discloseFields = ["robotId", "operation", "amount", "issuedAt"], holder, issuedAt, saltFor, signatureVerifier } = {}) {
  const fail = (code, error) => ({ ok: false, code, error, disclosure: null, reveal: null });

  if (!isPlainObject(authorization) || authorization.v !== "RPG/1" || authorization.kind !== "AUTHORIZATION") {
    return fail("MALFORMED_INPUT", "a guard authorization envelope is required");
  }
  if (!Array.isArray(discloseFields)) return fail("MALFORMED_INPUT", "discloseFields must be an array");
  if (!holder || typeof holder.sign !== "function" || typeof holder.publicKeyHex !== "string" || !HEX64_RE.test(holder.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "holder must be { publicKeyHex, sign(bytes) }");
  }
  if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) return fail("MALFORMED_INPUT", "issuedAt must be a non-negative safe integer");

  const fields = Object.keys(authorization).sort();
  const disclosedFields = [...new Set(discloseFields)].filter((field) => fields.includes(field)).sort();
  const hidden = fields.filter((field) => !disclosedFields.includes(field));
  if (hidden.length && typeof saltFor !== "function") {
    return fail("SALT_SOURCE_REQUIRED", "saltFor(field) is required when fields are hidden");
  }

  let envelopeDigest;
  const salts = {};
  const leaves = [];
  try {
    envelopeDigest = envelopeDigestOf(authorization);
    for (const field of fields) {
      const disclosed = disclosedFields.includes(field);
      let salt = "";
      if (!disclosed) {
        salt = String(saltFor(field) || "").toLowerCase();
        if (!/^[0-9a-f]{16,}$/.test(salt)) return fail("MALFORMED_INPUT", `saltFor("${field}") must return at least 8 bytes of hex`);
        salts[field] = salt;
      }
      leaves.push(disclosureLeafHash(field, authorization[field], salt));
    }
  } catch (e) {
    return fail("MALFORMED_INPUT", `authorization is not canonical: ${e.message}`);
  }

  const levels = disclosureLevels(leaves);
  const root = levels[levels.length - 1][0];
  const disclosed = {};
  for (const field of disclosedFields) {
    const index = fields.indexOf(field);
    disclosed[field] = { value: authorization[field], salt: "", proof: proofForIndex(levels, index) };
  }

  const core = merkleCore({
    envelopeDigest,
    root,
    disclosedFields,
    disclosed,
    holderPublicKeyHex: holder.publicKeyHex,
    issuedAt,
  });
  const bytes = utf8Bytes(canonicalJson(core));
  const digest = sha256Hex(canonicalJson(core));
  let signature;
  try {
    signature = holder.sign(bytes);
  } catch (e) {
    return fail("MALFORMED_INPUT", `holder.sign failed: ${e.message}`);
  }
  const verifyFn = signatureVerifier || verifySignatureHex;
  if (typeof signature !== "string" || !HEX128_RE.test(signature) || !verifyFn(holder.publicKeyHex, bytes, signature)) {
    return fail("BAD_SIGNATURE", "holder.sign does not sign with holder.publicKeyHex");
  }

  return {
    ok: true,
    code: null,
    error: null,
    disclosure: { ...core, digest, signature },
    reveal: { salts },
  };
}

/**
 * Verify a Merkle disclosure: manifest signature, then every disclosed leaf
 * folded through its proof to the signed root.
 */
export function verifyMerkleDisclosure({ disclosure, holderPublicKeys, signatureVerifier } = {}) {
  const { add, finish } = newResult();
  const verifyFn = signatureVerifier || verifySignatureHex;

  if (!isPlainObject(disclosure)) {
    add("MALFORMED_INPUT", false, "disclosure must be a plain object");
    return finish();
  }
  const keys = Object.keys(disclosure).sort();
  const expected = [...MERKLE_DISCLOSURE_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((field) => !keys.includes(field))) {
    add("MALFORMED_INPUT", false, `disclosure must contain exactly: ${MERKLE_DISCLOSURE_FIELDS.join(", ")}`);
    return finish();
  }
  if (disclosure.v !== MERKLE_DISCLOSURE_VERSION || disclosure.kind !== "MERKLE_DISCLOSURE") {
    add("MALFORMED_INPUT", false, "wrong disclosure version or kind");
    return finish();
  }
  if (!Array.isArray(disclosure.disclosedFields) || !isPlainObject(disclosure.disclosed)) {
    add("MALFORMED_INPUT", false, "disclosure fields are malformed");
    return finish();
  }

  const core = merkleCore(disclosure);
  let bytes;
  try {
    bytes = utf8Bytes(canonicalJson(core));
  } catch {
    add("MALFORMED_INPUT", false, "disclosure core is not canonical");
    return finish();
  }
  add("DIGEST_MATCH", typeof disclosure.digest === "string" && sha256Hex(canonicalJson(core)) === disclosure.digest, "disclosure digest");

  const pinned = pinnedKeys(holderPublicKeys);
  if (!pinned.length) {
    add("ISSUER_KEY_NOT_PINNED", false, "no pinned holder key was supplied");
    return finish();
  }
  add("HOLDER_PINNED", pinned.includes(disclosure.holderPublicKeyHex), "holder is a pinned key");
  add("SIGNATURE_VALID",
    typeof disclosure.signature === "string" && HEX128_RE.test(disclosure.signature) &&
      verifyFn(disclosure.holderPublicKeyHex, bytes, disclosure.signature),
    "disclosure signed by its holder");

  const listed = [...disclosure.disclosedFields].sort();
  const present = Object.keys(disclosure.disclosed).sort();
  add("DISCLOSED_FIELDS_MATCH", JSON.stringify(listed) === JSON.stringify(present), "listed fields match disclosed entries");

  for (const [field, entry] of Object.entries(disclosure.disclosed)) {
    if (!isPlainObject(entry) || !Array.isArray(entry.proof)) {
      add("PROOF_MATCH", false, `${field}: malformed disclosed entry`);
      continue;
    }
    let leaf;
    let folded;
    try {
      leaf = disclosureLeafHash(field, entry.value, entry.salt || "");
      folded = foldProof(leaf, entry.proof);
    } catch {
      add("PROOF_MATCH", false, `${field}: leaf is not canonical`);
      continue;
    }
    add("PROOF_MATCH", folded === disclosure.root, `${field} folds to the signed root`);
  }
  return finish();
}

/**
 * Audit path for Merkle disclosures: reveal the full envelope + salts and
 * prove every leaf, disclosed or not, lands on the signed root.
 */
export function verifyMerkleReveal({ authorization, disclosure, salts = {} } = {}) {
  const { add, finish } = newResult();

  if (!isPlainObject(authorization) || !isPlainObject(disclosure)) {
    add("MALFORMED_INPUT", false, "authorization and disclosure are required");
    return finish();
  }
  let envelopeDigest;
  try {
    envelopeDigest = envelopeDigestOf(authorization);
  } catch {
    add("MALFORMED_INPUT", false, "authorization is not canonical");
    return finish();
  }
  add("ENVELOPE_DIGEST_MATCH", envelopeDigest === disclosure.envelopeDigest, "full envelope hashes to the disclosed digest");

  const disclosed = new Set(Array.isArray(disclosure.disclosedFields) ? disclosure.disclosedFields : []);
  const leaves = [];
  for (const field of Object.keys(authorization).sort()) {
    if (disclosed.has(field)) {
      const entry = disclosure.disclosed?.[field];
      const matches = isPlainObject(entry) && canonicalJson(entry.value) === canonicalJson(authorization[field]);
      add("DISCLOSED_VALUE_MATCH", matches, `${field} disclosed value matches the envelope`);
      leaves.push(disclosureLeafHash(field, authorization[field], entry?.salt || ""));
    } else {
      const salt = salts?.[field];
      if (typeof salt !== "string" || !salt) {
        add("SALT_MISSING", false, `${field}: reveal salt is missing`);
        leaves.push("0".repeat(64));
        continue;
      }
      leaves.push(disclosureLeafHash(field, authorization[field], salt.toLowerCase()));
    }
  }
  const levels = disclosureLevels(leaves);
  add("ROOT_MATCH", levels[levels.length - 1][0] === disclosure.root, "revealed leaves fold to the signed root");
  return finish();
}
