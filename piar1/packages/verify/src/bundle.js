/**
 * #v1. share bundles.
 *
 * A bundle carries the receipt, the verifier context (intent or XDR) and,
 * for convenience only, the issuer public key. The key in a bundle is NEVER
 * trusted automatically: a verifier must be given the key out of band or the
 * user must pin it explicitly. A bundle cannot bootstrap its own trust.
 */

import {
  bytesToBase64Url,
  base64UrlToBytes,
  utf8Bytes,
  isPlainObject,
} from "../../core/src/canonical.js";
import { bytesToUtf8 } from "../../core/src/sha256.js";
import { verifyReceipt } from "../../core/src/receipt.js";

export const BUNDLE_VERSION = "PIAR/1-BUNDLE";
export const BUNDLE_PREFIX = "v1.";
export const MAX_BUNDLE_BYTES = 65_536;
const HEX64_RE = /^[0-9a-fA-F]{64}$/;

export function buildBundle({ receipt, context, issuerPublicKey } = {}) {
  if (!isPlainObject(receipt)) throw new TypeError("bundle.receipt must be a plain object");
  if (!isPlainObject(context)) throw new TypeError("bundle.context must be a plain object");
  const bundle = { v: BUNDLE_VERSION, receipt, context };
  if (issuerPublicKey !== undefined && issuerPublicKey !== null) {
    if (typeof issuerPublicKey !== "string" || !HEX64_RE.test(issuerPublicKey)) {
      throw new TypeError("bundle.issuerPublicKey must be 32 bytes of hex");
    }
    bundle.issuerPublicKey = issuerPublicKey.toLowerCase();
  }
  return bundle;
}

export function encodeBundle(bundle) {
  if (!isPlainObject(bundle)) throw new TypeError("encodeBundle expects a plain object");
  const json = JSON.stringify(bundle);
  const bytes = utf8Bytes(json);
  if (bytes.length > MAX_BUNDLE_BYTES) {
    throw new TypeError(`bundle is ${bytes.length} bytes; maximum is ${MAX_BUNDLE_BYTES}`);
  }
  return BUNDLE_PREFIX + bytesToBase64Url(bytes);
}

function stripFragment(input) {
  if (typeof input !== "string") throw new TypeError("link must be a string");
  let text = input.trim();
  if (text.includes("#")) {
    const after = text.slice(text.indexOf("#") + 1);
    text = after;
  }
  if (text.startsWith(BUNDLE_PREFIX)) return text.slice(BUNDLE_PREFIX.length);
  return text;
}

export function decodeBundle(input) {
  const payload = stripFragment(input);
  if (payload.length === 0) throw new TypeError("empty bundle");
  let bytes;
  try {
    bytes = base64UrlToBytes(payload);
  } catch (e) {
    throw new TypeError(`invalid bundle encoding: ${e?.message ?? e}`);
  }
  if (bytes.length > MAX_BUNDLE_BYTES) throw new TypeError("bundle exceeds the size limit");
  let parsed;
  try {
    parsed = JSON.parse(bytesToUtf8(bytes));
  } catch {
    throw new TypeError("bundle is not valid JSON");
  }
  if (!isPlainObject(parsed)) throw new TypeError("bundle must be a JSON object");
  if (parsed.v !== BUNDLE_VERSION) throw new TypeError(`unsupported bundle version: ${JSON.stringify(parsed.v)}`);
  if (!isPlainObject(parsed.receipt) || !isPlainObject(parsed.context)) {
    throw new TypeError("bundle must contain receipt and context objects");
  }
  if (parsed.issuerPublicKey !== undefined) {
    if (typeof parsed.issuerPublicKey !== "string" || !HEX64_RE.test(parsed.issuerPublicKey)) {
      throw new TypeError("bundle.issuerPublicKey must be 32 bytes of hex");
    }
  }
  return parsed;
}

export function bundleIssuerKeys(bundle) {
  const key = bundle?.issuerPublicKey;
  return typeof key === "string" && HEX64_RE.test(key) ? [key.toLowerCase()] : [];
}

/**
 * Verify a bundle with explicitly trusted keys.
 * `trustedIssuerKeys` may be empty; the result then BLOCKs with
 * ISSUER_KEY_NOT_PINNED, even if the bundle carries a key.
 */
export function verifyBundle({
  bundle,
  trustedIssuerKeys = [],
  nowSeconds,
  expectedPolicy,
  maxTtlSeconds,
  clockSkewSeconds = 30,
} = {}) {
  if (!isPlainObject(bundle)) {
    return {
      decision: "BLOCK",
      code: "MALFORMED_INPUT",
      reasons: [{ code: "MALFORMED_INPUT", message: "bundle must be a plain object" }],
      executionProof: "NOT_INCLUDED",
      receiptId: null,
      checkedAtSeconds: null,
      checks: [],
      bindingKind: null,
      policyEnforcement: null,
    };
  }
  return verifyReceipt({
    receipt: bundle.receipt,
    context: bundle.context,
    issuerPublicKeys: trustedIssuerKeys,
    nowSeconds,
    expectedPolicy,
    maxTtlSeconds,
    clockSkewSeconds,
  });
}
