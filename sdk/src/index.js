/**
 * CoreGuard Verify SDK — for Pi ecosystem apps.
 *
 * The one job this SDK does: before your app settles a Pi payment, replay
 * the CoreGuard authorization deterministically and fail closed.
 *
 *   import { verifyPiTransaction } from "coreguard-verify-sdk";
 *
 *   const result = verifyPiTransaction({
 *     receipt,                       // PIAR/1 receipt object from CoreGuard
 *     issuerPublicKeys: [ISSUER],    // pinned CoreGuard issuer key(s)
 *     nowSeconds: Math.floor(Date.now() / 1000),
 *   });
 *   if (result.decision !== "PASS") return refuse(result); // never settle
 *
 * Honesty rules baked into the result shape:
 *   - `PASS` means the authorization is authentic and within policy.
 *     It does NOT mean funds moved: `executionProof` stays
 *     "NOT_INCLUDED" (see docs in the main repo). Execution is proven by
 *     completion/read-back evidence, not by this check.
 *   - Anything malformed, expired, unpinned, or tampered is `BLOCK`.
 *     There is no "probably fine" outcome and no exception-as-pass.
 *
 * Zero dependencies. The verifier is the PIAR/1 core in this repository
 * (piar1/packages/core), which is browser-safe.
 */

import { verifyReceipt } from "../../piar1/packages/core/src/receipt.js";
import { canonicalJson } from "../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../piar1/packages/core/src/sha256.js";

export {
  createPaymentIntent,
  normalizePiAmount,
  piAmountToStroops,
  isPiAddress,
} from "../../piar1/packages/core/src/intent.js";
export { createPaymentPolicy } from "../../piar1/packages/core/src/policy.js";
export { verifyReceipt, issueReceipt } from "../../piar1/packages/core/src/receipt.js";

export const SDK_VERSION = "1.0.0";

/**
 * Verify a Pi transaction authorization (PIAR/1 receipt) before settlement.
 *
 * @param {object} args
 * @param {object} args.receipt PIAR/1 receipt object
 * @param {string[]} args.issuerPublicKeys pinned CoreGuard issuer Ed25519 keys (hex)
 * @param {number} args.nowSeconds current time, seconds
 * @param {object} [args.context] { network, intent } binding context
 * @param {object} [args.expectedPolicy] policy the receipt must satisfy
 * @returns {object} PIAR result plus `settlementAdvice`:
 *   PASS   -> "AUTHORIZATION_VALID__EXECUTION_NOT_PROVEN"
 *   BLOCK  -> "REFUSE_SETTLEMENT"
 */
export function verifyPiTransaction(args = {}) {
  const result = verifyReceipt(args);
  return {
    ...result,
    settlementAdvice: result.decision === "PASS"
      ? "AUTHORIZATION_VALID__EXECUTION_NOT_PROVEN"
      : "REFUSE_SETTLEMENT",
  };
}

/** Alias with the receipt-first naming apps reach for. */
export const verifyPiReceipt = verifyPiTransaction;

/**
 * Deterministic replay: run the exact same verification twice with the
 * same inputs (including a fixed `nowSeconds`) and prove both runs agree
 * bit-for-bit on decision and checks.
 *
 * This is the pre-settlement replay judges and auditors ask about: the
 * authorization decision is a pure function of (receipt, pinned keys,
 * time), so replaying it anywhere, any time later, must reproduce the
 * decision exactly — or something changed and settlement must refuse.
 *
 * @returns {{decision: string, deterministic: boolean, replayDigestHex: string, first: object, second: object}}
 */
export function replayPiVerification(args = {}) {
  const first = verifyPiTransaction(args);
  const second = verifyPiTransaction(args);
  const summarize = (r) => canonicalJson({
    decision: r.decision,
    code: r.code,
    checks: (r.checks ?? []).map((c) => [c.id, Boolean(c.ok)]),
    reasons: (r.reasons ?? []).map((x) => x.code),
  });
  const firstDigest = sha256Hex(summarize(first));
  const secondDigest = sha256Hex(summarize(second));
  return {
    decision: first.decision,
    deterministic: firstDigest === secondDigest && first.decision === second.decision,
    replayDigestHex: firstDigest,
    first,
    second,
  };
}
