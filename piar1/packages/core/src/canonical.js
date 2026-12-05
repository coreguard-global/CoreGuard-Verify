/**
 * PIAR/1 canonical JSON and domain-separated hashing.
 *
 * Deterministic encoding is the base of every commitment in this repository.
 * The rules are deliberately narrow:
 *   - null / true / false
 *   - strings (JSON escaped)
 *   - safe integers only (money and large integers MUST be strings)
 *   - arrays in order
 *   - plain objects with keys sorted by UTF-16 code unit order
 *
 * Non-plain objects (Date, Map, class instances), `undefined`, bigint, floats
 * and non-finite numbers FAIL CLOSED. There is exactly one byte encoding for
 * one logical value, which is what receipts are signed over.
 *
 * Upstream note: the rules follow CoreGuard's CGEP/1 canonical encoder
 * (MIT, commit e3046b8) with the Pi-specific address rules removed, because
 * Pi addresses are Stellar StrKey strings ("G...") and must never be
 * lowercased or coerced.
 */

import { sha256Bytes, sha256Hex, utf8Bytes, bytesToHex } from "./sha256.js";

export const CANONICAL_PROFILE = "PIAR/1";

const encoder = new TextEncoder();

export function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function canonicalJson(value) {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "boolean") return value ? "true" : "false";
  if (t === "string") return JSON.stringify(value);
  if (t === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      throw new TypeError("canonicalJson: only integers are allowed; money must be a decimal string");
    }
    if (!Number.isSafeInteger(value)) {
      throw new TypeError("canonicalJson: unsafe integer; pass large integers as decimal strings");
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    const parts = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      if (value[i] === undefined) throw new TypeError("canonicalJson: undefined array element");
      parts[i] = canonicalJson(value[i]);
    }
    return "[" + parts.join(",") + "]";
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      if (value[key] === undefined) throw new TypeError(`canonicalJson: undefined value at "${key}"`);
      parts.push(JSON.stringify(key) + ":" + canonicalJson(value[key]));
    }
    return "{" + parts.join(",") + "}";
  }
  throw new TypeError(`canonicalJson: unsupported value type "${t}"`);
}

export function canonicalEquals(a, b) {
  try {
    return canonicalJson(a) === canonicalJson(b);
  } catch {
    return false;
  }
}

/**
 * H(domain || 0x00 || canonicalJson(value)).
 *
 * The NUL separator makes the domain unambiguous: no domain+data pair can
 * collide with a different split that happens to concatenate to the same
 * bytes.
 */
export function domainDigest(domain, value) {
  if (typeof domain !== "string" || domain.length === 0) {
    throw new TypeError("domainDigest: domain must be a non-empty string");
  }
  const data = encoder.encode(canonicalJson(value));
  const prefix = encoder.encode(domain);
  const combined = new Uint8Array(prefix.length + 1 + data.length);
  combined.set(prefix, 0);
  combined[prefix.length] = 0;
  combined.set(data, prefix.length + 1);
  return bytesToHex(sha256Bytes(combined));
}

export function domainHash(domain, value) {
  return "0x" + domainDigest(domain, value);
}

export function digestHex(domain, value) {
  return domainDigest(domain, value);
}

export { sha256Hex, utf8Bytes, bytesToHex };

/** Strict base64url (no padding) used by the #v1. bundle links. */
export function bytesToBase64Url(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("bytesToBase64Url expects a Uint8Array");
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(text) {
  if (typeof text !== "string") throw new TypeError("base64UrlToBytes expects a string");
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new TypeError("base64UrlToBytes: invalid characters");
  let base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const pad = base64.length % 4;
  if (pad === 1) throw new TypeError("base64UrlToBytes: invalid length");
  if (pad) base64 += "=".repeat(4 - pad);
  let binary;
  try {
    binary = atob(base64);
  } catch {
    throw new TypeError("base64UrlToBytes: invalid encoding");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
