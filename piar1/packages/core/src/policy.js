/**
 * PIAR/1 payment policy.
 *
 * A policy is a closed, deterministic guard rail set declared when the receipt
 * is issued and re-checked by every verifier. All values are strings: there is
 * no float, no undefined and no implicit default in a signed object.
 *
 * The policy engine is derived from CoreGuard's policy package (MIT, commit
 * e3046b8), reduced to the rules that are observable for a Pi payment. An
 * unknown rule, a missing field or an unparseable amount FAILS CLOSED.
 */

import { isPlainObject, digestHex, canonicalJson } from "./canonical.js";
import { isCanonicalUintString } from "./uint.js";
import {
  PI_ASSET,
  comparePiAmounts,
  isPiAddress,
  isPositivePiAmount,
  normalizePiAmount,
} from "./intent.js";

export const POLICY_VERSION = "PIAR/1";
export const POLICY_PURPOSE = "PAYMENT";
export const MAX_RECEIPT_TTL_SECONDS = 86_400;
export const DEFAULT_TTL_SECONDS = 600;

export const POLICY_FIELDS = Object.freeze([
  "v",
  "purpose",
  "asset",
  "amountMax",
  "destination",
  "maxTtlSeconds",
]);

export const PolicyResult = Object.freeze({ PASS: "PASS", FAIL: "FAIL" });

/**
 * @returns {{ok:boolean, policy:object|null, error:string|null}}
 */
export function normalizePolicy(policy) {
  if (!isPlainObject(policy)) return { ok: false, policy: null, error: "policy must be a plain object" };

  const keys = Object.keys(policy).sort();
  const expected = [...POLICY_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((f) => !keys.includes(f))) {
    const unknown = keys.filter((k) => !POLICY_FIELDS.includes(k));
    return {
      ok: false,
      policy: null,
      error: unknown.length
        ? `unknown policy fields: ${unknown.join(", ")}`
        : `missing policy fields: ${POLICY_FIELDS.filter((f) => !keys.includes(f)).join(", ")}`,
    };
  }

  if (policy.v !== POLICY_VERSION) return { ok: false, policy: null, error: `policy.v must be ${POLICY_VERSION}` };
  if (policy.purpose !== POLICY_PURPOSE) return { ok: false, policy: null, error: `policy.purpose must be ${POLICY_PURPOSE}` };
  if (policy.asset !== PI_ASSET) return { ok: false, policy: null, error: `policy.asset must be ${PI_ASSET}` };

  let amountMax;
  try {
    amountMax = normalizePiAmount(policy.amountMax);
  } catch (e) {
    return { ok: false, policy: null, error: `policy.amountMax: ${e.message}` };
  }
  if (!isPositivePiAmount(amountMax)) {
    return { ok: false, policy: null, error: "policy.amountMax must be greater than zero" };
  }

  if (policy.destination !== "*" && !isPiAddress(policy.destination)) {
    return {
      ok: false,
      policy: null,
      error: 'policy.destination must be "*" or a Pi public address (G...)',
    };
  }

  if (!isCanonicalUintString(policy.maxTtlSeconds)) {
    return { ok: false, policy: null, error: "policy.maxTtlSeconds must be a canonical decimal string" };
  }
  const ttl = BigInt(policy.maxTtlSeconds);
  if (ttl <= 0n) return { ok: false, policy: null, error: "policy.maxTtlSeconds must be greater than zero" };
  if (ttl > BigInt(MAX_RECEIPT_TTL_SECONDS)) {
    return { ok: false, policy: null, error: `policy.maxTtlSeconds must be <= ${MAX_RECEIPT_TTL_SECONDS}` };
  }

  return {
    ok: true,
    policy: {
      v: POLICY_VERSION,
      purpose: POLICY_PURPOSE,
      asset: PI_ASSET,
      amountMax,
      destination: policy.destination,
      maxTtlSeconds: policy.maxTtlSeconds,
    },
    error: null,
  };
}

export function requirePolicy(policy) {
  const result = normalizePolicy(policy);
  if (!result.ok) throw new TypeError(result.error);
  return result.policy;
}

export function createPaymentPolicy({
  amountMax,
  destination = "*",
  maxTtlSeconds = String(DEFAULT_TTL_SECONDS),
} = {}) {
  return requirePolicy({
    v: POLICY_VERSION,
    purpose: POLICY_PURPOSE,
    asset: PI_ASSET,
    amountMax,
    destination,
    maxTtlSeconds: typeof maxTtlSeconds === "number" ? String(maxTtlSeconds) : maxTtlSeconds,
  });
}

export function policyHash(policy) {
  return digestHex("PIAR/1:POLICY", requirePolicy(policy));
}

export function policyCanonical(policy) {
  return canonicalJson(requirePolicy(policy));
}

/**
 * Evaluate a payment intent against a policy. Pure, deterministic and
 * repeated by the verifier; a violation at issuance is never issued.
 *
 * @returns {{result:"SATISFIED"|"VIOLATED", rules:Array}}
 */
export function evaluatePaymentPolicy(policy, intent) {
  const pol = requirePolicy(policy);
  const rules = [];

  rules.push({
    ruleId: "ASSET",
    result: intent.asset === pol.asset ? PolicyResult.PASS : PolicyResult.FAIL,
    observed: intent.asset,
    expected: pol.asset,
  });

  const within = comparePiAmounts(intent.amount, pol.amountMax) <= 0;
  rules.push({
    ruleId: "AMOUNT_MAX",
    result: within ? PolicyResult.PASS : PolicyResult.FAIL,
    observed: intent.amount,
    expected: `<= ${pol.amountMax}`,
  });

  const destinationOk = pol.destination === "*" || intent.destination === pol.destination;
  rules.push({
    ruleId: "DESTINATION",
    result: destinationOk ? PolicyResult.PASS : PolicyResult.FAIL,
    observed: intent.destination,
    expected: pol.destination === "*" ? "any" : pol.destination,
  });

  return {
    result: rules.every((r) => r.result === PolicyResult.PASS) ? "SATISFIED" : "VIOLATED",
    rules,
  };
}
