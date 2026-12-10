// canonical.mjs — total, injective canonical JSON for hashing.
//
// Why this module exists
// ---------------------
// A receipt is only tamper-evident if the bytes that were hashed are exactly
// the bytes a verifier re-hashes. The original encoder ("sorted keys, then
// JSON.stringify leaves") was deterministic but *not total or injective*:
//
//   { a: undefined, b: 1 }   ->  {"b":1}     (undefined silently dropped)
//   { a: () => 1 }           ->  {"a":null}  (function stringified to null)
//   { a: NaN }               ->  {"a":null}  (same as null)
//   { a: -0 }                ->  {"a":0}     (same as +0)
//
// Two different payloads could therefore share a digest. This encoder throws
// on every value outside the supported domain instead of aliasing it, and it
// tags the scalar types so no supported value collides with another.
//
// Encoding (deterministic; injective on the supported domain):
//   null            -> null
//   true / false    -> b:1 / b:0
//   string          -> JSON.stringify(string)
//   finite number   -> n:<String(v)>             (-0 keeps its sign)
//   array           -> [ ...comma separated... ]
//   plain object    -> { "key":value,... }        keys sorted by code unit
//
// Unsupported (throws TypeError): undefined, functions, symbols, bigint,
// NaN, +/-Infinity, and any non-plain object (Date, Map, Set, class instance,
// Buffer...). Callers must serialise those explicitly, which keeps the
// commitment honest instead of silently changing the value.
//
// Note on 1 vs 1.0: in JavaScript they are the same number (`1 === 1.0`),
// so they *should* encode identically. Types that JSON cannot round-trip
// (e.g. a decimal string vs its numeric value) stay distinct because the
// string and number tags differ.

import { createHash } from 'node:crypto';

/** True for objects that JSON can represent without a toJSON hook. */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null) return true;
  // `Object.create(null)` and object literals are covered above. A toJSON
  // hook would make the encoding depend on hidden behaviour, so it is refused.
  return false;
}

function encode(v, path) {
  if (v === null) return 'null';
  const t = typeof v;
  if (t === 'string') return JSON.stringify(v);
  if (t === 'boolean') return v ? 'b:1' : 'b:0';
  if (t === 'number') {
    if (!Number.isFinite(v)) throw new TypeError(`canonical: non-finite number at ${path}`);
    // Object.is distinguishes -0 from +0; String(-0) is "0" otherwise.
    return Object.is(v, -0) ? 'n:-0' : `n:${String(v)}`;
  }
  if (t !== 'object') throw new TypeError(`canonical: unsupported type ${t} at ${path}`);
  if (Array.isArray(v)) return '[' + v.map((item, i) => encode(item, `${path}[${i}]`)).join(',') + ']';
  if (!isPlainObject(v)) {
    const name = v?.constructor?.name || 'object';
    throw new TypeError(`canonical: unsupported object (${name}) at ${path}`);
  }
  const keys = Object.keys(v).sort();
  for (const k of keys) {
    if (v[k] === undefined) throw new TypeError(`canonical: undefined value for key ${JSON.stringify(k)} at ${path}`);
  }
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + encode(v[k], `${path}.${k}`)).join(',') + '}';
}

/** Total, injective canonical encoding. Throws on unsupported input. */
export function canonical(value) {
  return encode(value, '$');
}

/** SHA-256 of the canonical encoding, hex. */
export function canonicalDigest(value) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

/**
 * The v1 encoder, kept only to verify receipts issued before schema v2.
 * Never use it to build new commitments: it is the non-injective form that
 * schema v2 replaced.
 */
export function canonicalV1(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalV1).join(',') + ']';
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalV1(value[k])).join(',') + '}';
}
