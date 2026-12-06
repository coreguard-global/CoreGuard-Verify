/**
 * Robot Payment Guard — zero-knowledge amount range proof.
 *
 * Statement proved: "the committed amount is an integer in [0, ceiling]",
 * without revealing the amount. This is a real zero-knowledge proof
 * (Pedersen commitment + per-bit Chaum-Pedersen OR-proofs + Fiat-Shamir),
 * not a Merkle membership proof.
 *
 * What a verifier learns: the ceiling (public), the commitments, and that a
 * value within it exists. What it does NOT learn: the amount, or any bit of it.
 *
 * Honest limit: the commitment is tied to the signed authorization by the
 * holder's signature over the proof context (the envelope digest). The proof
 * guarantees the committed value is in range; it does not by itself prove the
 * commitment was made to the receipt's amount. Binding that inside the
 * signature needs a SNARK over Ed25519 + SHA-256 (see docs/ZK-DISCLOSURE.md).
 *
 * Curve: ed25519 (the same group the product already uses), prime order L.
 */

import { createHash } from "node:crypto";
import { createPublicKey, verify as cryptoVerify } from "node:crypto";

import { canonicalJson } from "../../../../piar1/packages/core/src/canonical.js";
import {
  BASE,
  L,
  decodePoint,
  encodePoint,
  extAdd,
  extMul,
  extNeg,
  modL,
} from "./ed25519-group.js";

export const ZKP_VERSION = "RPG/1";
export const ZKP_KIND = "PEDERSEN_RANGE_PROOF";
export const DEFAULT_BITS = 32;

// Nothing-up-my-sleeve second generator: hash to a curve point, then clear
// the cofactor (multiply by 8) so it lives in the prime-order subgroup L.
// Its discrete log relative to BASE is unknown, which is what makes Pedersen
// binding hold. A point not in that subgroup would break scalar arithmetic.
const H = (() => {
  for (let counter = 0; counter < 1000; counter += 1) {
    const digest = createHash("sha256").update(`CoreGuard-Pedersen-H/v1:${counter}`).digest();
    const y = BigInt("0x" + Buffer.from(digest).reverse().toString("hex")) % (2n ** 255n - 19n);
    const hex = Buffer.from(y.toString(16).padStart(64, "0"), "hex").reverse().toString("hex");
    try {
      const cleared = extMul(decodePoint(hex), 8n);
      if (encodePoint(cleared) !== encodePoint([0n, 1n, 1n, 0n])) return cleared;
    } catch {
      /* not a point, try the next counter */
    }
  }
  throw new Error("could not derive the Pedersen generator");
})();

const encodeScalar = (value) => modL(value).toString(16).padStart(64, "0");
const decodeScalar = (hex) => {
  if (typeof hex !== "string" || !/^[0-9a-f]{64}$/.test(hex)) throw new TypeError("scalar must be 32 bytes of lowercase hex");
  const value = BigInt("0x" + hex);
  if (value >= L) throw new TypeError("scalar is out of range");
  return value;
};

function randomScalar() {
  const bytes = new Uint8Array(64);
  globalThis.crypto.getRandomValues(bytes);
  return modL(BigInt("0x" + Buffer.from(bytes).toString("hex")));
}

function hashToScalar(...parts) {
  const digest = createHash("sha256").update(canonicalJson(["RPG/1:ZKP", ...parts])).digest();
  return modL(BigInt("0x" + digest.toString("hex")));
}

export function pedersenCommit(value, blinding) {
  return extAdd(extMul(BASE, modL(BigInt(value))), extMul(H, modL(blinding)));
}

