/**
 * Robot Payment Guard — guard-signed amount binding for the ZK circuit.
 *
 * The range proof in `robot-zkp.js` hides the amount, but on its own it does
 * not say which receipt the committed amount belongs to. This module closes
 * that link with a value the guard signs at authorization time:
 *
 *   bindingDigest = SHA256( receiptDigest[32] || amountStroops BE[8] || salt[15] )
 *
 * The guard (the issuer that already knows the authorized amount) verifies the
 * amount it is binding is the authorization's amount, then signs
 * `{ receiptDigest, bindingDigest, window }`. The 120-bit salt is returned to
 * the holder only, so the digest cannot be dictionary-attacked for a low-entropy
 * amount.
 *
 * The holder can then hand a verifier a Groth16 proof (see `zk/`) that it knows
 * `(amount, salt)` opening the digest with `amount <= ceiling`, without
 * revealing either. The proof binds the receipt digest and the ceiling; the
 * guard's signature authenticates the binding. The verifier still trusts the
 * pinned guard to have bound the receipt's real amount — exactly the trust model
 * of `attestAmountCommitment`, and it is stated in docs/ZK-DISCLOSURE.md.
 *
 * Honest limits: the receipt bytes are not hashed inside the circuit, and the
 * Ed25519 receipt signature is not verified inside the circuit. Doing either
 * needs the circuit path described in docs/ZK-DISCLOSURE.md; neither is claimed
 * here.
 */

import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from "node:crypto";

import { canonicalJson } from "../../../../piar1/packages/core/src/canonical.js";

export const ZK_BINDING_VERSION = "RZKB/1";
export const ZK_BINDING_KIND = "RECEIPT_AMOUNT_BINDING";
export const ZK_BINDING_FIELDS = Object.freeze([
  "v",
  "kind",
  "receiptDigest",
  "bindingDigest",
  "issuedAt",
  "expiresAt",
  "digest",
  "signature",
]);

export const PREIMAGE_BYTES = 55;
export const SALT_BYTES = 15;
export const STROOPS_PER_PI = 10_000_000n;
export const MAX_STROOPS = (1n << 64n) - 1n;

const HEX64 = /^[0-9a-f]{64}$/;
const HEX_SALT = /^[0-9a-f]{30}$/;

/** "1.5" -> "15000000". Refuses anything that is not a canonical PI amount. */
export function piAmountToStroops(amount) {
  if (typeof amount !== "string" || !/^(0|[1-9]\d*)(\.\d{1,7})?$/.test(amount)) {
    throw new TypeError("amount must be a canonical PI decimal string");
  }
  const [whole, fraction = ""] = amount.split(".");
  const stroops = BigInt(whole) * STROOPS_PER_PI + BigInt((fraction + "0000000").slice(0, 7));
  if (stroops > MAX_STROOPS) throw new RangeError("amount does not fit in 64 bits of stroops");
  return stroops.toString();
}

export function isValidReceiptDigest(value) {
  return typeof value === "string" && HEX64.test(value);
}

/**
 * The exact 55 bytes the circuit hashes. One SHA-256 block (440 bits + padding).
 *
 *   offset 0   32 bytes  receipt digest (SHA-256 of the signed receipt)
 *   offset 32   8 bytes  authorized amount in stroops, big-endian
 *   offset 40  15 bytes  salt, secret to the holder
 */
export function bindingPreimage({ receiptDigest, amountStroops, saltHex } = {}) {
  if (!isValidReceiptDigest(receiptDigest)) throw new TypeError("receiptDigest must be 32 bytes of lowercase hex");
  if (typeof amountStroops !== "string" || !/^(0|[1-9]\d*)$/.test(amountStroops)) {
    throw new TypeError("amountStroops must be a canonical integer string");
  }
  const amount = BigInt(amountStroops);
  if (amount > MAX_STROOPS) throw new RangeError("amountStroops does not fit in 64 bits");
  if (typeof saltHex !== "string" || !HEX_SALT.test(saltHex)) {
    throw new TypeError(`saltHex must be ${SALT_BYTES} bytes of lowercase hex`);
  }
  const bytes = Buffer.alloc(PREIMAGE_BYTES);
  Buffer.from(receiptDigest, "hex").copy(bytes, 0);
  bytes.writeBigUInt64BE(amount, 32);
  Buffer.from(saltHex, "hex").copy(bytes, 40);
  return bytes;
}

export function bindingDigestOf({ receiptDigest, amountStroops, saltHex } = {}) {
  return createHash("sha256").update(bindingPreimage({ receiptDigest, amountStroops, saltHex })).digest("hex");
}

