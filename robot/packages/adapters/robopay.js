/**
 * RoboPay dispatch gate — payment authorization before robot action.
 *
 * This is the code-side seam for the RoboPay tunnel (which runs beside
 * ROS2 on robot hardware and is NOT reproduced here): a task dispatch
 * payload may be built only from a guard authorization that verifies
 * PASS right now. Anything else — expired, tampered, wrong issuer,
 * mismatched amount/destination — refuses to build a dispatch, so the
 * tunnel has nothing to act on. The robot controller still owns motion
 * safety; this gate owns the money side: no verified authorization,
 * no dispatch. `executionProof` stays "NOT_INCLUDED" — dispatching a
 * task is not proof it was executed (completion receipts prove that).
 */

import { createPublicKey, verify as cryptoVerify } from "node:crypto";

import { canonicalJson } from "../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../piar1/packages/core/src/sha256.js";
import { verifyAuthorization } from "../core/src/robot-guard.js";

export const ROBOPAY_DISPATCH_VERSION = "ROBOPAY/1";
export const ROBOPAY_DISPATCH_KIND = "TASK_DISPATCH";
export const ROBOPAY_DISPATCH_FIELDS = Object.freeze([
  "v",
  "kind",
  "robotId",
  "operation",
  "amountPi",
  "destination",
  "authorizationDigest",
  "receiptId",
  "issuedAt",
  "expiresAt",
  "provenance",
  "safety",
]);

const SAFETY = Object.freeze({
  gate: "PAYMENT_AUTHORIZED_BEFORE_DISPATCH",
  executionProof: "NOT_INCLUDED",
  controllerOwnsSafety: true,
});

/**
 * Build a RoboPay task dispatch from a verified authorization.
 * Fail-closed: any verification failure returns ok:false and no dispatch.
 */
export function buildRoboPayDispatch({ authorization, provenance = null, issuerPublicKeys, nowSeconds } = {}) {
  const failResult = (code, error, checks = []) => ({ ok: false, code, error, checks, dispatch: null });
  const verified = verifyAuthorization({ authorization, issuerPublicKeys, nowSeconds });
  if (verified.decision !== "PASS") {
    return failResult(verified.code || "BLOCK", `authorization did not verify: ${verified.reasons[0]?.message ?? verified.code}`, verified.checks);
  }
  return {
    ok: true,
    code: null,
    error: null,
    checks: verified.checks,
    dispatch: {
      v: ROBOPAY_DISPATCH_VERSION,
      kind: ROBOPAY_DISPATCH_KIND,
      robotId: authorization.robotId,
      operation: authorization.operation,
      amountPi: authorization.amount,
      destination: authorization.destination,
      authorizationDigest: authorization.receipt.digest,
      receiptId: authorization.receiptId,
      issuedAt: authorization.issuedAt,
      expiresAt: authorization.expiresAt,
      provenance: provenance
        ? { source: provenance.source ?? null, offerId: provenance.offerId ?? null, unitId: provenance.unitId ?? null }
        : null,
      safety: { ...SAFETY },
    },
  };
}

/**
 * Re-verify a dispatch against its authorization before acting on it.
 * Structured fail-closed result; never throws on malformed input.
 */
export function verifyRoboPayDispatch({ dispatch, authorization, issuerPublicKeys, nowSeconds } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  if (!dispatch || typeof dispatch !== "object" || Array.isArray(dispatch)) {
    add("MALFORMED_INPUT", false, "dispatch is required");
    return finish();
  }
  const keys = Object.keys(dispatch).sort();
  const expected = [...ROBOPAY_DISPATCH_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((f) => !keys.includes(f))) {
    add("MALFORMED_INPUT", false, `dispatch must contain exactly: ${ROBOPAY_DISPATCH_FIELDS.join(", ")}`);
    return finish();
  }
  if (dispatch.v !== ROBOPAY_DISPATCH_VERSION || dispatch.kind !== ROBOPAY_DISPATCH_KIND) {
    add("MALFORMED_INPUT", false, "wrong dispatch version or kind");
    return finish();
  }
  const verified = verifyAuthorization({ authorization, issuerPublicKeys, nowSeconds });
  add("AUTHORIZATION_VALID", verified.decision === "PASS", "underlying authorization verifies");
  if (verified.decision === "PASS") {
    add("DIGEST_MATCH", dispatch.authorizationDigest === authorization.receipt.digest, "dispatch binds this authorization");
    add("RECEIPT_MATCH", dispatch.receiptId === authorization.receiptId, "receipt id matches");
    add("ROBOT_MATCH", dispatch.robotId === authorization.robotId, "robot id matches");
    add("OPERATION_MATCH", dispatch.operation === authorization.operation, "operation matches");
    add("AMOUNT_MATCH", dispatch.amountPi === authorization.amount, "amount matches");
    add("DESTINATION_MATCH", dispatch.destination === authorization.destination, "destination matches");
  }
  const safety = dispatch.safety ?? {};
  add(
    "SAFETY_GATE",
    safety.gate === SAFETY.gate && safety.executionProof === SAFETY.executionProof && safety.controllerOwnsSafety === true,
    "safety gate fields are the required constants",
  );
  return finish();
}

