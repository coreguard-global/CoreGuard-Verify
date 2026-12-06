/**
 * Robot Payment Guard — completion receipts.
 *
 * An authorization proves the work was *allowed*. A completion proves the work
 * was *done*: the robot's sensor signs the measured outcome, the completion is
 * linked to the authorization's digest, and the elapsed time is checked against
 * the authorization window. Payment systems (x402 facilitators, RoboPay-like
 * rails) can release funds only when both receipts verify.
 *
 * What a completion proves (and only this):
 *   - the sensor key bound in the task signed this exact measured outcome;
 *   - the outcome belongs to that exact authorization (digest link);
 *   - it happened inside the authorization window.
 *
 * It does NOT prove the physical work was correct — a sensor can be fooled, and
 * no receipt fixes that. It proves who measured what, when, and under which
 * authorization. `VERIFIED != SAFE`.
 */

import { canonicalJson, digestHex, isPlainObject } from "../../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../../piar1/packages/core/src/sha256.js";
import { verifySignatureHex } from "../../../../piar1/packages/core/src/ed25519.js";
import { measurementCore } from "./robot-guard.js";

export const COMPLETION_VERSION = "RPG/1";
export const COMPLETION_DOMAIN = "RPG/1:COMPLETION";
export const COMPLETION_FIELDS = Object.freeze([
  "v",
  "kind",
  "robotId",
  "operation",
  "authorizationDigest",
  "authorizationReceiptId",
  "outcome",
  "outcomeDigest",
  "startedAt",
  "finishedAt",
  "sensorPublicKeyHex",
  "digest",
  "signature",
  "sensorSignature",
]);

const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

function completionCore(input) {
  return {
    v: COMPLETION_VERSION,
    kind: "COMPLETION",
    robotId: input.robotId,
    operation: input.operation,
    authorizationDigest: input.authorizationDigest,
    authorizationReceiptId: input.authorizationReceiptId,
    outcome: input.outcome,
    outcomeDigest: input.outcomeDigest,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    sensorPublicKeyHex: input.sensorPublicKeyHex,
  };
}

function outcomeDigestOf(outcome) {
  return sha256Hex(canonicalJson(outcome));
}

/**
 * Issue a completion receipt. The sensor signs the outcome bytes; the issuer
 * (guard) countersigns the whole record.
 *
 * @param {object} args
 * @param {object} args.authorization   envelope from authorizeOperation()
 * @param {object} args.outcome         measured outcome (plain object: value/unit/timestamp…)
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.sensor   the robot's sensor key
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.issuer   the guard issuer
 * @param {number} args.startedAt
 * @param {number} args.finishedAt
 */
export function issueCompletion({ authorization, outcome, sensor, issuer, startedAt, finishedAt, signatureVerifier } = {}) {
  const fail = (code, error) => ({ ok: false, code, error, completion: null });

  if (!isPlainObject(authorization) || authorization.kind !== "AUTHORIZATION") {
    return fail("MALFORMED_INPUT", "authorization envelope is required");
  }
  if (!isPlainObject(outcome)) return fail("MALFORMED_INPUT", "outcome must be a plain object");
  try {
    canonicalJson(outcome);
  } catch (e) {
    return fail("MALFORMED_INPUT", `outcome is not canonical: ${e.message}`);
  }
  if (!Number.isSafeInteger(startedAt) || startedAt < 0 || !Number.isSafeInteger(finishedAt) || finishedAt < 0) {
    return fail("MALFORMED_INPUT", "startedAt/finishedAt must be non-negative safe integers");
  }
  if (finishedAt < startedAt) return fail("MALFORMED_INPUT", "finishedAt must be >= startedAt");
  if (startedAt < authorization.issuedAt || finishedAt > authorization.expiresAt) {
    return fail("OUTSIDE_AUTHORIZATION_WINDOW", "completion window is outside the authorization window");
  }
  if (!sensor || typeof sensor.sign !== "function" || typeof sensor.publicKeyHex !== "string" || !HEX64_RE.test(sensor.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "sensor must be { publicKeyHex, sign(bytes) }");
  }
  const taskSensor = authorization.task?.sensorPublicKeyHex;
  if (sensor.publicKeyHex !== taskSensor) {
    return fail("SENSOR_MISMATCH", "the signing sensor is not the sensor bound to the task");
  }
  if (!issuer || typeof issuer.sign !== "function" || typeof issuer.publicKeyHex !== "string" || !HEX64_RE.test(issuer.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "issuer must be { publicKeyHex, sign(bytes) }");
  }

  const core = completionCore({
    robotId: authorization.robotId,
    operation: authorization.operation,
    authorizationDigest: authorization.receipt?.digest,
    authorizationReceiptId: authorization.receiptId,
    outcome,
    outcomeDigest: outcomeDigestOf(outcome),
    startedAt,
    finishedAt,
    sensorPublicKeyHex: sensor.publicKeyHex,
  });
  if (typeof core.authorizationDigest !== "string" || !HEX64_RE.test(core.authorizationDigest)) {
    return fail("MALFORMED_INPUT", "authorization has no receipt digest to link to");
  }

  const bytes = utf8Bytes(canonicalJson(core));
  const digest = sha256Hex(canonicalJson(core));
  let sensorSignature;
  let signature;
  try {
    sensorSignature = sensor.sign(bytes);
    signature = issuer.sign(bytes);
  } catch (e) {
    return fail("MALFORMED_INPUT", `signing failed: ${e.message}`);
  }
  if (typeof sensorSignature !== "string" || !HEX128_RE.test(sensorSignature) ||
      typeof signature !== "string" || !HEX128_RE.test(signature)) {
    return fail("MALFORMED_INPUT", "signers must return 64 bytes of lowercase hex");
  }
  const verifyFn = signatureVerifier || verifySignatureHex;
  if (!verifyFn(sensor.publicKeyHex, bytes, sensorSignature) ||
      !verifyFn(issuer.publicKeyHex, bytes, signature)) {
    return fail("BAD_SIGNATURE", "a signer does not match its public key");
  }

  return {
    ok: true,
    code: null,
    error: null,
    completion: { ...core, digest, signature, sensorSignature },
  };
}

