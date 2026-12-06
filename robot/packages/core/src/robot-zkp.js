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
export function proveAmountWithinCeiling({ amount, ceiling, bits = DEFAULT_BITS, context = "" } = {}) {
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

  const blinding = randomScalar();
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

export { H as PEDERSEN_H, BASE as ED25519_BASE, L as GROUP_ORDER };
