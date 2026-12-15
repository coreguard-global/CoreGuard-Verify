/**
 * Robot Payment Guard — device-key-bound mandate execution.
 *
 * The capability token (robot-task.js) proves the OPERATOR authorized a
 * task, and the guard's sensor signature (robot-guard.js) proves a sensor
 * measurement. Neither binds one concrete EXECUTION — amount, destination,
 * nonce, timestamp — to the executing device. A captured token plus a
 * captured measurement could therefore be replayed with a different
 * amount or destination, kept alive only by the daily ceiling.
 *
 * This module closes that gap with an execution mandate:
 *
 *   - the executor IS the device named in the task: its public key must
 *     equal task.sensorPublicKeyHex (the enrolment binding);
 *   - the executor signs the full execution core { tokenDigest,
 *     robotId, operation, amount, destination, measurementDigest, nonce,
 *     timestamp } — changing any field invalidates the signature;
 *   - the nonce is single-use: verifiers keep a seen-nonce ledger and a
 *     repeated nonce is REPLAY_DETECTED / BLOCK, even inside the daily cap;
 *   - timestamps must be fresh (±300s of verifier time) so a captured
 *     mandate expires quickly instead of riding the token window;
 *   - ceilings still apply: per-operation and per-day (spentToday ledger).
 *
 * Honest bound: software verifies the KEY BINDING, not where the key
 * lives. Deployments that want hardware enforcement must generate the
 * executor key inside a platform keystore / secure enclave (non-extractable
 * WebCrypto key, OS keychain, TPM) — then interception of the mandate
 * bytes still cannot produce a new signature or spend the same nonce
 * twice on a different execution. No biometric claim is made here; the
 * Pi Wallet's own biometric unlock guards the wallet passphrase upstream.
 */

import { canonicalJson, isPlainObject } from "../../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../../piar1/packages/core/src/sha256.js";
import { verifySignatureHex } from "../../../../piar1/packages/core/src/ed25519.js";
import { normalizePiAmount, isPositivePiAmount, comparePiAmounts } from "../../../../piar1/packages/core/src/intent.js";
import { normalizeRobotTask, verifyCapabilityToken, sumAmounts } from "./robot-task.js";
import { measurementDigest } from "./robot-guard.js";

export const MANDATE_VERSION = "RPG/1";
export const MANDATE_KIND = "MANDATE_EXECUTION";
export const MANDATE_MAX_SKEW_SECONDS = 300;

const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;
const NONCE_RE = /^[A-Za-z0-9._:-]{8,128}$/;

function fail(code, error) {
  return { ok: false, code, error, mandate: null };
}

function executionCore({ task, tokenDigest, request, nonce, timestamp }) {
  return {
    v: MANDATE_VERSION,
    kind: MANDATE_KIND,
    tokenDigest,
    robotId: task.robotId,
    operation: task.operation,
    amount: request.amount,
    destination: request.destination,
    measurementDigest: measurementDigest(task, request.measurement),
    nonce,
    timestamp,
  };
}

/**
 * Create a device-bound execution mandate.
 *
 * @param {object} args
 * @param {object} args.token      capability token (robot-task.js)
 * @param {object} args.request    { amount, destination, measurement }
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.executor
 *        must be the task's sensor/device key (task.sensorPublicKeyHex)
 * @param {string} args.nonce      single-use, 8..128 chars
 * @param {number} args.timestamp  epoch seconds (must be fresh at verify)
 */
