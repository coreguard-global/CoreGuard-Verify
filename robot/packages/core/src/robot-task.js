/**
 * Robot Payment Guard — RobotTask and its capability token.
 *
 * A RobotTask is the work order a robot is allowed to do and be paid for:
 * which operation, on which device, paid to which destination, with a hard
 * per-operation ceiling, a daily ceiling, an expiry, and a binding to the
 * robot's own sensor key. The capability token signs that task so any
 * verifier can check the ceilings offline, without trusting the presenter.
 *
 * All money is a decimal string (never a JS Number). All objects are closed:
 * an unknown field FAILS CLOSED.
 *
 * What a token proves (and only this):
 *   - the operator authorized this exact task, ceilings included;
 *   - the task is bound to one sensor key, so the completion proof must come
 *     from that sensor.
 *
 * It does NOT prove the task was performed. That is the completion receipt's
 * job (robot-completion.js). It does not prove the robot is honest, and it
 * never claims execution of a payment.
 */

import { isPlainObject, canonicalJson, digestHex } from "../../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../../piar1/packages/core/src/sha256.js";
import { verifySignatureHex } from "../../../../piar1/packages/core/src/ed25519.js";
import {
  PI_ASSET,
  PI_STROOPS,
  isPiAddress,
  normalizePiAmount,
  isPositivePiAmount,
  comparePiAmounts,
  piAmountToStroops,
} from "../../../../piar1/packages/core/src/intent.js";
import { requireNetwork } from "../../../../piar1/packages/core/src/networks.js";

export const TASK_VERSION = "RPG/1";
export const TASK_DOMAIN = "RPG/1:TASK";
export const TOKEN_DOMAIN = "RPG/1:TOKEN";
export const MAX_TASK_TTL_SECONDS = 2_592_000; // 30 days
export const MAX_ROBOT_ID_CHARS = 128;
export const MAX_DESTINATION_COUNT = 16;
export const MAX_OPERATIONS = 32;

export const TASK_FIELDS = Object.freeze([
  "v",
  "network",
  "robotId",
  "operation",
  "destination",
  "amountMaxPerOperation",
  "amountMaxPerDay",
  "maxTtlSeconds",
  "sensorPublicKeyHex",
  "issuedAt",
  "expiresAt",
]);

export const TOKEN_FIELDS = Object.freeze([...TASK_FIELDS, "digest", "signature"]);

const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;
const ROBOT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const OPERATION_RE = /^[a-z][a-z0-9._-]{0,63}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function exactFields(value, expected, label) {
  const keys = Object.keys(value).sort();
  const want = [...expected].sort();
  if (keys.length !== want.length || want.some((f) => !keys.includes(f))) {
    const unknown = keys.filter((k) => !expected.includes(k));
    throw new TypeError(
      unknown.length
        ? `${label}: unknown fields: ${unknown.join(", ")}`
        : `${label}: missing fields: ${expected.filter((f) => !keys.includes(f)).join(", ")}`
    );
  }
}

