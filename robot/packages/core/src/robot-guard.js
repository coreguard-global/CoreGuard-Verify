/**
 * Robot Payment Guard — the authorization guard.
 *
 * authorizeOperation() is the pre-payment gate: given a verified capability
 * token and a concrete operation request (amount, destination, sensor
 * measurement), it issues a PIAR/1 authorization receipt bound to that exact
 * payment intent. The authorized intent is stored inside the envelope, so a
 * verifier can rebuild it and re-check the receipt offline.
 *
 * Rules, all fail-closed:
 *   - the capability token must verify against a pinned key and be in window;
 *   - the operation must match the token's operation;
 *   - the amount must be > 0 and <= the per-operation ceiling;
 *   - the destination must be allowed by the token;
 *   - spentToday + this amount must stay under the daily ceiling;
 *   - the sensor measurement must be signed by the token's sensor key.
 *
 * What an authorization proves: this exact operation, amount and destination
 * were authorized for this robot before any payment moved. It does NOT prove
 * the work was performed (see robot-completion.js) or that a payment executed
 * (`executionProof: NOT_INCLUDED`, inherited from PIAR/1).
 */

import { canonicalJson, digestHex, isPlainObject } from "../../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../../piar1/packages/core/src/sha256.js";
import { verifySignatureHex } from "../../../../piar1/packages/core/src/ed25519.js";
import {
  createPaymentIntent,
  normalizePiAmount,
  isPositivePiAmount,
  comparePiAmounts,
  piAmountToStroops,
} from "../../../../piar1/packages/core/src/intent.js";
import { createPaymentPolicy } from "../../../../piar1/packages/core/src/policy.js";
import { issueReceipt, verifyReceipt, receiptId } from "../../../../piar1/packages/core/src/receipt.js";
import { normalizeRobotTask, verifyCapabilityToken, sumAmounts, TASK_DOMAIN } from "./robot-task.js";

export const GUARD_VERSION = "RPG/1";
export const GUARD_DOMAIN = "RPG/1:AUTHORIZATION";
export const MAX_AUTHORIZATION_TTL_SECONDS = 86_400;

const HEX128_RE = /^[0-9a-f]{128}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const MEMO_MAX_BYTES = 28;

function fail(code, error) {
  return { ok: false, code, error, authorization: null };
}

export function measurementCore(task, measurement) {
  return {
    v: GUARD_VERSION,
    robotId: task.robotId,
    operation: task.operation,
    value: measurement.value,
    unit: measurement.unit,
    timestamp: measurement.timestamp,
  };
}

export function measurementDigest(task, measurement) {
  return sha256Hex(canonicalJson(measurementCore(task, measurement)));
}

function validateMeasurementShape(measurement) {
  if (!isPlainObject(measurement)) return "measurement must be a plain object";
  if (typeof measurement.value !== "string" || measurement.value.length === 0 || measurement.value.length > 512) {
    return "measurement.value must be a non-empty string of at most 512 chars";
  }
  if (typeof measurement.unit !== "string" || measurement.unit.length === 0 || measurement.unit.length > 64) {
    return "measurement.unit must be a non-empty string of at most 64 chars";
  }
  if (CONTROL_RE.test(measurement.value) || CONTROL_RE.test(measurement.unit)) {
    return "measurement.value/unit must not contain control characters";
  }
  if (typeof measurement.timestamp !== "number" || !Number.isSafeInteger(measurement.timestamp) || measurement.timestamp < 0) {
    return "measurement.timestamp must be a non-negative safe integer (epoch seconds)";
  }
  return null;
}

/**
 * Authorize one operation request and issue its PIAR/1 receipt.
 *
 * @param {object} args
 * @param {object} args.token            capability token (robot-task.js)
 * @param {string|string[]} args.issuerPublicKeys  pinned guard keys
 * @param {object} args.request          { operation, amount, destination, measurement, sensorSignature, paymentId? }
 * @param {object} args.issuer           { publicKeyHex, sign(bytes) }
 * @param {number} args.nowSeconds
 * @param {string} [args.spentToday="0"]  amount already authorized today
 * @param {number} [args.ttlSeconds=600]
 */
