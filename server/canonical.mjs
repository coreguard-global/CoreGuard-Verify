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

/* ---------------------------------------------------------- lexical mode
 *
 * Value-canonical encoding (above) identifies 1 and 1.0, because in
 * JavaScript they are the same number. That is the correct behaviour for
 * producers hashing JS values. But a producer signing *raw JSON text*
 * (another language, a curl payload, a stored document) may care about the
 * exact number spelling it emitted. Lexical mode covers that producer:
 * it parses JSON text strictly (duplicate keys and malformed numbers are
 * refused), normalizes key order and whitespace, decodes strings by value,
 * and preserves each number's lexeme verbatim — so 1, 1.0, 1.00 and 1e0
 * are four distinct encodings, while '{"b":1,"a":2}' and '{ "a" : 2,
 * "b" : 1 }' are the same. For values produced by JSON.stringify the two
 * modes agree, because stringify already emits minimal number spellings.
 */

class RawNumber {
  constructor(lexeme) {
    this.lexeme = lexeme;
  }
}

const JSON_NUMBER_RE = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

/** Strict JSON parser that preserves number lexemes. Throws on any malformation. */
export function parseJsonStrict(text) {
  if (typeof text !== 'string') throw new TypeError('canonical: JSON text must be a string');
  let pos = 0;
  const len = text.length;
  const fail = (msg) => {
    throw new SyntaxError(`canonical: invalid JSON at offset ${pos}: ${msg}`);
  };
  const skipWs = () => {
    while (pos < len && (text[pos] === ' ' || text[pos] === '\t' || text[pos] === '\n' || text[pos] === '\r')) pos += 1;
  };
  function parseString() {
    const start = pos;
    pos += 1;
    while (pos < len) {
      const ch = text[pos];
      if (ch === '\\') {
        pos += 2;
        continue;
      }
      if (ch === '"') {
        pos += 1;
        try {
          return JSON.parse(text.slice(start, pos));
        } catch {
          fail('bad string token');
        }
      }
      if (ch < ' ') fail('control character in string');
      pos += 1;
    }
    fail('unterminated string');
  }
  function parseNumber() {
    const start = pos;
    while (pos < len && /[-0-9.eE+]/.test(text[pos])) pos += 1;
    const lexeme = text.slice(start, pos);
    if (!JSON_NUMBER_RE.test(lexeme)) fail(`bad number ${JSON.stringify(lexeme)}`);
    return new RawNumber(lexeme);
  }
  function parseValue(depth) {
    if (depth > 512) fail('too deeply nested');
    skipWs();
    if (pos >= len) fail('unexpected end of input');
    const ch = text[pos];
    if (ch === '{') {
      pos += 1;
      const obj = Object.create(null);
      const seen = new Set();
      skipWs();
      if (text[pos] === '}') {
        pos += 1;
        return obj;
      }
      while (true) {
        skipWs();
        if (text[pos] !== '"') fail('object key must be a string');
        const key = parseString();
        if (seen.has(key)) fail(`duplicate key ${JSON.stringify(key)}`);
        seen.add(key);
        skipWs();
        if (text[pos] !== ':') fail('expected : after object key');
        pos += 1;
        obj[key] = parseValue(depth + 1);
        skipWs();
        if (text[pos] === ',') {
          pos += 1;
          continue;
        }
        if (text[pos] === '}') {
          pos += 1;
          return obj;
        }
        fail('expected , or } in object');
      }
    }
    if (ch === '[') {
      pos += 1;
      const arr = [];
      skipWs();
      if (text[pos] === ']') {
        pos += 1;
        return arr;
      }
      while (true) {
        arr.push(parseValue(depth + 1));
        skipWs();
        if (text[pos] === ',') {
          pos += 1;
          continue;
        }
        if (text[pos] === ']') {
          pos += 1;
          return arr;
        }
        fail('expected , or ] in array');
      }
    }
    if (ch === '"') return parseString();
    if (text.startsWith('true', pos)) {
      pos += 4;
      return true;
    }
    if (text.startsWith('false', pos)) {
      pos += 5;
      return false;
    }
    if (text.startsWith('null', pos)) {
      pos += 4;
      return null;
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber();
    fail(`unexpected character ${JSON.stringify(ch)}`);
  }
  const value = parseValue(0);
  skipWs();
  if (pos !== len) fail('trailing characters after value');
  return value;
}

function encodeLexical(v, path) {
  if (v instanceof RawNumber) return `n:${v.lexeme}`;
  if (v === null) return 'null';
  const t = typeof v;
  if (t === 'string') return JSON.stringify(v);
  if (t === 'boolean') return v ? 'b:1' : 'b:0';
  if (t === 'number') {
    if (!Number.isFinite(v)) throw new TypeError(`canonical: non-finite number at ${path}`);
    return Object.is(v, -0) ? 'n:-0' : `n:${String(v)}`;
  }
  if (Array.isArray(v)) return '[' + v.map((item, i) => encodeLexical(item, `${path}[${i}]`)).join(',') + ']';
  const keys = Object.keys(v).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + encodeLexical(v[k], `${path}.${k}`)).join(',') + '}';
}

/**
 * Canonical encoding of raw JSON text with number lexemes preserved:
 * 1, 1.0, 1.00 and 1e0 are distinct; key order and whitespace are not.
 * Throws on malformed JSON, duplicate keys and bad numbers.
 */
export function canonicalJsonText(text) {
  return encodeLexical(parseJsonStrict(text), '$');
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