function isSafeNonNegativeInt(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Normalize a RobotTask, throwing on anything malformed.
 * @returns {object} the canonical task (amount strings normalized)
 */
export function normalizeRobotTask(task) {
  if (!isPlainObject(task)) throw new TypeError("task must be a plain object");
  exactFields(task, TASK_FIELDS, "task");

  if (task.v !== TASK_VERSION) throw new TypeError(`task.v must be ${TASK_VERSION}`);
  const net = requireNetwork(task.network);

  if (typeof task.robotId !== "string" || !ROBOT_ID_RE.test(task.robotId) || CONTROL_RE.test(task.robotId)) {
    throw new TypeError("task.robotId must match [A-Za-z0-9._:-]{1,128}");
  }
  if (typeof task.operation !== "string" || !OPERATION_RE.test(task.operation)) {
    throw new TypeError("task.operation must be a lowercase dotted identifier, e.g. deliver.parcel");
  }
  if (task.destination !== "*" && !isPiAddress(task.destination)) {
    throw new TypeError('task.destination must be "*" or a Pi address (G...)');
  }

  const perOperation = normalizePiAmount(task.amountMaxPerOperation);
  if (!isPositivePiAmount(perOperation)) throw new TypeError("task.amountMaxPerOperation must be > 0");
  const perDay = normalizePiAmount(task.amountMaxPerDay);
  if (!isPositivePiAmount(perDay)) throw new TypeError("task.amountMaxPerDay must be > 0");
  if (comparePiAmounts(perDay, perOperation) < 0) {
    throw new TypeError("task.amountMaxPerDay must be >= task.amountMaxPerOperation");
  }

  if (typeof task.maxTtlSeconds !== "string" || !/^(0|[1-9]\d*)$/.test(task.maxTtlSeconds)) {
    throw new TypeError("task.maxTtlSeconds must be a canonical decimal string");
  }
  const ttl = BigInt(task.maxTtlSeconds);
  if (ttl <= 0n || ttl > BigInt(MAX_TASK_TTL_SECONDS)) {
    throw new TypeError(`task.maxTtlSeconds must be in (0, ${MAX_TASK_TTL_SECONDS}]`);
  }

  if (typeof task.sensorPublicKeyHex !== "string" || !HEX64_RE.test(task.sensorPublicKeyHex)) {
    throw new TypeError("task.sensorPublicKeyHex must be 32 bytes of lowercase hex");
  }
  if (!isSafeNonNegativeInt(task.issuedAt) || !isSafeNonNegativeInt(task.expiresAt)) {
    throw new TypeError("task.issuedAt/expiresAt must be non-negative safe integers (epoch seconds)");
  }
  if (task.expiresAt <= task.issuedAt) throw new TypeError("task.expiresAt must be after task.issuedAt");
  if (BigInt(task.expiresAt - task.issuedAt) !== ttl) {
    throw new TypeError("task window must equal maxTtlSeconds (expiresAt - issuedAt)");
  }

  return {
    v: TASK_VERSION,
    network: net.caip2,
    robotId: task.robotId,
    operation: task.operation,
    destination: task.destination,
    amountMaxPerOperation: perOperation,
    amountMaxPerDay: perDay,
    maxTtlSeconds: task.maxTtlSeconds,
    sensorPublicKeyHex: task.sensorPublicKeyHex,
    issuedAt: task.issuedAt,
    expiresAt: task.expiresAt,
  };
}

export function robotTaskHash(task) {
  return digestHex(TASK_DOMAIN, normalizeRobotTask(task));
}

export function robotTaskCanonical(task) {
  return canonicalJson(normalizeRobotTask(task));
}

/**
 * Issue a capability token for a task.
 *
 * @param {object} args
 * @param {object} args.task       RobotTask (window must already be set)
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.issuer
 * @returns {{ok:boolean, code:string|null, error:string|null, token:object|null, task:object|null}}
 */
export function issueCapabilityToken({ task, issuer, signatureVerifier } = {}) {
  let normalized;
  try {
    normalized = normalizeRobotTask(task);
  } catch (e) {
    return { ok: false, code: "MALFORMED_TASK", error: e.message, token: null, task: null };
  }
  if (!isPlainObject(issuer) || typeof issuer.sign !== "function" ||
      typeof issuer.publicKeyHex !== "string" || !HEX64_RE.test(issuer.publicKeyHex)) {
    return { ok: false, code: "MALFORMED_INPUT", error: "issuer must be { publicKeyHex, sign(bytes) }", token: null, task: normalized };
  }

  const bytes = utf8Bytes(canonicalJson(normalized));
  const digest = sha256Hex(canonicalJson(normalized));
  let signature;
  try {
    signature = issuer.sign(bytes);
  } catch (e) {
    return { ok: false, code: "MALFORMED_INPUT", error: `issuer.sign failed: ${e.message}`, token: null, task: normalized };
  }
  if (typeof signature !== "string" || !HEX128_RE.test(signature)) {
    return { ok: false, code: "MALFORMED_INPUT", error: "issuer.sign must return 64 bytes of lowercase hex", token: null, task: normalized };
  }
  if (!(signatureVerifier || verifySignatureHex)(issuer.publicKeyHex, bytes, signature)) {
    return { ok: false, code: "BAD_SIGNATURE", error: "issuer.sign does not sign with issuer.publicKeyHex", token: null, task: normalized };
  }
  return { ok: true, code: null, error: null, token: { ...normalized, digest, signature }, task: normalized };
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
 * Verify a capability token offline against pinned issuer keys.
 *
 * @returns {{decision:"PASS"|"BLOCK", code:string|null, reasons:Array, task:object|null}}
 */
export function verifyCapabilityToken({ token, issuerPublicKeys, issuerPublicKeyHex, nowSeconds, signatureVerifier } = {}) {
  const reasons = [];
  const add = (code, message) => reasons.push({ code, message });
  const finish = () => ({
    decision: reasons.length ? "BLOCK" : "PASS",
    code: reasons.length ? reasons[0].code : null,
    reasons,
    task: reasons.length ? null : normalizedTask,
  });

  let normalizedTask = null;
  if (!isPlainObject(token)) {
    add("MALFORMED_INPUT", "token must be a plain object");
    return finish();
  }
  try {
    exactFields(token, TOKEN_FIELDS, "token");
  } catch (e) {
    add("MALFORMED_INPUT", e.message);
    return finish();
  }
  const { digest, signature, ...task } = token;
  try {
    normalizedTask = normalizeRobotTask(task);
  } catch (e) {
    add("MALFORMED_TASK", e.message);
    return finish();
  }
  if (typeof digest !== "string" || !HEX64_RE.test(digest) || typeof signature !== "string" || !HEX128_RE.test(signature)) {
    add("MALFORMED_INPUT", "token.digest/signature must be lowercase hex (64/128 chars)");
    return finish();
  }
  const bytes = utf8Bytes(canonicalJson(normalizedTask));
  if (sha256Hex(canonicalJson(normalizedTask)) !== digest) {
    add("BAD_DIGEST", "token digest does not match the task contents");
    return finish();
  }

  const pinned = normalizePinnedKeys(issuerPublicKeys ?? issuerPublicKeyHex);
  if (!pinned.length) {
    add("ISSUER_KEY_NOT_PINNED", "no pinned issuer key was supplied");
    return finish();
  }
  // The signing key is not inside the task, so try every pinned key.
  let verified = false;
  for (const key of pinned) {
    if ((signatureVerifier || verifySignatureHex)(key, bytes, signature)) {
      verified = true;
      break;
    }
  }
  if (!verified) {
    add("BAD_SIGNATURE", "token signature does not verify against any pinned issuer key");
    return finish();
  }

  if (!isSafeNonNegativeInt(nowSeconds)) {
    add("MALFORMED_INPUT", "nowSeconds must be a non-negative safe integer");
    return finish();
  }
  if (nowSeconds < normalizedTask.issuedAt) {
    add("NOT_YET_VALID", "token is not yet valid");
    return finish();
  }
  if (nowSeconds > normalizedTask.expiresAt) {
    add("TOKEN_EXPIRED", "token has expired");
    return finish();
  }
  return finish();
}

/**
 * Sum amounts in stroops. Returns a decimal string.
 */
export function sumAmounts(amounts) {
  let total = 0n;
  for (const amount of amounts) total += piAmountToStroops(normalizePiAmount(amount));
  const whole = total / PI_STROOPS;
  const fraction = total % PI_STROOPS;
  if (fraction === 0n) return String(whole);
  return `${whole}.${String(fraction).padStart(7, "0").replace(/0+$/, "")}`;
}

export { PI_ASSET };