export function authorizeOperation({
  token,
  issuerPublicKeys,
  request,
  issuer,
  nowSeconds,
  spentToday = "0",
  ttlSeconds = 600,
  signatureVerifier,
} = {}) {
  const checked = verifyCapabilityToken({ token, issuerPublicKeys, nowSeconds, signatureVerifier });
  if (checked.decision !== "PASS") {
    return fail(checked.code, `capability token refused: ${checked.reasons[0]?.message ?? checked.code}`);
  }
  const task = checked.task;

  if (!isPlainObject(request)) return fail("MALFORMED_INPUT", "request must be a plain object");
  const { operation, amount, destination, measurement, sensorSignature, paymentId } = request;

  if (typeof operation !== "string" || operation !== task.operation) {
    return fail("OPERATION_MISMATCH", `operation ${JSON.stringify(operation)} is not the token's operation ${task.operation}`);
  }

  let normalizedAmount;
  try {
    normalizedAmount = normalizePiAmount(amount);
  } catch (e) {
    return fail("MALFORMED_INPUT", e.message);
  }
  if (!isPositivePiAmount(normalizedAmount)) return fail("AMOUNT_INVALID", "amount must be greater than zero");
  if (comparePiAmounts(normalizedAmount, task.amountMaxPerOperation) > 0) {
    return fail("AMOUNT_OVER_LIMIT", `amount ${normalizedAmount} exceeds per-operation ceiling ${task.amountMaxPerOperation}`);
  }
  if (typeof destination !== "string" || destination.length === 0) {
    return fail("MALFORMED_INPUT", "destination must be a Pi address string");
  }
  if (task.destination !== "*" && destination !== task.destination) {
    return fail("DESTINATION_NOT_ALLOWED", `destination ${destination} is not allowed by this token`);
  }

  let spent;
  try {
    spent = sumAmounts([spentToday, normalizedAmount]);
  } catch (e) {
    return fail("MALFORMED_INPUT", `spentToday: ${e.message}`);
  }
  if (comparePiAmounts(spent, task.amountMaxPerDay) > 0) {
    return fail("DAILY_LIMIT_EXCEEDED", `spent today ${spent} would exceed the daily ceiling ${task.amountMaxPerDay}`);
  }

  const shapeError = validateMeasurementShape(measurement);
  if (shapeError) return fail("MALFORMED_INPUT", shapeError);
  if (typeof sensorSignature !== "string" || !HEX128_RE.test(sensorSignature)) {
    return fail("MALFORMED_INPUT", "sensorSignature must be 64 bytes of lowercase hex");
  }
  const core = measurementCore(task, measurement);
  if (!(signatureVerifier || verifySignatureHex)(task.sensorPublicKeyHex, utf8Bytes(canonicalJson(core)), sensorSignature)) {
    return fail("SENSOR_SIGNATURE_INVALID", "measurement was not signed by the token's sensor key");
  }

  const memo = `rpg:${task.robotId}:${task.operation}`;
  if (new TextEncoder().encode(memo).length > MEMO_MAX_BYTES) {
    return fail("MALFORMED_INPUT", `memo ${memo} exceeds ${MEMO_MAX_BYTES} UTF-8 bytes`);
  }
  const effectivePaymentId =
    paymentId ??
    `rpg_${digestHex(GUARD_DOMAIN, {
      task: digestHex(TASK_DOMAIN, task),
      measurement: measurementDigest(task, measurement),
      amount: normalizedAmount,
    }).slice(0, 32)}`;

  let intent;
  let policy;
  try {
    intent = createPaymentIntent({
      network: task.network,
      paymentId: effectivePaymentId,
      amount: normalizedAmount,
      destination,
      memo,
    });
    policy = createPaymentPolicy({
      amountMax: normalizedAmount,
      destination: task.destination === "*" ? "*" : task.destination,
      maxTtlSeconds: String(ttlSeconds),
    });
  } catch (e) {
    return fail("MALFORMED_INPUT", e.message);
  }

  const issued = issueReceipt({ network: task.network, intent, policy, issuer, nowSeconds, ttlSeconds, signatureVerifier });
  if (!issued.ok) return fail(issued.code, issued.error);

  const authorization = {
    v: GUARD_VERSION,
    kind: "AUTHORIZATION",
    robotId: task.robotId,
    operation: task.operation,
    amount: normalizedAmount,
    amountStroops: Number(piAmountToStroops(normalizedAmount)),
    destination,
    task,
    measurement: { ...measurement },
    measurementDigest: measurementDigest(task, measurement),
    intent,
    receipt: issued.receipt,
    receiptId: receiptId(issued.receipt),
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + ttlSeconds,
  };
  return {
    ok: true,
    code: null,
    error: null,
    authorization,
    receipt: issued.receipt,
    task,
    spentTodayAfter: spent,
    executionProof: "NOT_INCLUDED",
  };
}

