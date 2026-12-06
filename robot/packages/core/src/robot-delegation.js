/**
 * Robot Payment Guard — delegated capability chains.
 *
 * A fleet operator rarely hands a robot the root token directly. The operator
 * delegates to a fleet key, the fleet delegates to one robot, and every step
 * can only NARROW the parent: same operation, same or lower ceilings, same or
 * narrower destination, window inside the parent window. A wider child is
 * refused at creation and BLOCKs at verification.
 *
 *   root token (operator, pinned)
 *     └─ delegation 1: operator -> fleet key   (child token signed by operator)
 *          └─ delegation 2: fleet -> robot key (child token signed by fleet)
 *
 * Each delegation envelope records the parent digest, the child token, the
 * delegator key that signed it and the delegatee key allowed to delegate next.
 * Verification walks the chain: every link must be signed by the expected key,
 * every digest must match its parent, and every attenuation rule must hold.
 *
 * Revocation is a signed list (by a pinned revocation key) naming revoked
 * token digests and robot ids. A list that does not verify, or is expired,
 * BLOCKs the whole chain: fail closed, never "revocation unknown, carry on".
 */

import { canonicalJson, isPlainObject } from "../../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../../piar1/packages/core/src/sha256.js";
import { verifySignatureHex } from "../../../../piar1/packages/core/src/ed25519.js";
import { comparePiAmounts, normalizePiAmount } from "../../../../piar1/packages/core/src/intent.js";
import { normalizeRobotTask, verifyCapabilityToken } from "./robot-task.js";

export const DELEGATION_VERSION = "RPG/1";
export const REVOCATION_VERSION = "RPG/1";
export const MAX_REVOCATION_TTL_SECONDS = 2_592_000;

export const DELEGATION_FIELDS = Object.freeze([
  "v",
  "kind",
  "parentDigest",
  "childToken",
  "delegatorPublicKeyHex",
  "delegateePublicKeyHex",
]);

export const REVOCATION_FIELDS = Object.freeze([
  "v",
  "kind",
  "serial",
  "issuedAt",
  "expiresAt",
  "revokedDigests",
  "revokedRobots",
  "digest",
  "signature",
]);

const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;
const ROBOT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

function exactFields(value, expected, label) {
  if (!isPlainObject(value)) throw new TypeError(`${label} must be a plain object`);
  const keys = Object.keys(value).sort();
  const want = [...expected].sort();
  if (keys.length !== want.length || want.some((f) => !keys.includes(f))) {
    throw new TypeError(`${label} must contain exactly: ${expected.join(", ")}`);
  }
}

function taskOf(token) {
  if (!isPlainObject(token)) throw new TypeError("token must be a plain object");
  const { digest, signature, ...task } = token;
  return normalizeRobotTask(task);
}