/* ---------------------------------------------------------- tunnel ack loop
 *
 * Dispatch is not delivery. Before a completion can be accepted, the
 * robot side acknowledges receipt of the exact dispatch payload with an
 * Ed25519 signature from the robot/sensor key bound to the task. The
 * pipeline treats a missing, forged, stale, or mismatched ack as BLOCK:
 * no ack, no completion, no release. (The live tunnel transport that
 * carries the ack remains external hardware/systems code; this is the
 * signed contract around it.)
 */

export const ROBOPAY_ACK_KIND = "TASK_ACK";
export const ROBOPAY_ACK_FIELDS = Object.freeze([
  "v",
  "kind",
  "dispatchDigest",
  "robotId",
  "receivedAt",
  "digest",
  "signature",
]);

export const DEFAULT_ACK_MAX_AGE_SECONDS = 300;

function ackCore(input) {
  return {
    v: ROBOPAY_DISPATCH_VERSION,
    kind: ROBOPAY_ACK_KIND,
    dispatchDigest: input.dispatchDigest,
    robotId: input.robotId,
    receivedAt: input.receivedAt,
  };
}

/** Robot side: sign an acknowledgement for a dispatch payload. */
export function signRoboPayAck({ dispatch, robotIssuer, receivedAt } = {}) {
  const failResult = (code, error) => ({ ok: false, code, error, ack: null });
  if (!dispatch || dispatch.kind !== ROBOPAY_DISPATCH_KIND) {
    return failResult("MALFORMED_INPUT", "a RoboPay dispatch payload is required");
  }
  if (!robotIssuer || typeof robotIssuer.sign !== "function" || typeof robotIssuer.publicKeyHex !== "string") {
    return failResult("MALFORMED_INPUT", "robotIssuer must be { publicKeyHex, sign(bytes) }");
  }
  if (!Number.isSafeInteger(receivedAt) || receivedAt < 0) {
    return failResult("MALFORMED_INPUT", "receivedAt must be a non-negative safe integer");
  }
  const core = ackCore({
    dispatchDigest: sha256Hex(canonicalJson(dispatch)),
    robotId: dispatch.robotId,
    receivedAt,
  });
  let signature;
  try {
    signature = robotIssuer.sign(utf8Bytes(canonicalJson(core)));
  } catch (e) {
    return failResult("SIGN_FAILED", e.message);
  }
  const signatureHex = Buffer.isBuffer(signature) || signature instanceof Uint8Array
    ? Buffer.from(signature).toString("hex")
    : signature;
  if (typeof signatureHex !== "string" || !/^[0-9a-f]{128}$/.test(signatureHex)) {
    return failResult("SIGN_FAILED", "robotIssuer.sign must return 64 bytes of lowercase hex");
  }
  return { ok: true, code: null, error: null, ack: { ...core, digest: sha256Hex(canonicalJson(core)), signature: signatureHex } };
}

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function ed25519VerifyHex(publicKeyHex, messageBytes, signatureHex) {
  try {
    const key = createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(publicKeyHex, "hex")]),
      format: "der",
      type: "spki",
    });
    return cryptoVerify(null, Buffer.from(messageBytes), key, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

/**
 * Verify a tunnel acknowledgement against the dispatch it claims to
 * receive: exact shape, core digest, robot signature (pinned key),
 * dispatch-digest binding, robot id, and freshness window
 * (receivedAt >= dispatch.issuedAt, not from the future beyond skew,
 * and not older than maxAgeSeconds at nowSeconds). Fail-closed.
 */
export function verifyRoboPayAck({ ack, dispatch, robotPublicKeyHex, nowSeconds, maxAgeSeconds = DEFAULT_ACK_MAX_AGE_SECONDS } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  if (!ack || typeof ack !== "object" || Array.isArray(ack)) {
    add("MALFORMED_INPUT", false, "ack is required");
    return finish();
  }
  const keys = Object.keys(ack).sort();
  const expected = [...ROBOPAY_ACK_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((f) => !keys.includes(f))) {
    add("MALFORMED_INPUT", false, `ack must contain exactly: ${ROBOPAY_ACK_FIELDS.join(", ")}`);
    return finish();
  }
  if (ack.v !== ROBOPAY_DISPATCH_VERSION || ack.kind !== ROBOPAY_ACK_KIND) {
    add("MALFORMED_INPUT", false, "wrong ack version or kind");
    return finish();
  }
  const core = ackCore(ack);
  add("DIGEST_MATCH", sha256Hex(canonicalJson(core)) === ack.digest, "ack core digest");

  const pinned = typeof robotPublicKeyHex === "string" && /^[0-9a-f]{64}$/.test(robotPublicKeyHex.toLowerCase())
    ? robotPublicKeyHex.toLowerCase()
    : null;
  add("ROBOT_KEY_PINNED", Boolean(pinned), "a pinned robot public key was supplied");
  const signatureOk = Boolean(pinned)
    && typeof ack.signature === "string"
    && /^[0-9a-f]{128}$/.test(ack.signature)
    && ed25519VerifyHex(pinned, utf8Bytes(canonicalJson(core)), ack.signature);
  add("SIGNATURE_VALID", signatureOk, "ack signed by the pinned robot key");

  const dispatchOkShape = dispatch && dispatch.kind === ROBOPAY_DISPATCH_KIND;
  add(
    "DISPATCH_DIGEST_MATCH",
    Boolean(dispatchOkShape) && ack.dispatchDigest === sha256Hex(canonicalJson(dispatch)),
    "ack binds this exact dispatch payload",
  );
  add("ROBOT_MATCH", Boolean(dispatchOkShape) && ack.robotId === dispatch.robotId, "robot id matches the dispatch");

  const fresh = Number.isSafeInteger(nowSeconds)
    && Number.isSafeInteger(ack.receivedAt)
    && Boolean(dispatchOkShape)
    && ack.receivedAt >= dispatch.issuedAt
    && ack.receivedAt <= nowSeconds + 30
    && nowSeconds - ack.receivedAt <= maxAgeSeconds;
  add("ACK_FRESH", fresh, "ack receivedAt is inside the dispatch freshness window");

  return finish();
}

/* ------------------------------------------------------ HTTP tunnel client
 *
 * The live tunnel beside ROS2 is external systems code; this is our
 * client side of the contract: POST the dispatch JSON to the tunnel
 * endpoint, expect an enveloped signed ack back ({ ack }), and hand
 * that ack to verifyRoboPayAck. Transport failures are typed errors
 * (TUNNEL_UNREACHABLE / TUNNEL_HTTP_ERROR / MALFORMED_ACK_RESPONSE) —
 * the pipeline turns any of them into a BLOCK before completion.
 */

function tunnelError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Create a tunnel object for runFabricRoboticsPipeline / direct use.
 *
 * @param {object} args
 * @param {string} args.baseUrl tunnel base URL (trailing slash ok)
 * @param {string} [args.path="/dispatch"] dispatch endpoint path
 * @param {string} args.robotPublicKeyHex pinned robot Ed25519 key (hex)
 * @param {Function} [args.fetchImpl] injectable fetch (tests/simulators)
 * @param {object} [args.headers] extra request headers (e.g. auth)
 */
export function createHttpRoboPayTunnel({ baseUrl, path = "/dispatch", robotPublicKeyHex, fetchImpl = fetch, headers = {} } = {}) {
  if (typeof baseUrl !== "string" || !baseUrl) {
    throw tunnelError("MALFORMED_INPUT", "createHttpRoboPayTunnel requires a baseUrl");
  }
  if (typeof robotPublicKeyHex !== "string" || !/^[0-9a-f]{64}$/.test(robotPublicKeyHex.toLowerCase())) {
    throw tunnelError("MALFORMED_INPUT", "createHttpRoboPayTunnel requires a pinned robotPublicKeyHex");
  }
  const url = `${baseUrl.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;

  return {
    robotPublicKeyHex: robotPublicKeyHex.toLowerCase(),
    url,
    async acknowledge(dispatch) {
      let res;
      try {
        res = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: canonicalJson(dispatch),
        });
      } catch (e) {
        throw tunnelError("TUNNEL_UNREACHABLE", `tunnel request failed: ${e.message}`);
      }
      const status = typeof res?.status === "number" ? res.status : 0;
      const ok = typeof res?.ok === "boolean" ? res.ok : status >= 200 && status < 300;
      if (!ok) throw tunnelError("TUNNEL_HTTP_ERROR", `tunnel answered HTTP ${status}`);
      let payload;
      try {
        payload = await res.json();
      } catch {
        throw tunnelError("MALFORMED_ACK_RESPONSE", "tunnel response is not JSON");
      }
      const ack = payload?.ack ?? payload;
      if (!ack || typeof ack !== "object" || ack.kind !== ROBOPAY_ACK_KIND) {
        throw tunnelError("MALFORMED_ACK_RESPONSE", "tunnel response carries no TASK_ACK object");
      }
      return ack;
    },
  };
}
