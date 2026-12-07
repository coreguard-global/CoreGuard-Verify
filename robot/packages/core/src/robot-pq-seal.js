/**
 * Robot Payment Guard — seal an authorization to a robot's hybrid key.
 *
 * The authorization envelope itself is unchanged and still verified by
 * robot-guard.js exactly as before. This sidecar only protects it in
 * transit/at rest: canonical authorization JSON sealed with
 * ML-KEM-768 + X25519 -> AES-256-GCM (pq/src/seal.js), confidential
 * against harvest-now-decrypt-later attackers and tamper-evident.
 *
 * The robot opens the seal with its hybrid private key, then runs the
 * normal verifyAuthorization over the recovered envelope. A wrong key or
 * a tampered seal fails closed (`UNSEAL_FAILED`) — there is no plaintext
 * fallback and no oracle distinguishing the failure cause.
 */

import { canonicalJson } from "../../../../piar1/packages/core/src/canonical.js";
import { openHybridSeal, sealHybrid } from "../../../../pq/src/seal.js";

export const PQ_SEAL_VERSION = "RPG/1";
export const PQ_SEAL_KIND = "PQ_SEALED_AUTHORIZATION";

const failResult = (code, error, extra = {}) => ({ ok: false, code, error, ...extra });

/** Seal a guard authorization envelope for its robot recipient. */
export function sealAuthorization({ authorization, recipientPublic } = {}) {
  if (!authorization || typeof authorization !== "object" || Array.isArray(authorization)) {
    return failResult("MALFORMED_INPUT", "a guard authorization envelope is required", { seal: null });
  }
  try {
    const seal = sealHybrid({ plaintext: canonicalJson(authorization), recipientPublic });
    return { ok: true, code: null, error: null, seal: { v: PQ_SEAL_VERSION, kind: PQ_SEAL_KIND, seal } };
  } catch (e) {
    return failResult(e.code || "MALFORMED_INPUT", e.message, { seal: null });
  }
}

/** Open a sealed authorization; returns the recovered envelope object. */
export function openAuthorization({ sealed, recipientPrivate, recipientPublic } = {}) {
  if (!sealed || sealed.v !== PQ_SEAL_VERSION || sealed.kind !== PQ_SEAL_KIND || !sealed.seal) {
    return failResult("MALFORMED_INPUT", "a PQ_SEALED_AUTHORIZATION wrapper is required", { authorization: null });
  }
  try {
    const plaintext = openHybridSeal({ envelope: sealed.seal, recipientPrivate, recipientPublic });
    const authorization = JSON.parse(plaintext.toString("utf8"));
    return { ok: true, code: null, error: null, authorization };
  } catch (e) {
    return failResult(e.code || "UNSEAL_FAILED", e.message, { authorization: null });
  }
}
