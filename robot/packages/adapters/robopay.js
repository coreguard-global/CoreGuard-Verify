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