export function createMandateExecution({ token, request, executor, nonce, timestamp, signatureVerifier } = {}) {
  if (!isPlainObject(token)) return fail("MALFORMED_INPUT", "token must be a plain object");
  let task;
  try {
    const { digest, signature, ...taskOnly } = token;
    task = normalizeRobotTask(taskOnly);
  } catch (e) {
    return fail("MALFORMED_TASK", e.message);
  }
  if (typeof token.digest !== "string" || !HEX64_RE.test(token.digest)) {
    return fail("MALFORMED_INPUT", "token.digest is required");
  }
  if (!executor || typeof executor.sign !== "function" || executor.publicKeyHex !== task.sensorPublicKeyHex) {
    return fail("EXECUTOR_NOT_DEVICE_KEY", "executor must be the device/sensor key bound in the task (sensorPublicKeyHex)");
  }
  if (!isPlainObject(request)) return fail("MALFORMED_INPUT", "request must be a plain object");
  if (typeof nonce !== "string" || !NONCE_RE.test(nonce)) return fail("MALFORMED_INPUT", "nonce must be 8..128 chars of [A-Za-z0-9._:-]");
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) return fail("MALFORMED_INPUT", "timestamp must be a non-negative safe integer");

  let amount;
  try {
    amount = normalizePiAmount(request.amount);
  } catch (e) {
    return fail("MALFORMED_INPUT", e.message);
  }
  if (!isPositivePiAmount(amount)) return fail("AMOUNT_INVALID", "amount must be greater than zero");
  if (comparePiAmounts(amount, task.amountMaxPerOperation) > 0) {
    return fail("AMOUNT_OVER_LIMIT", `amount ${amount} exceeds per-operation ceiling ${task.amountMaxPerOperation}`);
  }
  const destination = request.destination;
  if (typeof destination !== "string" || !destination) return fail("MALFORMED_INPUT", "destination is required");
  if (task.destination !== "*" && destination !== task.destination) {
    return fail("DESTINATION_NOT_ALLOWED", `destination ${destination} is not allowed by this token`);
  }
  if (!isPlainObject(request.measurement)) return fail("MALFORMED_INPUT", "measurement is required");

  const normalizedRequest = { amount, destination, measurement: request.measurement };
  const core = executionCore({ task, tokenDigest: token.digest, request: normalizedRequest, nonce, timestamp });
  let signature;
  try {
    signature = executor.sign(utf8Bytes(canonicalJson(core)));
  } catch (e) {
    return fail("MALFORMED_INPUT", `executor.sign failed: ${e.message}`);
  }
  if (typeof signature !== "string" || !HEX128_RE.test(signature)) {
    return fail("MALFORMED_INPUT", "executor.sign must return 64 bytes of lowercase hex");
  }
  if (!(signatureVerifier || verifySignatureHex)(executor.publicKeyHex, utf8Bytes(canonicalJson(core)), signature)) {
    return fail("BAD_SIGNATURE", "executor.sign does not sign with the device key");
  }
  return { ok: true, code: null, error: null, mandate: { ...core, executorPublicKeyHex: executor.publicKeyHex, signature } };
}

/**
 * Verify a device-bound execution mandate offline.
 *
 * @param {object} args
 * @param {object} args.token               capability token
 * @param {string|string[]} args.issuerPublicKeys  pinned operator keys
 * @param {object} args.mandate             mandate from createMandateExecution
 * @param {number} args.nowSeconds
 * @param {string[]} [args.seenNonces]      single-use nonce ledger (caller-persisted)
 * @param {string} [args.spentToday="0"]    amount already executed today
 * @returns {{decision:"PASS"|"BLOCK", code:string|null, reasons:Array, mandate:object|null, spentTodayAfter:string|null}}
 */
