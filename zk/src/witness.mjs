/**
 * Build the exact witness JSON for the RZKB/1 circuit.
 *
 * Everything is checked in plain JavaScript before a witness is produced: the
 * opening must hash to the guard-signed binding digest and the amount must be
 * within the ceiling. A mismatch fails here instead of producing a proof that
 * can only fail.
 */

import { createHash } from "node:crypto";

import { bindingPreimage } from "../../robot/packages/core/src/robot-zk-binding.js";

const HEX64 = /^[0-9a-f]{64}$/;
const INTEGER = /^(0|[1-9]\d*)$/;

export function bytesToBits(bytes) {
  const bits = new Array(bytes.length * 8);
  for (let i = 0; i < bytes.length; i += 1) {
    for (let j = 0; j < 8; j += 1) bits[i * 8 + j] = (bytes[i] >> (7 - j)) & 1;
  }
  return bits;
}

export function hexToBytes(hex) {
  return [...Buffer.from(hex, "hex")];
}

export function buildCircuitInput({ binding, opening, ceiling } = {}) {
  if (!binding || typeof binding !== "object") throw new TypeError("a signed binding is required");
  if (!opening || typeof opening !== "object") throw new TypeError("an opening (amount + salt) is required");
  if (!HEX64.test(binding.receiptDigest ?? "") || !HEX64.test(binding.bindingDigest ?? "")) {
    throw new TypeError("receiptDigest/bindingDigest must be 32 bytes of lowercase hex");
  }
  if (typeof opening.amountStroops !== "string" || !INTEGER.test(opening.amountStroops)) {
    throw new TypeError("opening.amountStroops must be a canonical integer string");
  }
  if (typeof ceiling !== "string" || !INTEGER.test(ceiling)) {
    throw new TypeError("ceiling must be a canonical integer string");
  }
  if (BigInt(opening.amountStroops) > BigInt(ceiling)) {
    throw new RangeError(`amount ${opening.amountStroops} is over the ceiling ${ceiling}; no proof exists`);
  }

  const preimage = bindingPreimage({
    receiptDigest: binding.receiptDigest,
    amountStroops: opening.amountStroops,
    saltHex: opening.saltHex,
  });
  const digest = createHash("sha256").update(preimage).digest("hex");
  if (digest !== binding.bindingDigest) {
    throw new Error("the opening does not open the signed binding digest");
  }

  return {
    receiptDigest: hexToBytes(binding.receiptDigest),
    bindingDigest: hexToBytes(binding.bindingDigest),
    ceiling,
    amount: opening.amountStroops,
    salt: hexToBytes(opening.saltHex),
  };
}

/** Public signals in the circuit's declaration order: receipt, binding, ceiling. */
export function expectedPublicSignals({ binding, ceiling }) {
  return [...hexToBytes(binding.receiptDigest), ...hexToBytes(binding.bindingDigest), String(ceiling)];
}

export function samePublicSignals(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  return actual.every((value, index) => String(value) === String(expected[index]));
}
