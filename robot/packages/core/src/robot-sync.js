/**
 * Robot Payment Guard — offline bundles and idempotent sync.
 *
 * Robots lose connectivity. An offline bundle lets a robot carry a batch of
 * authorizations and completions it produced while disconnected, sign the
 * whole batch with its device key, and hand it over later. Verification is
 * strict: the bundle signature must hold, every authorization must verify
 * against the pinned guard keys, every completion must verify against an
 * authorization inside the same bundle, and duplicates inside the bundle are
 * refused.
 *
 * syncInto() is the merge rule and it is idempotent by construction: records
 * are keyed by receipt id (authorizations) and completion digest
 * (completions), so applying the same bundle twice adds nothing the second
 * time. A replayed bundle can never become a second payment.
 */

import { canonicalJson, isPlainObject } from "../../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../../piar1/packages/core/src/sha256.js";
import { verifySignatureHex } from "../../../../piar1/packages/core/src/ed25519.js";
import { normalizePiAmount } from "../../../../piar1/packages/core/src/intent.js";
import { verifyAuthorization } from "./robot-guard.js";
import { verifyCompletion } from "./robot-completion.js";
import { sumAmounts } from "./robot-task.js";

export const BUNDLE_VERSION = "RPG/1";
export const BUNDLE_KIND = "OFFLINE_BUNDLE";

export const BUNDLE_CORE_FIELDS = Object.freeze([
  "v",
  "kind",
  "robotId",
  "createdAt",
  "authorizations",
  "completions",
  "signerPublicKeyHex",
]);
export const BUNDLE_FIELDS = Object.freeze([...BUNDLE_CORE_FIELDS, "digest", "signature"]);

const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;
const ROBOT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

function fail(code, error) {
  return { ok: false, code, error, bundle: null };
}

function bundleCore(input) {
  return {
    v: BUNDLE_VERSION,
    kind: BUNDLE_KIND,
    robotId: input.robotId,
    createdAt: input.createdAt,
    authorizations: input.authorizations,
    completions: input.completions,
    signerPublicKeyHex: input.signerPublicKeyHex,
  };
}

/**
 * Create and sign an offline bundle.
 *
 * @param {object} args
 * @param {string} args.robotId
 * @param {Array} [args.authorizations]
 * @param {Array} [args.completions]
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.signer  the robot's device key
 * @param {number} args.createdAt
 */
export function createBundle({ robotId, authorizations = [], completions = [], signer, createdAt } = {}) {
  if (typeof robotId !== "string" || !ROBOT_ID_RE.test(robotId)) return fail("MALFORMED_INPUT", "robotId is invalid");
  if (!Array.isArray(authorizations) || !Array.isArray(completions)) return fail("MALFORMED_INPUT", "authorizations/completions must be arrays");
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) return fail("MALFORMED_INPUT", "createdAt must be a non-negative safe integer");
  if (!signer || typeof signer.sign !== "function" || typeof signer.publicKeyHex !== "string" || !HEX64_RE.test(signer.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "signer must be { publicKeyHex, sign(bytes) }");
  }
  const core = bundleCore({ robotId, createdAt, authorizations, completions, signerPublicKeyHex: signer.publicKeyHex });
  let bytes;
  try {
    bytes = utf8Bytes(canonicalJson(core));
  } catch (e) {
    return fail("MALFORMED_INPUT", `bundle is not canonical: ${e.message}`);
  }
  const digest = sha256Hex(canonicalJson(core));
  let signature;
  try {
    signature = signer.sign(bytes);
  } catch (e) {
    return fail("MALFORMED_INPUT", `signer.sign failed: ${e.message}`);
  }
  if (typeof signature !== "string" || !HEX128_RE.test(signature) ||
      !verifySignatureHex(signer.publicKeyHex, bytes, signature)) {
    return fail("BAD_SIGNATURE", "signer.sign does not sign with signer.publicKeyHex");
  }
  return { ok: true, code: null, error: null, bundle: { ...core, digest, signature } };
}

function authorizationKey(authorization) {
  return authorization?.receiptId ?? null;
}

function completionKey(completion) {
  return completion?.digest ?? null;
}

/**
 * Verify a bundle: signature, integrity, every record, no duplicates inside.
 *
 * @returns {{decision:"PASS"|"BLOCK", code:string|null, reasons:Array, counts:object, totalAuthorized:string}}
 */