export function verifyMandateExecution({ token, issuerPublicKeys, mandate, nowSeconds, seenNonces = [], spentToday = "0", signatureVerifier } = {}) {
  const reasons = [];
  const add = (code, message) => reasons.push({ code, message });
  const finish = (extra = {}) => ({
    decision: reasons.length ? "BLOCK" : "PASS",
    code: reasons.length ? reasons[0].code : null,
    reasons,
    mandate: reasons.length ? null : mandate,
    ...extra,
  });

  const tokenCheck = verifyCapabilityToken({ token, issuerPublicKeys, nowSeconds, signatureVerifier });
  if (tokenCheck.decision !== "PASS") {
    add(tokenCheck.code, `capability token refused: ${tokenCheck.reasons[0]?.message ?? tokenCheck.code}`);
    return finish({ spentTodayAfter: null });
  }
  const task = tokenCheck.task;

  if (!isPlainObject(mandate) || mandate.v !== MANDATE_VERSION || mandate.kind !== MANDATE_KIND) {
    add("MALFORMED_INPUT", "mandate is missing or has the wrong version/kind");
    return finish({ spentTodayAfter: null });
  }
  if (mandate.tokenDigest !== token.digest) add("TOKEN_DIGEST_MISMATCH", "mandate was not issued under this token");
  if (mandate.executorPublicKeyHex !== task.sensorPublicKeyHex) {
    add("EXECUTOR_NOT_DEVICE_KEY", "mandate executor is not the device key bound in the task");
  }
  if (typeof mandate.nonce !== "string" || !NONCE_RE.test(mandate.nonce)) add("MALFORMED_INPUT", "mandate nonce is malformed");
  else if ((seenNonces || []).includes(mandate.nonce)) add("REPLAY_DETECTED", `nonce ${mandate.nonce} was already executed — single-use mandate`);
  if (!Number.isSafeInteger(mandate.timestamp) || mandate.timestamp < 0) add("MALFORMED_INPUT", "mandate timestamp is malformed");
  else if (!Number.isSafeInteger(nowSeconds) || Math.abs(nowSeconds - mandate.timestamp) > MANDATE_MAX_SKEW_SECONDS) {
    add("MANDATE_STALE", `mandate timestamp is outside the ±${MANDATE_MAX_SKEW_SECONDS}s freshness window`);
  }

  let amount = null;
  try {
    amount = normalizePiAmount(mandate.amount);
    if (!isPositivePiAmount(amount)) add("AMOUNT_INVALID", "amount must be greater than zero");
    else if (comparePiAmounts(amount, task.amountMaxPerOperation) > 0) add("AMOUNT_OVER_LIMIT", `amount ${amount} exceeds per-operation ceiling`);
  } catch (e) {
    add("MALFORMED_INPUT", e.message);
  }
  if (typeof mandate.destination !== "string" || !mandate.destination) add("MALFORMED_INPUT", "mandate destination is missing");
  else if (task.destination !== "*" && mandate.destination !== task.destination) add("DESTINATION_NOT_ALLOWED", "mandate destination is not allowed by this token");
  if (mandate.robotId !== task.robotId || mandate.operation !== task.operation) add("TASK_MISMATCH", "mandate robot/operation does not match the task");

  // Device signature over the FULL execution core: amount, destination,
  // nonce, timestamp and measurement digest are all tamper-evident.
  const core = {
    v: mandate.v,
    kind: mandate.kind,
    tokenDigest: mandate.tokenDigest,
    robotId: mandate.robotId,
    operation: mandate.operation,
    amount: mandate.amount,
    destination: mandate.destination,
    measurementDigest: mandate.measurementDigest,
    nonce: mandate.nonce,
    timestamp: mandate.timestamp,
  };
  if (typeof mandate.signature !== "string" || !HEX128_RE.test(mandate.signature)) {
    add("MALFORMED_INPUT", "mandate signature must be 64 bytes of lowercase hex");
  } else if (
    !(signatureVerifier || verifySignatureHex)(task.sensorPublicKeyHex, utf8Bytes(canonicalJson(core)), mandate.signature)
  ) {
    add("BAD_SIGNATURE", "mandate signature does not verify against the task device key");
  }

  if (amount && typeof mandate.destination === "string" && mandate.destination) {
    try {
      const spent = sumAmounts([spentToday, amount]);
      if (comparePiAmounts(spent, task.amountMaxPerDay) > 0) add("DAILY_LIMIT_EXCEEDED", `spent today ${spent} would exceed the daily ceiling ${task.amountMaxPerDay}`);
      else if (!reasons.length) return finish({ spentTodayAfter: spent });
      return finish({ spentTodayAfter: reasons.length ? null : spent });
    } catch (e) {
      add("MALFORMED_INPUT", e.message);
    }
  }
  return finish({ spentTodayAfter: null });
}