function normalizePinnedKeys(input) {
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
 * Attenuation rules between a parent task and its child.
 * @returns {Array<{id:string, ok:boolean, detail:string}>}
 */
export function checkAttenuation(parentTask, childTask) {
  const parent = normalizeRobotTask(parentTask);
  const child = normalizeRobotTask(childTask);
  const rules = [];
  const add = (id, ok, detail) => rules.push({ id, ok: Boolean(ok), detail });
  add("NETWORK_MATCH", child.network === parent.network, child.network);
  add("OPERATION_ATTENUATED", child.operation === parent.operation, child.operation);
  add("AMOUNT_PER_OPERATION_ATTENUATED",
    comparePiAmounts(child.amountMaxPerOperation, parent.amountMaxPerOperation) <= 0,
    `${child.amountMaxPerOperation} <= ${parent.amountMaxPerOperation}`);
  add("AMOUNT_PER_DAY_ATTENUATED",
    comparePiAmounts(child.amountMaxPerDay, parent.amountMaxPerDay) <= 0,
    `${child.amountMaxPerDay} <= ${parent.amountMaxPerDay}`);
  add("DESTINATION_ATTENUATED",
    parent.destination === "*" || child.destination === parent.destination,
    child.destination);
  add("WINDOW_ATTENUATED",
    child.issuedAt >= parent.issuedAt && child.expiresAt <= parent.expiresAt,
    `${child.issuedAt}..${child.expiresAt} inside ${parent.issuedAt}..${parent.expiresAt}`);
  return rules;
}

/**
 * Create one delegation link. The child task must attenuate the parent.
 *
 * @param {object} args
 * @param {object} args.parentToken   the token being delegated from
 * @param {object} args.childTask     the narrower RobotTask
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.delegator
 * @param {string} args.delegateePublicKeyHex  key allowed to delegate next
 */
export function createDelegation({ parentToken, childTask, delegator, delegateePublicKeyHex, signatureVerifier } = {}) {
  const fail = (code, error) => ({ ok: false, code, error, delegation: null, childToken: null });

  let parent;
  try {
    parent = taskOf(parentToken);
  } catch (e) {
    return fail("MALFORMED_INPUT", `parentToken: ${e.message}`);
  }
  let child;
  try {
    child = normalizeRobotTask(childTask);
  } catch (e) {
    return fail("MALFORMED_TASK", e.message);
  }
  const failed = checkAttenuation(parent, child).filter((rule) => !rule.ok);
  if (failed.length) return fail(failed[0].id, failed[0].detail);

  if (!delegator || typeof delegator.sign !== "function" ||
      typeof delegator.publicKeyHex !== "string" || !HEX64_RE.test(delegator.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "delegator must be { publicKeyHex, sign(bytes) }");
  }
  if (typeof delegateePublicKeyHex !== "string" || !HEX64_RE.test(delegateePublicKeyHex)) {
    return fail("MALFORMED_INPUT", "delegateePublicKeyHex must be 32 bytes of lowercase hex");
  }
  if (typeof parentToken.digest !== "string" || !HEX64_RE.test(parentToken.digest)) {
    return fail("MALFORMED_INPUT", "parentToken.digest is required");
  }

  const bytes = utf8Bytes(canonicalJson(child));
  const digest = sha256Hex(canonicalJson(child));
  let signature;
  try {
    signature = delegator.sign(bytes);
  } catch (e) {
    return fail("MALFORMED_INPUT", `delegator.sign failed: ${e.message}`);
  }
  if (typeof signature !== "string" || !HEX128_RE.test(signature)) {
    return fail("MALFORMED_INPUT", "delegator.sign must return 64 bytes of lowercase hex");
  }
  if (!(signatureVerifier || verifySignatureHex)(delegator.publicKeyHex, bytes, signature)) {
    return fail("BAD_SIGNATURE", "delegator.sign does not sign with delegator.publicKeyHex");
  }

  const childToken = { ...child, digest, signature };
  const delegation = {
    v: DELEGATION_VERSION,
    kind: "DELEGATION",
    parentDigest: parentToken.digest,
    childToken,
    delegatorPublicKeyHex: delegator.publicKeyHex,
    delegateePublicKeyHex,
  };
  return { ok: true, code: null, error: null, delegation, childToken };
}

function newChainResult() {
  const reasons = [];
  const checks = [];
  return {
    reasons,
    checks,
    add(id, ok, detail = "") {
      checks.push({ id, ok: Boolean(ok), detail });
      if (!ok) reasons.push({ code: id, message: detail || id });
    },
    finish(leafTask = null) {
      return {
        decision: reasons.length ? "BLOCK" : "PASS",
        code: reasons.length ? reasons[0].code : null,
        reasons,
        checks,
        leafTask,
      };
    },
  };
}

/**
 * Verify a whole delegation chain offline.
 *
 * @param {object} args
 * @param {object} args.rootToken          level-0 token (signed by a pinned root key)
 * @param {Array}  [args.delegations]      links in order, root -> leaf
 * @param {string[]} args.rootPublicKeys   pinned root issuer keys (hex)
 * @param {object} [args.revocationList]   signed revocation list, if any
 * @param {string[]} [args.revocationPublicKeys]
 * @param {number} args.nowSeconds
 */
export function verifyDelegationChain({ rootToken, delegations = [], rootPublicKeys, revocationList = null, revocationPublicKeys = [], nowSeconds, signatureVerifier } = {}) {
  const chain = newChainResult();
  const { add, finish } = chain;

  let rootTask;
  try {
    rootTask = taskOf(rootToken);
  } catch (e) {
    add("MALFORMED_INPUT", false, `rootToken: ${e.message}`);
    return finish();
  }
  if (typeof rootToken.digest !== "string" || !HEX64_RE.test(rootToken.digest) ||
      sha256Hex(canonicalJson(rootTask)) !== rootToken.digest) {
    add("BAD_DIGEST", false, "root token digest does not match its task");
    return finish();
  }
  if (!Array.isArray(delegations)) {
    add("MALFORMED_INPUT", false, "delegations must be an array");
    return finish();
  }

  const rootKeys = normalizePinnedKeys(rootPublicKeys);
  if (!rootKeys.length) {
    add("ISSUER_KEY_NOT_PINNED", false, "no pinned root key was supplied");
    return finish();
  }
  const rootCheck = verifyCapabilityToken({ token: rootToken, issuerPublicKeys: rootKeys, nowSeconds, signatureVerifier });
  add("ROOT_TOKEN", rootCheck.decision === "PASS", rootCheck.reasons[0]?.message ?? "ok");
  if (rootCheck.decision !== "PASS") return finish();

  let parent = rootTask;
  let prevDigest = rootToken.digest;
  let expectedSigners = new Set(rootKeys);
  const chainTokens = [rootToken];
  const chainTasks = [rootTask];

  for (let i = 0; i < delegations.length; i += 1) {
    const link = delegations[i];
    const at = `link${i + 1}`;
    try {
      exactFields(link, DELEGATION_FIELDS, "delegation");
    } catch (e) {
      add("MALFORMED_INPUT", false, `${at}: ${e.message}`);
      return finish();
    }
    if (link.v !== DELEGATION_VERSION || link.kind !== "DELEGATION") {
      add("MALFORMED_INPUT", false, `${at}: wrong version or kind`);
      return finish();
    }
    add(`${at}_PARENT_LINK`, link.parentDigest === prevDigest, link.parentDigest);
    add(`${at}_DELEGATOR_PINNED`, expectedSigners.has(link.delegatorPublicKeyHex), link.delegatorPublicKeyHex);

    let childTask;
    try {
      childTask = taskOf(link.childToken);
    } catch (e) {
      add("MALFORMED_TASK", false, `${at}: ${e.message}`);
      return finish();
    }
    const bytes = utf8Bytes(canonicalJson(childTask));
    add(`${at}_CHILD_DIGEST`,
      typeof link.childToken.digest === "string" && sha256Hex(canonicalJson(childTask)) === link.childToken.digest,
      `${at} digest`);
    add(`${at}_CHILD_SIGNATURE`,
      typeof link.childToken.signature === "string" && HEX128_RE.test(link.childToken.signature) &&
        (signatureVerifier || verifySignatureHex)(link.delegatorPublicKeyHex, bytes, link.childToken.signature),
      `${at} signed by delegator`);

    for (const rule of checkAttenuation(parent, childTask)) add(`${at}_${rule.id}`, rule.ok, rule.detail);

    if (typeof link.delegateePublicKeyHex !== "string" || !HEX64_RE.test(link.delegateePublicKeyHex)) {
      add("MALFORMED_INPUT", false, `${at}: delegateePublicKeyHex must be lowercase hex`);
      return finish();
    }
    expectedSigners = new Set([link.delegateePublicKeyHex]);
    prevDigest = link.childToken.digest;
    parent = childTask;
    chainTokens.push(link.childToken);
    chainTasks.push(childTask);
  }

  const leafToken = chainTokens[chainTokens.length - 1];
  const leafKeys = delegations.length ? [delegations[delegations.length - 1].delegatorPublicKeyHex] : rootKeys;
  const leafCheck = verifyCapabilityToken({ token: leafToken, issuerPublicKeys: leafKeys, nowSeconds, signatureVerifier });
  add("LEAF_TOKEN", leafCheck.decision === "PASS", leafCheck.reasons[0]?.message ?? "ok");

  if (revocationList !== null && revocationList !== undefined) {
    const keys = normalizePinnedKeys(revocationPublicKeys);
    const revocation = verifyRevocationList({
      list: revocationList,
      publicKeys: keys.length ? keys : rootKeys,
      nowSeconds,
    });
    add("REVOCATION_VALID", revocation.decision === "PASS", revocation.reasons[0]?.message ?? "ok");
    if (revocation.decision === "PASS") {
      const digests = new Set(revocationList.revokedDigests ?? []);
      const robots = new Set(revocationList.revokedRobots ?? []);
      add("TOKEN_NOT_REVOKED", chainTokens.every((token) => !digests.has(token.digest)), "no chain token is revoked");
      add("ROBOT_NOT_REVOKED", chainTasks.every((task) => !robots.has(task.robotId)), "no chain robot is revoked");
    }
  }

  return finish(parent);
}

/**
 * Create a signed revocation list.
 *
 * @param {object} args
 * @param {number} args.serial
 * @param {string[]} [args.revokedDigests]
 * @param {string[]} [args.revokedRobots]
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.issuer
 * @param {number} args.nowSeconds
 * @param {number} [args.ttlSeconds]
 */
export function createRevocationList({ serial, revokedDigests = [], revokedRobots = [], issuer, nowSeconds, ttlSeconds = MAX_REVOCATION_TTL_SECONDS } = {}) {
  const fail = (code, error) => ({ ok: false, code, error, list: null });

  if (!Number.isSafeInteger(serial) || serial < 0) return fail("MALFORMED_INPUT", "serial must be a non-negative safe integer");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0) return fail("MALFORMED_INPUT", "nowSeconds must be a non-negative safe integer");
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > MAX_REVOCATION_TTL_SECONDS) {
    return fail("MALFORMED_INPUT", `ttlSeconds must be in (0, ${MAX_REVOCATION_TTL_SECONDS}]`);
  }
  if (!Array.isArray(revokedDigests) || revokedDigests.some((d) => typeof d !== "string" || !HEX64_RE.test(d))) {
    return fail("MALFORMED_INPUT", "revokedDigests must be lowercase hex digests");
  }
  if (!Array.isArray(revokedRobots) || revokedRobots.some((r) => typeof r !== "string" || !ROBOT_ID_RE.test(r))) {
    return fail("MALFORMED_INPUT", "revokedRobots must be robot ids");
  }
  if (!issuer || typeof issuer.sign !== "function" || typeof issuer.publicKeyHex !== "string" || !HEX64_RE.test(issuer.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "issuer must be { publicKeyHex, sign(bytes) }");
  }

  const core = {
    v: REVOCATION_VERSION,
    kind: "REVOCATION_LIST",
    serial,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + ttlSeconds,
    revokedDigests: [...new Set(revokedDigests)],
    revokedRobots: [...new Set(revokedRobots)],
  };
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
  return { ok: true, code: null, error: null, list: { ...core, digest, signature } };
}