function bindingCore(input) {
  return {
    v: ZK_BINDING_VERSION,
    kind: ZK_BINDING_KIND,
    receiptDigest: input.receiptDigest,
    bindingDigest: input.bindingDigest,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
}

function sha256HexOf(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

/**
 * Guard side: bind the authorization's real amount to its receipt digest, then
 * sign. The opening (amount + salt) is returned to the holder only.
 *
 * @param {object} args
 * @param {object} args.authorization  guard envelope (kind AUTHORIZATION, amount, receipt.digest)
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.issuer
 * @param {number} args.nowSeconds
 * @param {number} [args.ttlSeconds=900]
 * @param {string} [args.saltHex]      deterministic salt for tests; random otherwise
 */
export function createAmountBinding({ authorization, issuer, nowSeconds, ttlSeconds = 900, saltHex } = {}) {
  const fail = (code, error) => ({ ok: false, code, error, binding: null, opening: null });

  if (!authorization || authorization.kind !== "AUTHORIZATION" || typeof authorization.amount !== "string") {
    return fail("MALFORMED_INPUT", "a guard authorization envelope is required");
  }
  const receiptDigest = authorization.receipt?.digest;
  if (!isValidReceiptDigest(receiptDigest)) {
    return fail("MALFORMED_INPUT", "authorization has no receipt digest");
  }
  let amountStroops;
  try {
    amountStroops = piAmountToStroops(authorization.amount);
  } catch (e) {
    return fail("MALFORMED_INPUT", `authorization.amount: ${e.message}`);
  }
  if (!issuer || typeof issuer.sign !== "function" || typeof issuer.publicKeyHex !== "string" || !/^[0-9a-f]{64}$/.test(issuer.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "issuer must be { publicKeyHex, sign(bytes) }");
  }
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0 || !Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
    return fail("MALFORMED_INPUT", "nowSeconds/ttlSeconds are invalid");
  }

  let salt;
  try {
    salt = saltHex ?? randomBytes(SALT_BYTES).toString("hex");
    if (!HEX_SALT.test(salt)) throw new TypeError(`saltHex must be ${SALT_BYTES} bytes of lowercase hex`);
  } catch (e) {
    return fail("MALFORMED_INPUT", e.message);
  }

  const bindingDigest = bindingDigestOf({ receiptDigest, amountStroops, saltHex: salt });
  const core = bindingCore({ receiptDigest, bindingDigest, issuedAt: nowSeconds, expiresAt: nowSeconds + ttlSeconds });
  const bytes = new TextEncoder().encode(canonicalJson(core));
  let signature;
  try {
    signature = issuer.sign(bytes);
  } catch (e) {
    return fail("MALFORMED_INPUT", `issuer.sign failed: ${e.message}`);
  }
  if (typeof signature !== "string" || !/^[0-9a-f]{128}$/.test(signature)) {
    return fail("MALFORMED_INPUT", "issuer.sign must return 64 bytes of lowercase hex");
  }

  return {
    ok: true,
    code: null,
    error: null,
    binding: { ...core, digest: sha256HexOf(core), signature },
    opening: { amountStroops, saltHex: salt },
  };
}

/**
 * Verifier side: exact field set, digest, pinned issuer signature and window.
 * This does not check the range proof; that is the circuit's job.
 *
 * @param {object} args
 * @param {object} args.binding
 * @param {string[]|string} args.issuerPublicKeys
 * @param {number} args.nowSeconds
 * @param {(publicKeyHex:string, message:Uint8Array, signatureHex:string)=>boolean} [args.signatureVerifier]
 */
export function verifyAmountBinding({ binding, issuerPublicKeys, nowSeconds, signatureVerifier } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  if (!binding || typeof binding !== "object") {
    add("MALFORMED_INPUT", false, "binding is required");
    return finish();
  }
  const keys = Object.keys(binding).sort();
  const expected = [...ZK_BINDING_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((field) => !keys.includes(field))) {
    add("MALFORMED_INPUT", false, `binding must contain exactly: ${ZK_BINDING_FIELDS.join(", ")}`);
    return finish();
  }
  if (binding.v !== ZK_BINDING_VERSION || binding.kind !== ZK_BINDING_KIND) {
    add("MALFORMED_INPUT", false, "wrong binding version or kind");
    return finish();
  }
  if (!isValidReceiptDigest(binding.receiptDigest) || !isValidReceiptDigest(binding.bindingDigest)) {
    add("MALFORMED_INPUT", false, "receiptDigest/bindingDigest must be 32 bytes of lowercase hex");
    return finish();
  }
  if (!Number.isSafeInteger(binding.issuedAt) || !Number.isSafeInteger(binding.expiresAt) || binding.expiresAt <= binding.issuedAt) {
    add("MALFORMED_INPUT", false, "binding window is invalid");
    return finish();
  }

  const core = bindingCore(binding);
  let bytes;
  try {
    bytes = new TextEncoder().encode(canonicalJson(core));
  } catch {
    add("MALFORMED_INPUT", false, "binding core is not canonical");
    return finish();
  }
  add("DIGEST_MATCH", sha256HexOf(core) === binding.digest, "binding digest");

  const pinned = (Array.isArray(issuerPublicKeys) ? issuerPublicKeys : issuerPublicKeys ? [issuerPublicKeys] : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.publicKeyHex))
    .filter((key) => typeof key === "string" && /^[0-9a-f]{64}$/i.test(key))
    .map((key) => key.toLowerCase());
  if (!pinned.length) {
    add("ISSUER_KEY_NOT_PINNED", false, "no pinned issuer key was supplied");
    return finish();
  }
  const verifyFn =
    signatureVerifier ||
    ((publicKeyHex, message, signatureHex) => {
      try {
        const key = createPublicKey({
          key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(publicKeyHex, "hex")]),
          format: "der",
          type: "spki",
        });
        return cryptoVerify(null, Buffer.from(message), key, Buffer.from(signatureHex, "hex"));
      } catch {
        return false;
      }
    });
  let signatureOk = false;
  if (typeof binding.signature === "string" && /^[0-9a-f]{128}$/.test(binding.signature)) {
    signatureOk = pinned.some((key) => verifyFn(key, bytes, binding.signature));
  }
  add("SIGNATURE_VALID", signatureOk, "binding signed by a pinned issuer key");
  add(
    "NOT_EXPIRED",
    Number.isSafeInteger(nowSeconds) && nowSeconds <= binding.expiresAt && nowSeconds >= binding.issuedAt,
    "binding window"
  );

  return finish();
}
