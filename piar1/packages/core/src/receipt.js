/**
 * PIAR/1 — Pi Payment Authorization Receipt.
 *
 * What a receipt proves (and only this):
 *   - that THIS exact authorization record (network + binding + policy +
 *     window) was checked and signed by a pinned Ed25519 issuer key;
 *   - that the binding still matches the intent or XDR the verifier was given.
 *
 * What it does NOT prove, named in every result:
 *   - that the payment EXECUTED. Execution evidence comes from Horizon after
 *     submission (`executionProof: "NOT_INCLUDED"` in every offline result).
 *   - that the authorization was wise, or that the Pioneer understood it.
 *   - that an XDR envelope pays the amount in the policy: PIAR/1 does not
 *     parse XDR, so XDR receipts report policyEnforcement NOT_OBSERVABLE.
 *
 * Verification is fail-closed: malformed input, a bad digest, a bad
 * signature, an unpinned issuer, a network/binding/policy mismatch or an
 * expired window all BLOCK. A verifier exception BLOCKs too — it can never
 * surface as a pass.
 */

import {
  canonicalJson,
  digestHex,
  isPlainObject,
} from "./canonical.js";
import { sha256Hex, utf8Bytes } from "./sha256.js";
import {
  BINDING_PAYMENT,
  createBinding,
  expectedBinding,
  normalizeBinding,
} from "./binding.js";
import {
  PIAR_VERSION,
  normalizePaymentIntent,
} from "./intent.js";
import {
  MAX_RECEIPT_TTL_SECONDS,
  evaluatePaymentPolicy,
  normalizePolicy,
  policyCanonical,
} from "./policy.js";
import { requireNetwork } from "./networks.js";
import { verifySignatureHex } from "./ed25519.js";

export const RECEIPT_VERSION = PIAR_VERSION;
export const RECEIPT_SCOPE = "PI_PAYMENT_AUTHORIZATION";
export const EXECUTION_PROOF_FIELD = "NOT_INCLUDED";
export const EXECUTION_PROOF_OFFLINE = "NOT_INCLUDED";
export const RECEIPT_DOMAIN = "PIAR/1:RECEIPT";

export const CORE_FIELDS = Object.freeze([
  "v",
  "scope",
  "network",
  "binding",
  "policy",
  "issuedAt",
  "expiresAt",
  "issuer",
]);

export const RECEIPT_FIELDS = Object.freeze([...CORE_FIELDS, "digest", "signature"]);

export const REJECT_CODES = Object.freeze([
  "MALFORMED_RECEIPT",
  "MALFORMED_INPUT",
  "BAD_DIGEST",
  "BAD_SIGNATURE",
  "ISSUER_MISMATCH",
  "ISSUER_KEY_NOT_PINNED",
  "NETWORK_MISMATCH",
  "BINDING_MISMATCH",
  "POLICY_MISMATCH",
  "POLICY_VIOLATION",
  "NOT_YET_VALID",
  "RECEIPT_EXPIRED",
  "TTL_TOO_LONG",
  "VERIFIER_ERROR",
]);

const HEX64_RE = /^[0-9a-f]{64}$/;
const HEX128_RE = /^[0-9a-f]{128}$/;

