/* Pi Wallet / Browser DApp guard — browser twin of the SDK policy check.
 *
 * Evaluates a local firewall policy over a PIAR/1 payment intent BEFORE
 * the DApp asks the wallet to sign. Fail-closed: malformed intent,
 * invalid policy, over-cap amount, unpinned destination, network
 * mismatch, or over-long memo all BLOCK_SIGN and `guardCreatePayment`
 * will not invoke the wallet callback. Pure local logic (no network, no
 * keys); pair with the server-side authorization for the full gate.
 *
 * The reason/shape codes mirror sdk/src/index.js
 * evaluateWalletSignPolicy; sdk tests import this module and assert the
 * two implementations agree on shared fixtures.
 */

const INTENT_FIELDS = ["v", "network", "paymentId", "amount", "asset", "destination", "memo"];
const AMOUNT_RE = /^(0|[1-9]\d*)(\.\d{1,7})?$/;
const PAYMENT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const PI_ADDRESS_RE = /^G[A-Z2-7]{55}$/;

function toStroops(amount) {
  if (typeof amount !== "string" || !AMOUNT_RE.test(amount)) return null;
  const [whole, fraction = ""] = amount.split(".");
  return BigInt(whole) * 10000000n + BigInt((fraction + "0000000").slice(0, 7) || "0");
}

function validateIntentShape(intent) {
  if (!intent || typeof intent !== "object" || Array.isArray(intent)) return "intent must be a plain object";
  const keys = Object.keys(intent).sort();
  const expected = [...INTENT_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((f) => !keys.includes(f))) return "intent field set is not the exact PIAR/1 set";
  if (intent.v !== "PIAR/1") return "unsupported intent version";
  if (intent.asset !== "PI") return "asset must be PI";
  if (typeof intent.network !== "string" || !intent.network) return "network missing";
  if (typeof intent.paymentId !== "string" || !PAYMENT_ID_RE.test(intent.paymentId)) return "paymentId invalid";
  if (toStroops(intent.amount) === null || toStroops(intent.amount) <= 0n) return "amount invalid";
  if (typeof intent.destination !== "string" || !PI_ADDRESS_RE.test(intent.destination)) return "destination invalid";
  if (typeof intent.memo !== "string" || intent.memo.length > 512) return "memo invalid";
  return null;
}

export function evaluateWalletSignPolicy({ intent, policy } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK_SIGN" : "ALLOW_SIGN", code: reasons.length ? reasons[0].code : null, reasons, checks });

  let policyMaxStroops = null;
  let policyValid = true;
  try {
    if (!policy || typeof policy !== "object" || Array.isArray(policy)) policyValid = false;
    else {
      if (policy.maxAmountPi !== undefined) {
        policyMaxStroops = toStroops(policy.maxAmountPi);
        if (policyMaxStroops === null) policyValid = false;
      }
      if (policy.network !== undefined && typeof policy.network !== "string") policyValid = false;
      if (policy.allowedDestinations !== undefined
        && (!Array.isArray(policy.allowedDestinations) || policy.allowedDestinations.some((d) => typeof d !== "string"))) policyValid = false;
      if (policy.maxMemoLength !== undefined && (!Number.isSafeInteger(policy.maxMemoLength) || policy.maxMemoLength < 0)) policyValid = false;
    }
  } catch {
    policyValid = false;
  }
  add("POLICY_VALID", policyValid, "policy shape and amounts are usable");
  if (!policyValid) return finish();

  const shapeError = validateIntentShape(intent);
  add("INTENT_VALID", !shapeError, shapeError || "intent has the exact PIAR/1 field set and valid values");
  if (shapeError) return finish();

  if (policy.network !== undefined) {
    add("NETWORK_MATCH", intent.network === policy.network, `intent network ${intent.network} matches policy`);
  }
  if (policyMaxStroops !== null) {
    add(
      "AMOUNT_WITHIN_POLICY",
      toStroops(intent.amount) <= policyMaxStroops,
      `amount ${intent.amount} PI within policy cap ${policy.maxAmountPi} PI`,
    );
  }
  add(
    "DESTINATION_PINNED",
    Array.isArray(policy.allowedDestinations) && policy.allowedDestinations.includes(intent.destination),
    "destination is pinned by policy",
  );
  if (policy.maxMemoLength !== undefined) {
    add("MEMO_WITHIN_LIMIT", (intent.memo ?? "").length <= policy.maxMemoLength, "memo within policy limit");
  }
  return finish();
}

/**
 * Gate a wallet sign/createPayment call behind the policy check.
 * `createPayment` is invoked only on ALLOW_SIGN; on BLOCK_SIGN it is
 * never called and the structured decision is returned instead.
 */
export function guardCreatePayment({ intent, policy, createPayment } = {}) {
  const decision = evaluateWalletSignPolicy({ intent, policy });
  if (decision.decision !== "ALLOW_SIGN") {
    return { allowed: false, decision, result: null };
  }
  if (typeof createPayment !== "function") {
    return { allowed: false, decision: { ...decision, decision: "BLOCK_SIGN", code: "MALFORMED_INPUT" }, result: null };
  }
  return { allowed: true, decision, result: createPayment() };
}

if (typeof window !== "undefined") {
  window.CGWalletGuard = { evaluateWalletSignPolicy, guardCreatePayment };
}