export function verifyBundle({ bundle, issuerPublicKeys, nowSeconds, signatureVerifier } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, ok, detail = "") => {
    checks.push({ id, ok: Boolean(ok), detail });
    if (!ok) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({
    decision: reasons.length ? "BLOCK" : "PASS",
    code: reasons.length ? reasons[0].code : null,
    reasons,
    checks,
    counts: {
      authorizations: Array.isArray(bundle?.authorizations) ? bundle.authorizations.length : 0,
      completions: Array.isArray(bundle?.completions) ? bundle.completions.length : 0,
    },
    totalAuthorized: totalAuthorized(bundle),
  });

  if (!isPlainObject(bundle)) {
    add("MALFORMED_INPUT", false, "bundle must be a plain object");
    return finish();
  }
  const keys = Object.keys(bundle).sort();
  const expected = [...BUNDLE_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((field) => !keys.includes(field))) {
    add("MALFORMED_INPUT", false, `bundle must contain exactly: ${BUNDLE_FIELDS.join(", ")}`);
    return finish();
  }
  if (bundle.v !== BUNDLE_VERSION || bundle.kind !== BUNDLE_KIND) {
    add("MALFORMED_INPUT", false, "wrong bundle version or kind");
    return finish();
  }
  if (!Array.isArray(bundle.authorizations) || !Array.isArray(bundle.completions)) {
    add("MALFORMED_INPUT", false, "authorizations/completions must be arrays");
    return finish();
  }
  if (!Number.isSafeInteger(bundle.createdAt) || bundle.createdAt < 0) {
    add("MALFORMED_INPUT", false, "createdAt must be a non-negative safe integer");
    return finish();
  }

  let core;
  try {
    core = bundleCore(bundle);
  } catch {
    add("MALFORMED_INPUT", false, "bundle core is not canonical");
    return finish();
  }
  add("DIGEST_MATCH", typeof bundle.digest === "string" && sha256Hex(canonicalJson(core)) === bundle.digest, "bundle digest");
  add(
    "SIGNATURE_VALID",
    typeof bundle.signerPublicKeyHex === "string" && HEX64_RE.test(bundle.signerPublicKeyHex) &&
      typeof bundle.signature === "string" && HEX128_RE.test(bundle.signature) &&
      (signatureVerifier || verifySignatureHex)(bundle.signerPublicKeyHex, utf8Bytes(canonicalJson(core)), bundle.signature),
    "bundle signed by its declared signer"
  );

  const seenAuthorizations = new Set();
  const byReceiptId = new Map();
  const amounts = [];
  for (const authorization of bundle.authorizations) {
    const key = authorizationKey(authorization);
    add("AUTHORIZATION_ID", typeof key === "string" && key.length > 0, String(key));
    if (typeof key === "string") {
      add("NO_DUPLICATE_AUTHORIZATION", !seenAuthorizations.has(key), key);
      seenAuthorizations.add(key);
      byReceiptId.set(key, authorization);
    }
    const checked = verifyAuthorization({ authorization, issuerPublicKeys, nowSeconds, signatureVerifier });
    add("AUTHORIZATION_VERIFIES", checked.decision === "PASS", checked.reasons[0]?.message ?? "ok");
    try {
      amounts.push(normalizePiAmount(authorization.amount));
    } catch {
      add("AUTHORIZATION_AMOUNT", false, "invalid amount");
    }
  }

  const seenCompletions = new Set();
  for (const completion of bundle.completions) {
    const key = completionKey(completion);
    add("COMPLETION_ID", typeof key === "string" && HEX64_RE.test(key), String(key));
    if (typeof key === "string") {
      add("NO_DUPLICATE_COMPLETION", !seenCompletions.has(key), key);
      seenCompletions.add(key);
    }
    const authorization = byReceiptId.get(completion.authorizationReceiptId);
    add("COMPLETION_LINKED", !!authorization, completion.authorizationReceiptId);
    if (authorization) {
      const checked = verifyCompletion({ completion, authorization, issuerPublicKeys, signatureVerifier });
      add("COMPLETION_VERIFIES", checked.decision === "PASS", checked.reasons[0]?.message ?? "ok");
    }
  }

  return finish();
}

function totalAuthorized(bundle) {
  const amounts = (Array.isArray(bundle?.authorizations) ? bundle.authorizations : [])
    .map((authorization) => authorization?.amount)
    .filter((amount) => typeof amount === "string");
  try {
    return amounts.length ? sumAmounts(amounts) : "0";
  } catch {
    return "0";
  }
}

/**
 * Merge a (verified) bundle into local records. Idempotent: applying the same
 * bundle twice adds nothing the second time. Inputs are not mutated.
 *
 * @returns {{authorizations:Array, completions:Array, addedAuthorizations:number,
 *            addedCompletions:number, duplicateAuthorizations:number, duplicateCompletions:number}}
 */
export function syncInto(local = {}, bundle) {
  const authorizations = [...(Array.isArray(local.authorizations) ? local.authorizations : [])];
  const completions = [...(Array.isArray(local.completions) ? local.completions : [])];
  const seenAuthorizations = new Set(authorizations.map(authorizationKey).filter(Boolean));
  const seenCompletions = new Set(completions.map(completionKey).filter(Boolean));

  let addedAuthorizations = 0;
  let duplicateAuthorizations = 0;
  for (const authorization of Array.isArray(bundle?.authorizations) ? bundle.authorizations : []) {
    const key = authorizationKey(authorization);
    if (key && seenAuthorizations.has(key)) {
      duplicateAuthorizations += 1;
      continue;
    }
    if (key) seenAuthorizations.add(key);
    authorizations.push(authorization);
    addedAuthorizations += 1;
  }

  let addedCompletions = 0;
  let duplicateCompletions = 0;
  for (const completion of Array.isArray(bundle?.completions) ? bundle.completions : []) {
    const key = completionKey(completion);
    if (key && seenCompletions.has(key)) {
      duplicateCompletions += 1;
      continue;
    }
    if (key) seenCompletions.add(key);
    completions.push(completion);
    addedCompletions += 1;
  }

  return {
    authorizations,
    completions,
    addedAuthorizations,
    addedCompletions,
    duplicateAuthorizations,
    duplicateCompletions,
  };
}

export function bundleId(bundle) {
  return bundle?.digest ?? null;
}
