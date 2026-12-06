/**
 * Robot Payment Guard — daily Merkle anchor.
 *
 * One signed root for a whole day of authorizations. An auditor who is given
 * the day's receipts can recompute the root and compare it with the anchor;
 * an auditor who is given one receipt plus an inclusion proof can check that
 * single receipt was in the set without downloading the day.
 *
 * Leaves are the PIAR/1 receipt digests of the day's authorizations, in the
 * order given. Pairs are hashed with domain separation; an odd leaf at any
 * level is paired with itself (documented, deterministic — never guessed).
 *
 * The anchor is signed by the guard issuer over its canonical core, so a
 * forged root cannot be substituted without a pinned key.
 */

import { canonicalJson, isPlainObject } from "../../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../../piar1/packages/core/src/sha256.js";
import { verifySignatureHex } from "../../../../piar1/packages/core/src/ed25519.js";
import { normalizePiAmount } from "../../../../piar1/packages/core/src/intent.js";
import { verifyAuthorization } from "./robot-guard.js";
import { sumAmounts } from "./robot-task.js";

export const ANCHOR_VERSION = "RPG/1";
export const ANCHOR_KIND = "DAILY_ANCHOR";
export const ANCHOR_FIELDS = Object.freeze([
  "v",
  "kind",
  "date",
  "count",
  "total",
  "root",
  "issuedAt",
  "issuer",
  "digest",
  "signature",
]);

const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function leafHash(receiptDigest) {
  return sha256Hex(`RPG/1:ANCHOR:LEAF:${receiptDigest}`);
}

export function nodeHash(left, right) {
  return sha256Hex(`RPG/1:ANCHOR:NODE:${left}:${right}`);
}

function nextLevel(level) {
  const next = [];
  for (let i = 0; i < level.length; i += 2) {
    const left = level[i];
    const right = i + 1 < level.length ? level[i + 1] : left;
    next.push(nodeHash(left, right));
  }
  return next;
}

/**
 * Merkle root over receipt digests (hex strings), in order.
 * An empty set roots at the hash of the empty domain string.
 */
export function merkleRoot(receiptDigests) {
  if (!Array.isArray(receiptDigests) || receiptDigests.length === 0) {
    return sha256Hex("RPG/1:ANCHOR:EMPTY");
  }
  let level = receiptDigests.map(leafHash);
  while (level.length > 1) level = nextLevel(level);
  return level[0];
}

/**
 * Inclusion proof for one leaf: sibling hashes from leaf level to root.
 * Each step records the side the sibling sits on relative to the current node.
 */
export function inclusionProof(receiptDigests, index) {
  if (!Array.isArray(receiptDigests) || !Number.isSafeInteger(index) || index < 0 || index >= receiptDigests.length) {
    throw new TypeError("index is out of range");
  }
  let level = receiptDigests.map(leafHash);
  let position = index;
  const path = [];
  while (level.length > 1) {
    if (position % 2 === 1) {
      path.push({ side: "left", hash: level[position - 1] });
    } else {
      const sibling = position + 1 < level.length ? level[position + 1] : level[position];
      path.push({ side: "right", hash: sibling });
    }
    level = nextLevel(level);
    position = Math.floor(position / 2);
  }
  return path;
}

export function verifyInclusionProof({ root, receiptDigest, proof } = {}) {
  if (typeof root !== "string" || !HEX64_RE.test(root)) return false;
  if (typeof receiptDigest !== "string" || !HEX64_RE.test(receiptDigest)) return false;
  if (!Array.isArray(proof)) return false;
  let current = leafHash(receiptDigest);
  for (const step of proof) {
    if (!step || typeof step !== "object" || typeof step.hash !== "string" || !HEX64_RE.test(step.hash)) return false;
    if (step.side === "right") current = nodeHash(current, step.hash);
    else if (step.side === "left") current = nodeHash(step.hash, current);
    else return false;
  }
  return current === root;
}

function anchorCore(input) {
  return {
    v: ANCHOR_VERSION,
    kind: ANCHOR_KIND,
    date: input.date,
    count: input.count,
    total: input.total,
    root: input.root,
    issuedAt: input.issuedAt,
    issuer: input.issuer,
  };
}

function fail(code, error) {
  return { ok: false, code, error, anchor: null };
}

/**
 * Create and sign a daily anchor over a set of authorizations.
 *
 * @param {object} args
 * @param {string} args.date           YYYY-MM-DD (the day being anchored)
 * @param {Array} args.authorizations  authorization envelopes for that day
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.issuer
 * @param {number} args.issuedAt
 */