/**
 * Verify one authorization envelope offline.
 *
 * @returns {{decision:"PASS"|"BLOCK", code:string|null, reasons:Array, checks:Array, executionProof:string}}
 */
export function verifyAuthorization({ authorization, issuerPublicKeys, nowSeconds, signatureVerifier } = {}) {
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
    executionProof: "NOT_INCLUDED",
  });

  if (!isPlainObject(authorization) || authorization.v !== GUARD_VERSION || authorization.kind !== "AUTHORIZATION") {
    add("MALFORMED_INPUT", false, "authorization envelope is missing or has the wrong version");
    return finish();
  }

  let task;
  try {
    task = normalizeRobotTask(authorization.task);
  } catch (e) {
    add("MALFORMED_TASK", false, e.message);
    return finish();
  }

  let intent;
  try {
    intent = createPaymentIntent(authorization.intent);
  } catch (e) {
    add("MALFORMED_INPUT", false, `intent: ${e.message}`);
    return finish();
  }

  const result = verifyReceipt({
    receipt: authorization.receipt,
    context: { network: task.network, intent },
    issuerPublicKeys,
    nowSeconds,
    signatureVerifier,
  });
  for (const check of result.checks ?? []) add(check.id, check.ok, check.detail);
  if (result.decision !== "PASS") {
    reasons.push({ code: result.code ?? "VERIFIER_ERROR", message: "underlying PIAR/1 receipt did not verify" });
  }

  let withinCeiling = false;
  try {
    withinCeiling = comparePiAmounts(authorization.amount, task.amountMaxPerOperation) <= 0;
  } catch {
    withinCeiling = false; // a malformed amount is a refusal, never a throw
  }
  add("AMOUNT_WITHIN_CEILING", withinCeiling,
    `${authorization.amount} <= ${task.amountMaxPerOperation}`);
  add("OPERATION_MATCH", authorization.operation === task.operation, authorization.operation);
  add("DESTINATION_ALLOWED", task.destination === "*" || authorization.destination === task.destination, authorization.destination);
  add("INTENT_AMOUNT_MATCH", authorization.intent?.amount === authorization.amount, authorization.intent?.amount);
  add("RECEIPT_ID_MATCH", authorization.receiptId === receiptId(authorization.receipt), authorization.receiptId);
  add("MEASUREMENT_DIGEST_MATCH",
    authorization.measurementDigest === measurementDigest(task, authorization.measurement),
    authorization.measurementDigest);

  return finish();
}

/**
 * Audit a list of authorizations: every one must verify PASS, and the total
 * must stay within the task's daily ceiling (re-derived from the envelopes).
 *
 * @returns {{decision:"PASS"|"BLOCK", code:string|null, total:string, count:number, reasons:Array}}
 */
export function auditChain({ authorizations, issuerPublicKeys, nowSeconds, signatureVerifier } = {}) {
  const reasons = [];
  if (!Array.isArray(authorizations)) {
    return { decision: "BLOCK", code: "MALFORMED_INPUT", total: "0", count: 0,
      reasons: [{ code: "MALFORMED_INPUT", message: "authorizations must be an array" }] };
  }
  const amounts = [];
  let ceiling = null;
  for (const authorization of authorizations) {
    const result = verifyAuthorization({ authorization, issuerPublicKeys, nowSeconds, signatureVerifier });
    if (result.decision !== "PASS") {
      reasons.push({ code: result.code, message: `authorization ${authorization?.receiptId ?? "unknown"}: ${result.reasons[0]?.message ?? result.code}` });
    }
    try {
      amounts.push(normalizePiAmount(authorization.amount));
      const task = normalizeRobotTask(authorization.task);
      if (ceiling === null) ceiling = task.amountMaxPerDay;
    } catch {
      reasons.push({ code: "MALFORMED_INPUT", message: "authorization with an invalid amount or task" });
    }
  }
  const total = amounts.length ? sumAmounts(amounts) : "0";
  if (ceiling !== null && comparePiAmounts(total, ceiling) > 0) {
    reasons.push({ code: "DAILY_LIMIT_EXCEEDED", message: `total ${total} exceeds daily ceiling ${ceiling}` });
  }
  return {
    decision: reasons.length ? "BLOCK" : "PASS",
    code: reasons.length ? reasons[0].code : null,
    total,
    count: authorizations.length,
    reasons,
  };
}