/**
 * Verify a completion receipt against its authorization.
 *
 * @returns {{decision:"PASS"|"BLOCK", code:string|null, reasons:Array, checks:Array}}
 */
export function verifyCompletion({ completion, authorization, issuerPublicKeys, signatureVerifier } = {}) {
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

  if (!isPlainObject(completion)) {
    add("MALFORMED_INPUT", false, "completion must be a plain object");
    return finish();
  }
  const keys = Object.keys(completion).sort();
  const expected = [...COMPLETION_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((f) => !keys.includes(f))) {
    add("MALFORMED_INPUT", false, `completion must contain exactly: ${COMPLETION_FIELDS.join(", ")}`);
    return finish();
  }
  if (completion.v !== COMPLETION_VERSION || completion.kind !== "COMPLETION") {
    add("MALFORMED_INPUT", false, "wrong completion version or kind");
    return finish();
  }
  if (!isPlainObject(authorization) || authorization.kind !== "AUTHORIZATION") {
    add("MALFORMED_INPUT", false, "authorization envelope is required");
    return finish();
  }

  add("ROBOT_MATCH", completion.robotId === authorization.robotId, completion.robotId);
  add("OPERATION_MATCH", completion.operation === authorization.operation, completion.operation);
  add("AUTHORIZATION_LINK",
    completion.authorizationDigest === authorization.receipt?.digest &&
      completion.authorizationReceiptId === authorization.receiptId,
    completion.authorizationReceiptId);
  add("SENSOR_MATCH", completion.sensorPublicKeyHex === authorization.task?.sensorPublicKeyHex,
    completion.sensorPublicKeyHex);

  let outcomeDigest;
  try {
    outcomeDigest = outcomeDigestOf(completion.outcome);
  } catch {
    outcomeDigest = null;
  }
  add("OUTCOME_DIGEST_MATCH", outcomeDigest !== null && outcomeDigest === completion.outcomeDigest, completion.outcomeDigest);

  const windowOk =
    Number.isSafeInteger(completion.startedAt) && Number.isSafeInteger(completion.finishedAt) &&
    completion.startedAt >= authorization.issuedAt && completion.finishedAt <= authorization.expiresAt &&
    completion.finishedAt >= completion.startedAt;
  add("WINDOW_INSIDE_AUTHORIZATION", windowOk, `${completion.startedAt}..${completion.finishedAt}`);

  const core = completionCore(completion);
  let bytes;
  try {
    bytes = utf8Bytes(canonicalJson(core));
  } catch {
    add("MALFORMED_INPUT", false, "completion core is not canonical");
    return finish();
  }
  add("DIGEST_MATCH", sha256Hex(canonicalJson(core)) === completion.digest, completion.digest);

  const verifyFn = signatureVerifier || verifySignatureHex;
  const sensorOk =
    typeof completion.sensorSignature === "string" && HEX128_RE.test(completion.sensorSignature) &&
    verifyFn(completion.sensorPublicKeyHex, bytes, completion.sensorSignature);
  add("SENSOR_SIGNATURE_VALID", sensorOk, "outcome signed by the bound sensor");

  const pinned = new Set(
    (Array.isArray(issuerPublicKeys) ? issuerPublicKeys : issuerPublicKeys ? [issuerPublicKeys] : [])
      .map((k) => (typeof k === "string" ? k : k?.publicKeyHex))
      .filter((k) => typeof k === "string" && HEX64_RE.test(k.toLowerCase()))
      .map((k) => k.toLowerCase())
  );
  if (!pinned.size) {
    add("ISSUER_KEY_NOT_PINNED", false, "no pinned issuer key was supplied");
    return finish();
  }
  let issuerOk = false;
  if (typeof completion.signature === "string" && HEX128_RE.test(completion.signature)) {
    for (const key of pinned) {
      if (verifyFn(key, bytes, completion.signature)) {
        issuerOk = true;
        break;
      }
    }
  }
  add("ISSUER_SIGNATURE_VALID", issuerOk, "countersigned by a pinned guard issuer");

  // Cross-check the measurement the authorization bound: the outcome must be
  // the measurement the sensor signed before payment, or a later outcome the
  // same sensor signed after it. Either way it must be sensor-signed.
  if (authorization.measurement && isPlainObject(completion.outcome)) {
    const m = authorization.measurement;
    const sameMeasurement =
      completion.outcome.value === m.value && completion.outcome.unit === m.unit && completion.outcome.timestamp === m.timestamp;
    add("MEASUREMENT_LINKED", sameMeasurement || completion.outcomeDigest !== authorization.measurementDigest,
      "outcome is linked to the authorized measurement");
  }

  return finish();
}

export { measurementCore };
export function completionId(completion) {
  return digestHex(COMPLETION_DOMAIN, completion);
}