function proveBit({ commitment, bit, blinding, index }) {
  const statement0 = commitment;
  const statement1 = extAdd(commitment, extNeg(BASE));

  const challengeFalse = randomScalar();
  const responseFalse = randomScalar();
  const k = randomScalar();

  const trueBranch = bit === 1 ? 1 : 0;
  const aTrue = extMul(H, k);
  // The simulated branch is the other one, so its A uses the other statement.
  const aFalse = extAdd(
    extMul(H, responseFalse),
    extNeg(extMul(trueBranch === 0 ? statement1 : statement0, challengeFalse))
  );
  const a0 = trueBranch === 0 ? aTrue : aFalse;
  const a1 = trueBranch === 1 ? aTrue : aFalse;

  const e = hashToScalar("BIT", index, encodePoint(commitment), encodePoint(a0), encodePoint(a1));
  const cTrue = modL(e - challengeFalse);
  const zTrue = modL(k + cTrue * blinding);

  return {
    A0: encodePoint(a0),
    A1: encodePoint(a1),
    c0: encodeScalar(trueBranch === 0 ? cTrue : challengeFalse),
    c1: encodeScalar(trueBranch === 1 ? cTrue : challengeFalse),
    z0: encodeScalar(trueBranch === 0 ? zTrue : responseFalse),
    z1: encodeScalar(trueBranch === 1 ? zTrue : responseFalse),
  };
}

function verifyBit({ commitment, index, proof, add }) {
  try {
    const c = commitment;
    const statement0 = c;
    const statement1 = extAdd(c, extNeg(BASE));
    const a0 = decodePoint(proof.A0);
    const a1 = decodePoint(proof.A1);
    const c0 = decodeScalar(proof.c0);
    const c1 = decodeScalar(proof.c1);
    const z0 = decodeScalar(proof.z0);
    const z1 = decodeScalar(proof.z1);
    const e = hashToScalar("BIT", index, encodePoint(c), encodePoint(a0), encodePoint(a1));
    const challengeOk = modL(c0 + c1) === e;
    const branch0 = encodePoint(extMul(H, z0)) === encodePoint(extAdd(a0, extMul(statement0, c0)));
    const branch1 = encodePoint(extMul(H, z1)) === encodePoint(extAdd(a1, extMul(statement1, c1)));
    add("BIT_PROOF", challengeOk && branch0 && branch1, `bit ${index} is a committed 0 or 1`);
  } catch {
    add("BIT_PROOF", false, `bit ${index} proof is malformed`);
  }
}

function proveRange(value, blinding, bits) {
  const bitCommitments = [];
  const bitProofs = [];
  let sumBlindings = 0n;

  for (let index = 0; index < bits; index += 1) {
    const bit = Number((BigInt(value) >> BigInt(index)) & 1n);
    const r = randomScalar();
    const commitment = extAdd(extMul(BASE, BigInt(bit)), extMul(H, r));
    bitCommitments.push(commitment);
    bitProofs.push(proveBit({ commitment, bit, blinding: r, index }));
    sumBlindings = modL(sumBlindings + r * (1n << BigInt(index)));
  }
  return {
    bitCommitments: bitCommitments.map(encodePoint),
    bitProofs,
    blindingResidual: encodeScalar(blinding - sumBlindings),
  };
}

function verifyRange({ commitment, range, bits, add }) {
  try {
    const bitCommitments = range.bitCommitments.map(decodePoint);
    if (bitCommitments.length !== bits || range.bitProofs.length !== bits) {
      add("RANGE_SHAPE", false, `expected ${bits} bit proofs`);
      return;
    }
    for (let index = 0; index < bits; index += 1) {
      verifyBit({ commitment: bitCommitments[index], index, proof: range.bitProofs[index], add });
    }
    let weightedSum = [0n, 1n, 1n, 0n];
    for (let index = 0; index < bits; index += 1) {
      weightedSum = extAdd(weightedSum, extMul(bitCommitments[index], 1n << BigInt(index)));
    }
    const residual = decodeScalar(range.blindingResidual);
    const consistent = encodePoint(extAdd(commitment, extNeg(weightedSum))) === encodePoint(extMul(H, residual));
    add("RANGE_CONSISTENCY", consistent, "committed value equals the weighted bits");
  } catch {
    add("RANGE_SHAPE", false, "range proof is malformed");
  }
}