/**
 * Verify a revocation list. An expired or badly signed list is BLOCK:
 * "revocation unknown" must never read as "nothing revoked".
 */
export function verifyRevocationList({ list, publicKeys, nowSeconds } = {}) {
  const chain = newChainResult();
  const { add, finish } = chain;

  try {
    exactFields(list, REVOCATION_FIELDS, "revocation list");
  } catch (e) {
    add("MALFORMED_INPUT", false, e.message);
    return finish();
  }
  const { digest, signature, ...core } = list;
  if (list.v !== REVOCATION_VERSION || list.kind !== "REVOCATION_LIST") {
    add("MALFORMED_INPUT", false, "wrong revocation version or kind");
    return finish();
  }
  if (!Number.isSafeInteger(list.serial) || list.serial < 0 ||
      !Number.isSafeInteger(list.issuedAt) || !Number.isSafeInteger(list.expiresAt) || list.expiresAt <= list.issuedAt ||
      !Array.isArray(list.revokedDigests) || !Array.isArray(list.revokedRobots)) {
    add("MALFORMED_INPUT", false, "revocation fields are malformed");
    return finish();
  }
  let bytes;
  try {
    bytes = utf8Bytes(canonicalJson(core));
  } catch (e) {
    add("MALFORMED_INPUT", false, e.message);
    return finish();
  }
  add("DIGEST_MATCH", typeof digest === "string" && sha256Hex(canonicalJson(core)) === digest, "revocation digest");
  const pinned = normalizePinnedKeys(publicKeys);
  if (!pinned.length) {
    add("ISSUER_KEY_NOT_PINNED", false, "no pinned revocation key was supplied");
    return finish();
  }
  add("SIGNATURE_VALID",
    typeof signature === "string" && HEX128_RE.test(signature) &&
      pinned.some((key) => verifySignatureHex(key, bytes, signature)),
    "signed by a pinned revocation key");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0) {
    add("MALFORMED_INPUT", false, "nowSeconds must be a non-negative safe integer");
    return finish();
  }
  add("NOT_YET_VALID", nowSeconds >= list.issuedAt, "revocation list window");
  add("REVOCATION_EXPIRED", nowSeconds <= list.expiresAt, "revocation list window");
  return finish();
}

export function isRevoked({ token, list } = {}) {
  if (!list) return false;
  const digests = new Set(list.revokedDigests ?? []);
  const robots = new Set(list.revokedRobots ?? []);
  if (token?.digest && digests.has(token.digest)) return true;
  let robotId = null;
  try {
    robotId = taskOf(token).robotId;
  } catch {
    robotId = null;
  }
  return robotId !== null && robots.has(robotId);
}

export { normalizePiAmount };