function isNonNegativeSafeInt(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function receiptCore(receipt) {
  const core = {};
  for (const field of CORE_FIELDS) core[field] = receipt[field];
  return core;
}

export function receiptCanonical(receipt) {
  return canonicalJson(receiptCore(receipt));
}

export function receiptDigest(receipt) {
  return sha256Hex(receiptCanonical(receipt));
}

/** Stable identifier of a complete receipt (including signature). */
export function receiptId(receipt) {
  return digestHex(RECEIPT_DOMAIN, receipt);
}

/**
 * Issue a PIAR/1 receipt.
 *
 * @param {object} args
 * @param {string} args.network
 * @param {object} [args.intent]  Pi payment intent (preferred: policy observable)
 * @param {string} [args.xdr]     exact envelope string (binding-only)
 * @param {object} args.policy    PIAR/1 payment policy
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.issuer
 * @param {number} args.nowSeconds
 * @param {number} [args.ttlSeconds=600]
 */
export function issueReceipt({
  network,
  intent,
  xdr,
  policy,
  issuer,
  nowSeconds,
  ttlSeconds = 600,
  signatureVerifier,
} = {}) {
  const net = requireNetwork(network);

  if ((intent !== undefined && intent !== null) && (xdr !== undefined && xdr !== null)) {
    return { ok: false, code: "MALFORMED_INPUT", error: "provide exactly one of intent or xdr", receipt: null };
  }

  const pol = normalizePolicy(policy);
  if (!pol.ok) return { ok: false, code: "POLICY_INVALID", error: pol.error, receipt: null };

  if (!isPlainObject(issuer) || typeof issuer.sign !== "function") {
    return { ok: false, code: "MALFORMED_INPUT", error: "issuer must be { publicKeyHex, sign(bytes) }", receipt: null };
  }
  if (typeof issuer.publicKeyHex !== "string" || !HEX64_RE.test(issuer.publicKeyHex)) {
    return { ok: false, code: "MALFORMED_INPUT", error: "issuer.publicKeyHex must be 32 bytes of lowercase hex", receipt: null };
  }
  if (!isNonNegativeSafeInt(nowSeconds)) {
    return { ok: false, code: "MALFORMED_INPUT", error: "nowSeconds must be a non-negative safe integer", receipt: null };
  }
  if (!isNonNegativeSafeInt(ttlSeconds) || ttlSeconds === 0) {
    return { ok: false, code: "MALFORMED_INPUT", error: "ttlSeconds must be a positive integer", receipt: null };
  }
  if (ttlSeconds > MAX_RECEIPT_TTL_SECONDS) {
    return { ok: false, code: "TTL_TOO_LONG", error: `ttlSeconds must be <= ${MAX_RECEIPT_TTL_SECONDS}`, receipt: null };
  }
  if (ttlSeconds > Number(pol.policy.maxTtlSeconds)) {
    return {
      ok: false,
      code: "TTL_TOO_LONG",
      error: `ttlSeconds ${ttlSeconds} exceeds policy.maxTtlSeconds ${pol.policy.maxTtlSeconds}`,
      receipt: null,
    };
  }
  if (!Number.isSafeInteger(nowSeconds + ttlSeconds)) {
    return { ok: false, code: "MALFORMED_INPUT", error: "nowSeconds + ttlSeconds is unsafe", receipt: null };
  }

  let binding;
  let normalizedIntent = null;
  let policyEvaluation = null;
  try {
    if (intent !== undefined && intent !== null) {
      normalizedIntent = normalizePaymentIntent(intent);
      if (normalizedIntent.network !== net.caip2) {
        return { ok: false, code: "NETWORK_MISMATCH", error: "intent network does not match receipt network", receipt: null };
      }
      policyEvaluation = evaluatePaymentPolicy(pol.policy, normalizedIntent);
      if (policyEvaluation.result !== "SATISFIED") {
        return { ok: false, code: "POLICY_VIOLATION", error: "intent violates the declared policy", receipt: null, policyEvaluation };
      }
      binding = createBinding({ network: net.caip2, intent: normalizedIntent });
    } else {
      binding = createBinding({ network: net.caip2, xdr });
    }
  } catch (e) {
    return { ok: false, code: "MALFORMED_INPUT", error: e?.message ?? String(e), receipt: null };
  }

  const core = {
    v: RECEIPT_VERSION,
    scope: RECEIPT_SCOPE,
    network: net.caip2,
    binding,
    policy: pol.policy,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + ttlSeconds,
    issuer: issuer.publicKeyHex,
  };
  const bytes = utf8Bytes(canonicalJson(core));
  const digest = sha256Hex(canonicalJson(core));

  let signature;
  try {
    signature = issuer.sign(bytes);
  } catch (e) {
    return { ok: false, code: "MALFORMED_INPUT", error: `issuer.sign failed: ${e?.message ?? e}`, receipt: null };
  }
  if (typeof signature !== "string" || !HEX128_RE.test(signature)) {
    return { ok: false, code: "MALFORMED_INPUT", error: "issuer.sign must return 64 bytes of lowercase hex", receipt: null };
  }
  if (!(signatureVerifier || verifySignatureHex)(issuer.publicKeyHex, bytes, signature)) {
    return { ok: false, code: "BAD_SIGNATURE", error: "issuer.sign does not sign with issuer.publicKeyHex", receipt: null };
  }

  const receipt = { ...core, digest, signature };
  return {
    ok: true,
    code: null,
    error: null,
    receipt,
    digest,
    binding,
    policyEvaluation,
    policyEnforcement: binding.kind === BINDING_PAYMENT ? "OBSERVABLE" : "NOT_OBSERVABLE",
  };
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

function parseTtlCap(value, fallback = null) {
  if (value === undefined || value === null) return fallback;
  const text = typeof value === "number" ? String(value) : value;
  if (typeof text !== "string" || !/^\d+$/.test(text)) return null;
  const big = BigInt(text);
  if (big > BigInt(MAX_RECEIPT_TTL_SECONDS)) return Number(MAX_RECEIPT_TTL_SECONDS);
  return Number(big);
}

/**
 * Verify a PIAR/1 receipt offline.
 *
 * @param {object} args
 * @param {object} args.receipt
 * @param {object} args.context           { network, intent } or { network, xdr }
 * @param {string|string[]|object|object[]} args.issuerPublicKeys  pinned key(s)
 * @param {number} args.nowSeconds
 * @param {object} [args.expectedPolicy]
 * @param {number|string} [args.maxTtlSeconds]
 * @param {number} [args.clockSkewSeconds=30]
 * @param {(publicKeyHex:string, message:Uint8Array, signatureHex:string)=>boolean} [args.signatureVerifier]
 *        optional native Ed25519 verifier; defaults to the vendored pure-JS one.
 *        The signed bytes and the decision are identical either way.
 */
export function verifyReceipt({
  receipt,
  context,
  issuerPublicKeys,
  nowSeconds,
  expectedPolicy,
  maxTtlSeconds,
  clockSkewSeconds = 30,
  signatureVerifier,
} = {}) {
  const checks = [];
  const reasons = [];
  const add = (id, ok, detail = "") => {
    checks.push({ id, ok: Boolean(ok), detail });
    if (!ok) reasons.push({ code: id, message: detail || id });
    return ok;
  };

  const checkedAtSeconds = isNonNegativeSafeInt(nowSeconds) ? nowSeconds : null;
  let id = null;
  let bindingKind = null;
  let policyEnforcement = null;

  const finish = (decision, extra = {}) => ({
    decision,
    code: decision === "PASS" ? null : reasons[0]?.code ?? "VERIFIER_ERROR",
    reasons,
    executionProof: EXECUTION_PROOF_FIELD,
    receiptId: extra.receiptId ?? id,
    checkedAtSeconds,
    bindingKind,
    policyEnforcement,
    checks,
    ...extra,
  });

  try {
    if (!isPlainObject(receipt)) {
      add("MALFORMED_RECEIPT", false, "receipt must be a plain object");
      return finish("BLOCK");
    }
    try {
      id = receiptId(receipt);
    } catch {
      id = null;
    }

    const keys = Object.keys(receipt).sort();
    const unknown = keys.filter((k) => !RECEIPT_FIELDS.includes(k));
    if (keys.length !== RECEIPT_FIELDS.length || RECEIPT_FIELDS.some((f) => !keys.includes(f))) {
      add(
        "MALFORMED_RECEIPT",
        false,
        unknown.length ? `unknown receipt fields: ${unknown.join(", ")}` : "missing receipt fields"
      );
      return finish("BLOCK");
    }
    if (receipt.v !== RECEIPT_VERSION) {
      add("MALFORMED_RECEIPT", false, `unsupported receipt version: ${JSON.stringify(receipt.v)}`);
      return finish("BLOCK");
    }
    if (receipt.scope !== RECEIPT_SCOPE) {
      add("MALFORMED_RECEIPT", false, `receipt.scope must be ${RECEIPT_SCOPE}`);
      return finish("BLOCK");
    }

    let net;
    try {
      net = requireNetwork(receipt.network);
    } catch {
      add("MALFORMED_RECEIPT", false, `unknown receipt network: ${JSON.stringify(receipt.network)}`);
      return finish("BLOCK");
    }

    const pol = normalizePolicy(receipt.policy);
    if (!pol.ok) {
      add("MALFORMED_RECEIPT", false, pol.error);
      return finish("BLOCK");
    }

    let binding;
    try {
      binding = normalizeBinding(receipt.binding);
      bindingKind = binding.kind;
    } catch (e) {
      add("MALFORMED_RECEIPT", false, e?.message ?? String(e));
      return finish("BLOCK");
    }

    if (!isNonNegativeSafeInt(receipt.issuedAt) || !isNonNegativeSafeInt(receipt.expiresAt)) {
      add("MALFORMED_RECEIPT", false, "issuedAt/expiresAt must be non-negative safe integers");
      return finish("BLOCK");
    }
    if (receipt.expiresAt <= receipt.issuedAt) {
      add("MALFORMED_RECEIPT", false, "expiresAt must be greater than issuedAt");
      return finish("BLOCK");
    }
    if (typeof receipt.issuer !== "string" || !HEX64_RE.test(receipt.issuer)) {
      add("MALFORMED_RECEIPT", false, "issuer must be 32 bytes of lowercase hex");
      return finish("BLOCK");
    }
    if (typeof receipt.digest !== "string" || !HEX64_RE.test(receipt.digest)) {
      add("MALFORMED_RECEIPT", false, "digest must be 32 bytes of lowercase hex");
      return finish("BLOCK");
    }
    if (typeof receipt.signature !== "string" || !HEX128_RE.test(receipt.signature)) {
      add("MALFORMED_RECEIPT", false, "signature must be 64 bytes of lowercase hex");
      return finish("BLOCK");
    }
    add("RECEIPT_SHAPE", true, "receipt shape and field set are valid");

    const coreBytes = utf8Bytes(receiptCanonical(receipt));
    const recomputed = sha256Hex(canonicalJson(receiptCore(receipt)));
    if (!add("BAD_DIGEST", recomputed === receipt.digest, recomputed === receipt.digest ? "digest matches canonical core" : "digest does not match canonical core")) {
      return finish("BLOCK");
    }

    if (!add("BAD_SIGNATURE", (signatureVerifier || verifySignatureHex)(receipt.issuer, coreBytes, receipt.signature), "Ed25519 signature over canonical core")) {
      return finish("BLOCK");
    }

    const pinned = normalizePinnedKeys(issuerPublicKeys);
    if (pinned.length === 0) {
      add("ISSUER_KEY_NOT_PINNED", false, "no issuer key was pinned; pass the key you trust out of band");
      return finish("BLOCK");
    }
    if (!add("ISSUER_MISMATCH", pinned.includes(receipt.issuer), "receipt issuer is one of the pinned keys")) {
      return finish("BLOCK");
    }

    if (!isPlainObject(context)) {
      add("MALFORMED_INPUT", false, "context is required: { network, intent } or { network, xdr }");
      return finish("BLOCK");
    }

    let expected;
    try {
      expected = expectedBinding(context);
    } catch (e) {
      add("MALFORMED_INPUT", false, e?.message ?? String(e));
      return finish("BLOCK");
    }

    if (!add("NETWORK_MISMATCH", expected.network === net.caip2, `expected ${expected.network}, receipt names ${net.caip2}`)) {
      return finish("BLOCK");
    }

    const sameBinding = canonicalJson(binding) === canonicalJson(expected.binding);
    if (!add("BINDING_MISMATCH", sameBinding, sameBinding ? "receipt binding matches the supplied intent/xdr" : "receipt binding does not match the supplied intent/xdr")) {
      return finish("BLOCK");
    }

    if (expectedPolicy !== undefined && expectedPolicy !== null) {
      const expectedPol = normalizePolicy(expectedPolicy);
      if (!expectedPol.ok) {
        add("MALFORMED_INPUT", false, `expectedPolicy: ${expectedPol.error}`);
        return finish("BLOCK");
      }
      const samePolicy = policyCanonical(expectedPol.policy) === policyCanonical(pol.policy);
      if (!add("POLICY_MISMATCH", samePolicy, samePolicy ? "receipt policy matches the expected policy" : "receipt policy does not match the expected policy")) {
        return finish("BLOCK");
      }
    } else {
      add("POLICY", true, "policy shape valid (no external policy pin supplied)");
    }

    if (!isNonNegativeSafeInt(clockSkewSeconds)) {
      add("MALFORMED_INPUT", false, "clockSkewSeconds must be a non-negative safe integer");
      return finish("BLOCK");
    }
    if (!isNonNegativeSafeInt(nowSeconds)) {
      add("MALFORMED_INPUT", false, "nowSeconds is required (inject the clock)");
      return finish("BLOCK");
    }

    const ttl = receipt.expiresAt - receipt.issuedAt;
    const policyCap = Number(pol.policy.maxTtlSeconds);
    const argCap = parseTtlCap(maxTtlSeconds, null);
    if (argCap === null && maxTtlSeconds !== undefined && maxTtlSeconds !== null) {
      add("MALFORMED_INPUT", false, "maxTtlSeconds must be a positive integer");
      return finish("BLOCK");
    }
    const cap = argCap === null ? policyCap : Math.min(policyCap, argCap);
    if (!add("TTL_TOO_LONG", ttl <= cap, `ttl ${ttl}s within cap ${cap}s`)) {
      return finish("BLOCK");
    }

    if (!add("NOT_YET_VALID", nowSeconds >= receipt.issuedAt - clockSkewSeconds, `now ${nowSeconds} < issuedAt ${receipt.issuedAt}`)) {
      return finish("BLOCK");
    }
    if (!add("RECEIPT_EXPIRED", nowSeconds <= receipt.expiresAt + clockSkewSeconds, `now ${nowSeconds} > expiresAt ${receipt.expiresAt}`)) {
      return finish("BLOCK");
    }

    if (binding.kind === BINDING_PAYMENT) {
      policyEnforcement = "OBSERVABLE";
      if (!expected.intent) {
        add("MALFORMED_INPUT", false, "PAYMENT binding requires context.intent for policy evaluation");
        return finish("BLOCK");
      }
      const evaluation = evaluatePaymentPolicy(pol.policy, expected.intent);
      if (!add("POLICY_VIOLATION", evaluation.result === "SATISFIED", "intent satisfies the signed policy")) {
        return finish("BLOCK", { policyEvaluation: evaluation });
      }
      return finish("PASS", { policyEvaluation: evaluation });
    }

    policyEnforcement = "NOT_OBSERVABLE";
    return finish("PASS", { note: "XDR binding verified byte-exactly; amount/destination policy is not observable without XDR parsing" });
  } catch (e) {
    add("VERIFIER_ERROR", false, `verifier error: ${e?.message ?? e}`);
    return finish("BLOCK");
  }
}