/**
 * Prove: committed amount is in [0, ceiling].
 *
 * @param {object} args
 * @param {string} args.amount          integer stroops as a decimal string
 * @param {string} args.ceiling         integer stroops as a decimal string
 * @param {number} [args.bits=32]
 * @param {string} [args.context]       e.g. the authorization envelope digest
 */
export function proveAmountWithinCeiling({ amount, ceiling, bits = DEFAULT_BITS, context = "", blindingHex } = {}) {
  const fail = (code, error) => ({ ok: false, code, error, proof: null });
  let value;
  let max;
  try {
    if (!/^(0|[1-9]\d*)$/.test(String(amount))) throw new TypeError("amount must be a canonical integer string");
    if (!/^(0|[1-9]\d*)$/.test(String(ceiling))) throw new TypeError("ceiling must be a canonical integer string");
    value = BigInt(amount);
    max = BigInt(ceiling);
  } catch (e) {
    return fail("MALFORMED_INPUT", e.message);
  }
  if (!Number.isSafeInteger(bits) || bits < 8 || bits > 64) return fail("MALFORMED_INPUT", "bits must be an integer in [8, 64]");
  if (value > max) return fail("OUT_OF_RANGE", "the amount is not within the ceiling, so no proof exists");
  if (max >= 1n << BigInt(bits)) return fail("OUT_OF_RANGE", `ceiling must be < 2^${bits}`);

  const blinding = blindingHex ? decodeScalar(blindingHex) : randomScalar();
  const commitment = pedersenCommit(value, blinding);
  const complement = pedersenCommit(max - value, modL(-blinding));

  const proof = {
    v: ZKP_VERSION,
    kind: ZKP_KIND,
    bits,
    ceiling: String(ceiling),
    context: String(context || ""),
    amountCommitment: encodePoint(commitment),
    complementCommitment: encodePoint(complement),
    range: proveRange(value, blinding, bits),
    complementRange: proveRange(max - value, modL(-blinding), bits),
  };
  return { ok: true, code: null, error: null, proof };
}

/**
 * Verify a ceiling proof.
 *
 * @returns {{decision:"PASS"|"BLOCK", code:string|null, reasons:Array, checks:Array}}
 */
export function verifyAmountWithinCeiling({ proof } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  if (!proof || typeof proof !== "object" || proof.v !== ZKP_VERSION || proof.kind !== ZKP_KIND) {
    add("MALFORMED_INPUT", false, "proof is missing or has the wrong version");
    return finish();
  }
  if (!Number.isSafeInteger(proof.bits) || proof.bits < 8 || proof.bits > 64) {
    add("MALFORMED_INPUT", false, "bits must be an integer in [8, 64]");
    return finish();
  }
  let max;
  try {
    if (!/^[1-9]\d*$/.test(String(proof.ceiling))) throw new TypeError("ceiling must be a positive integer string");
    max = BigInt(proof.ceiling);
  } catch (e) {
    add("MALFORMED_INPUT", false, e.message);
    return finish();
  }
  if (max >= 1n << BigInt(proof.bits)) {
    add("MALFORMED_INPUT", false, `ceiling must be < 2^${proof.bits}`);
    return finish();
  }
  add("CONTEXT_PRESENT", typeof proof.context === "string" && proof.context.length > 0, "proof context");

  verifyRange({ commitment: decodePointOrNull(proof.amountCommitment), range: proof.range ?? {}, bits: proof.bits, add });
  verifyRange({ commitment: decodePointOrNull(proof.complementCommitment), range: proof.complementRange ?? {}, bits: proof.bits, add });

  try {
    const amount = decodePoint(proof.amountCommitment);
    const complement = decodePoint(proof.complementCommitment);
    const expected = extMul(BASE, max);
    add("COMPLEMENT_LINK", encodePoint(extAdd(amount, complement)) === encodePoint(expected), "amount + complement commits to the ceiling");
  } catch {
    add("COMPLEMENT_LINK", false, "commitments are malformed");
  }

  return finish();
}