export function createDailyAnchor({ date, authorizations, issuer, issuedAt } = {}) {
  if (typeof date !== "string" || !DATE_RE.test(date)) return fail("MALFORMED_INPUT", "date must be YYYY-MM-DD");
  if (!Array.isArray(authorizations)) return fail("MALFORMED_INPUT", "authorizations must be an array");
  if (!Number.isSafeInteger(issuedAt) || issuedAt < 0) return fail("MALFORMED_INPUT", "issuedAt must be a non-negative safe integer");
  if (!issuer || typeof issuer.sign !== "function" || typeof issuer.publicKeyHex !== "string" || !HEX64_RE.test(issuer.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "issuer must be { publicKeyHex, sign(bytes) }");
  }
  const digests = [];
  const amounts = [];
  for (const authorization of authorizations) {
    const digest = authorization?.receipt?.digest;
    if (typeof digest !== "string" || !HEX64_RE.test(digest)) return fail("MALFORMED_INPUT", "authorization without a receipt digest");
    digests.push(digest);
    try {
      amounts.push(normalizePiAmount(authorization.amount));
    } catch {
      return fail("MALFORMED_INPUT", "authorization with an invalid amount");
    }
  }
  const core = anchorCore({
    date,
    count: authorizations.length,
    total: amounts.length ? sumAmounts(amounts) : "0",
    root: merkleRoot(digests),
    issuedAt,
    issuer: issuer.publicKeyHex,
  });
  const bytes = utf8Bytes(canonicalJson(core));
  const digest = sha256Hex(canonicalJson(core));
  let signature;
  try {
    signature = issuer.sign(bytes);
  } catch (e) {
    return fail("MALFORMED_INPUT", `issuer.sign failed: ${e.message}`);
  }
  if (typeof signature !== "string" || !HEX128_RE.test(signature) ||
      !verifySignatureHex(issuer.publicKeyHex, bytes, signature)) {
    return fail("BAD_SIGNATURE", "issuer.sign does not sign with issuer.publicKeyHex");
  }
  return { ok: true, code: null, error: null, anchor: { ...core, digest, signature } };
}

/**
 * Verify an anchor against the day's authorizations.
 * Each authorization is re-verified at the anchor's issuedAt, so a day can be
 * audited after the receipts' own windows have closed.
 */
export function verifyDailyAnchor({ anchor, authorizations, issuerPublicKeys, nowSeconds, signatureVerifier } = {}) {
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
  });

  if (!isPlainObject(anchor)) {
    add("MALFORMED_INPUT", false, "anchor must be a plain object");
    return finish();
  }
  const keys = Object.keys(anchor).sort();
  const expected = [...ANCHOR_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((field) => !keys.includes(field))) {
    add("MALFORMED_INPUT", false, `anchor must contain exactly: ${ANCHOR_FIELDS.join(", ")}`);
    return finish();
  }
  if (anchor.v !== ANCHOR_VERSION || anchor.kind !== ANCHOR_KIND || typeof anchor.date !== "string" || !DATE_RE.test(anchor.date)) {
    add("MALFORMED_INPUT", false, "wrong anchor version, kind or date");
    return finish();
  }
  if (!Array.isArray(authorizations)) {
    add("MALFORMED_INPUT", false, "authorizations must be an array");
    return finish();
  }

  let core;
  try {
    core = anchorCore(anchor);
  } catch {
    add("MALFORMED_INPUT", false, "anchor core is not canonical");
    return finish();
  }
  add("DIGEST_MATCH", typeof anchor.digest === "string" && sha256Hex(canonicalJson(core)) === anchor.digest, "anchor digest");

  const pinned = (Array.isArray(issuerPublicKeys) ? issuerPublicKeys : issuerPublicKeys ? [issuerPublicKeys] : [])
    .map((key) => (typeof key === "string" ? key : key?.publicKeyHex))
    .filter((key) => typeof key === "string" && HEX64_RE.test(key.toLowerCase()))
    .map((key) => key.toLowerCase());
  if (!pinned.length) {
    add("ISSUER_KEY_NOT_PINNED", false, "no pinned issuer key was supplied");
    return finish();
  }
  add("SIGNATURE_VALID",
    typeof anchor.signature === "string" && HEX128_RE.test(anchor.signature) &&
      pinned.some((key) => (signatureVerifier || verifySignatureHex)(key, utf8Bytes(canonicalJson(core)), anchor.signature)),
    "anchor signed by a pinned issuer");

  const at = Number.isSafeInteger(nowSeconds) && nowSeconds >= 0 ? nowSeconds : anchor.issuedAt;
  const digests = [];
  const amounts = [];
  for (const authorization of authorizations) {
    const checked = verifyAuthorization({ authorization, issuerPublicKeys: pinned, nowSeconds: at, signatureVerifier });
    add("AUTHORIZATION_VERIFIES", checked.decision === "PASS", checked.reasons[0]?.message ?? "ok");
    if (typeof authorization?.receipt?.digest === "string") digests.push(authorization.receipt.digest);
    try {
      amounts.push(normalizePiAmount(authorization.amount));
    } catch {
      add("AUTHORIZATION_AMOUNT", false, "invalid amount");
    }
  }
  add("COUNT_MATCH", anchor.count === authorizations.length, `${anchor.count} vs ${authorizations.length}`);
  add("ROOT_MATCH", merkleRoot(digests) === anchor.root, anchor.root);
  const total = amounts.length ? sumAmounts(amounts) : "0";
  add("TOTAL_MATCH", anchor.total === total, `${anchor.total} vs ${total}`);

  return finish();
}
