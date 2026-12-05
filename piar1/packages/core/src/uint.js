/**
 * PIAR/1 canonical unsigned integer helpers.
 *
 * Derived from CoreGuard's CGEP/1 uint module (MIT, commit e3046b8). The
 * failure modes it closes are the same: JS Numbers silently round above
 * 2^53-1, negative integers are not unsigned, and "0x00ff" / "007" spell the
 * same number differently. Every supported input collapses to one decimal
 * string, and anything else throws.
 */

export const UINT256_MAX_BI =
  0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffn;
export const UINT64_MAX_BI = 0xffffffffffffffffn;
export const UINT256_MAX = String(UINT256_MAX_BI);
export const UINT64_MAX = String(UINT64_MAX_BI);

const HEX_UINT_RE = /^0[xX][0-9a-fA-F]+$/;
const DEC_UINT_RE = /^\d+$/;

export function canonicalUintString(value) {
  let big;
  if (typeof value === "bigint") {
    big = value;
  } else if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new TypeError("uint: non-integer number");
    }
    if (value < 0) throw new TypeError("uint: negative number");
    if (!Number.isSafeInteger(value)) {
      throw new TypeError("uint: unsafe JS Number (>2^53); pass a decimal string");
    }
    big = BigInt(value);
  } else if (typeof value === "string") {
    const s = value.trim();
    if (s === "") throw new TypeError("uint: empty string");
    if (HEX_UINT_RE.test(s)) big = BigInt(s);
    else if (DEC_UINT_RE.test(s)) big = BigInt(s);
    else throw new TypeError(`uint: unsupported integer string "${s}"`);
  } else {
    throw new TypeError(`uint: unsupported type ${typeof value}`);
  }

  if (big < 0n) throw new TypeError("uint: negative value");
  if (big > UINT256_MAX_BI) throw new TypeError("uint: exceeds uint256 range");
  return big.toString();
}

export function isCanonicalUintString(value) {
  if (typeof value !== "string") return false;
  if (!DEC_UINT_RE.test(value)) return false;
  if (value.length > 1 && value.startsWith("0")) return false;
  try {
    return BigInt(value) <= UINT256_MAX_BI;
  } catch {
    return false;
  }
}

/**
 * Guard for security-critical integers. JS Numbers are rejected outright:
 * by the time a Number literal reaches this function it may already have been
 * rounded silently, so no Number can be trusted. Strings and bigint are
 * accepted, validated, and normalized to canonical decimal.
 */
export function securityUint(name, value) {
  if (typeof value === "number") {
    throw new TypeError(
      `securityUint("${name}"): JS Number is forbidden; pass a decimal string or bigint`
    );
  }
  if (typeof value === "string") {
    if (value === "") throw new TypeError("uint: empty string");
    if (HEX_UINT_RE.test(value)) {
      if (BigInt(value) > UINT256_MAX_BI) throw new TypeError("uint: exceeds uint256 range");
      return value;
    }
    if (DEC_UINT_RE.test(value)) {
      if (value.length > 1 && value.startsWith("0")) {
        throw new TypeError(`uint: non-canonical decimal spelling "${value}"`);
      }
      if (BigInt(value) > UINT256_MAX_BI) throw new TypeError("uint: exceeds uint256 range");
      return value;
    }
    throw new TypeError(`uint: unsupported integer string "${value}"`);
  }
  if (typeof value === "bigint") {
    if (value < 0n) throw new TypeError("uint: negative value");
    if (value > UINT256_MAX_BI) throw new TypeError("uint: exceeds uint256 range");
    return value.toString();
  }
  throw new TypeError(`uint: unsupported type ${typeof value}`);
}

export function uintToBigInt(value) {
  return BigInt(canonicalUintString(value));
}