function decodePointOrNull(hex) {
  try {
    return decodePoint(hex);
  } catch {
    return [0n, 1n, 1n, 0n];
  }
}

/** The public commitment for an amount, for tests and external anchoring. */
export function commitmentHex(value, blindingHex) {
  return encodePoint(pedersenCommit(BigInt(value), decodeScalar(blindingHex)));
}

/* ------------------------------------------------ issuer-attested amount proof
 *
 * Closes the "attested by the holder" gap without a SNARK: the GUARD (the
 * issuer that knows the receipt's amount) verifies the Pedersen opening and
 * signs an attestation over the commitment and the receipt digest. A verifier
 * then checks:
 *
 *   issuer signature over { receiptDigest, commitment, window }
 *   + range proof on that same commitment
 *   = the receipt's amount is within the ceiling, in zero knowledge,
 *     without trusting the holder's word for which amount was committed.
 *
 * The guard never reveals the amount or the blinding; the attestation carries
 * only the commitment and the receipt digest.
 */

export const ATTESTATION_KIND = "AMOUNT_ATTESTATION";
export const ATTESTATION_FIELDS = Object.freeze([
  "v",
  "kind",
  "receiptDigest",
  "commitment",
  "issuedAt",
  "expiresAt",
  "digest",
  "signature",
]);

function attestationCore(input) {
  return {
    v: ZKP_VERSION,
    kind: ATTESTATION_KIND,
    receiptDigest: input.receiptDigest,
    commitment: input.commitment,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
}

/**
 * Issuer side: check the opening against the authorization amount, then sign.
 *
 * @param {object} args
 * @param {object} args.authorization  guard envelope (amount + receipt digest)
 * @param {string} args.commitment     the Pedersen commitment (hex point)
 * @param {string} args.blinding       the opening's blinding scalar (hex)
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.issuer
 * @param {number} args.nowSeconds
 * @param {number} [args.ttlSeconds=600]
 */
export function attestAmountCommitment({ authorization, commitment, blinding, issuer, nowSeconds, ttlSeconds = 600 } = {}) {
  const fail = (code, error) => ({ ok: false, code, error, attestation: null });

  if (!authorization || authorization.kind !== "AUTHORIZATION" || typeof authorization.amount !== "string") {
    return fail("MALFORMED_INPUT", "a guard authorization envelope is required");
  }
  let amountStroops;
  try {
    const [whole, fraction = ""] = authorization.amount.split(".");
    if (!/^(0|[1-9]\d*)$/.test(whole) || (fraction && !/^\d{1,7}$/.test(fraction))) throw new Error("bad amount");
    amountStroops = BigInt(whole) * 10_000_000n + BigInt((fraction + "0000000").slice(0, 7) || "0");
  } catch {
    return fail("MALFORMED_INPUT", "authorization.amount is not a valid PI amount");
  }
  const receiptDigest = authorization.receipt?.digest;
  if (typeof receiptDigest !== "string" || !/^[0-9a-f]{64}$/.test(receiptDigest)) {
    return fail("MALFORMED_INPUT", "authorization has no receipt digest");
  }
  let blindingScalar;
  let expected;
  try {
    blindingScalar = decodeScalar(blinding);
    expected = encodePoint(pedersenCommit(amountStroops, blindingScalar));
  } catch (e) {
    return fail("MALFORMED_INPUT", `opening: ${e.message}`);
  }
  if (expected !== commitment) {
    return fail("OPENING_MISMATCH", "the commitment does not open to the authorized amount");
  }
  if (!issuer || typeof issuer.sign !== "function" || typeof issuer.publicKeyHex !== "string" || !/^[0-9a-f]{64}$/.test(issuer.publicKeyHex)) {
    return fail("MALFORMED_INPUT", "issuer must be { publicKeyHex, sign(bytes) }");
  }
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0 || !Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
    return fail("MALFORMED_INPUT", "nowSeconds/ttlSeconds are invalid");
  }

  const core = attestationCore({ receiptDigest, commitment, issuedAt: nowSeconds, expiresAt: nowSeconds + ttlSeconds });
  const bytes = new TextEncoder().encode(canonicalJson(core));
  const digest = sha256HexOf(core);
  let signature;
  try {
    signature = issuer.sign(bytes);
  } catch (e) {
    return fail("MALFORMED_INPUT", `issuer.sign failed: ${e.message}`);
  }
  if (typeof signature !== "string" || !/^[0-9a-f]{128}$/.test(signature)) {
    return fail("MALFORMED_INPUT", "issuer.sign must return 64 bytes of lowercase hex");
  }
  return { ok: true, code: null, error: null, attestation: { ...core, digest, signature } };
}

function sha256HexOf(value) {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

/**
 * Verifier side: attestation signature, window, commitment match and range.
 *
 * @param {object} args
 * @param {object} args.attestation
 * @param {object} args.rangeProof     from proveAmountWithinCeiling()
 * @param {string[]|string} args.issuerPublicKeys
 * @param {number} args.nowSeconds
 * @param {(publicKeyHex:string, message:Uint8Array, signatureHex:string)=>boolean} [args.signatureVerifier]
 */
export function verifyAmountAttestation({ attestation, rangeProof, issuerPublicKeys, nowSeconds, signatureVerifier } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  if (!attestation || typeof attestation !== "object") {
    add("MALFORMED_INPUT", false, "attestation is required");
    return finish();
  }
  const keys = Object.keys(attestation).sort();
  const expected = [...ATTESTATION_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((field) => !keys.includes(field))) {
    add("MALFORMED_INPUT", false, `attestation must contain exactly: ${ATTESTATION_FIELDS.join(", ")}`);
    return finish();
  }
  if (attestation.v !== ZKP_VERSION || attestation.kind !== ATTESTATION_KIND) {
    add("MALFORMED_INPUT", false, "wrong attestation version or kind");
    return finish();
  }
  const core = attestationCore(attestation);
  let bytes;
  try {
    bytes = new TextEncoder().encode(canonicalJson(core));
  } catch {
    add("MALFORMED_INPUT", false, "attestation core is not canonical");
    return finish();
  }
  add("DIGEST_MATCH", sha256HexOf(core) === attestation.digest, "attestation digest");

  const pinned = (Array.isArray(issuerPublicKeys) ? issuerPublicKeys : issuerPublicKeys ? [issuerPublicKeys] : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.publicKeyHex))
    .filter((key) => typeof key === "string" && /^[0-9a-f]{64}$/.test(key.toLowerCase()))
    .map((key) => key.toLowerCase());
  if (!pinned.length) {
    add("ISSUER_KEY_NOT_PINNED", false, "no pinned issuer key was supplied");
    return finish();
  }
  const verifyFn = signatureVerifier || ((publicKeyHex, message, signatureHex) => {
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
  if (typeof attestation.signature === "string" && /^[0-9a-f]{128}$/.test(attestation.signature)) {
    signatureOk = pinned.some((key) => verifyFn(key, bytes, attestation.signature));
  }
  add("SIGNATURE_VALID", signatureOk, "attestation signed by a pinned issuer key");

  add("NOT_EXPIRED", Number.isSafeInteger(nowSeconds) && nowSeconds <= attestation.expiresAt && nowSeconds >= attestation.issuedAt, "attestation window");

  add(
    "COMMITMENT_MATCH",
    rangeProof && typeof rangeProof === "object" && rangeProof.amountCommitment === attestation.commitment,
    "the range proof is about the attested commitment"
  );

  if (rangeProof && typeof rangeProof === "object") {
    const range = verifyAmountWithinCeiling({ proof: rangeProof });
    for (const check of range.checks) add(`RANGE_${check.id}`, check.ok, check.detail);
  } else {
    add("RANGE_MISSING", false, "a range proof is required");
  }

  return finish();
}

export { H as PEDERSEN_H, BASE as ED25519_BASE, L as GROUP_ORDER };
