import test from "node:test";
import assert from "node:assert/strict";

import {
  canonicalJson,
  canonicalEquals,
  domainDigest,
  domainHash,
  bytesToBase64Url,
  base64UrlToBytes,
  isPlainObject,
} from "../packages/core/src/canonical.js";
import { sha256Hex, sha256Bytes, bytesToHex, hexToBytes } from "../packages/core/src/sha256.js";
import {
  canonicalUintString,
  isCanonicalUintString,
  securityUint,
  UINT256_MAX,
} from "../packages/core/src/uint.js";

test("sha256 known-answer vectors", () => {
  assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(
    sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
    "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
  );
});

test("bytes and hex round trip", () => {
  const bytes = Uint8Array.from([0, 1, 15, 16, 127, 128, 255]);
  assert.equal(bytesToHex(bytes), "00010f107f80ff");
  assert.deepEqual(hexToBytes("00010f107f80ff"), bytes);
  assert.throws(() => hexToBytes("0"), /invalid hex/);
  assert.throws(() => sha256Bytes("abc"), /Uint8Array/);
});

test("canonical JSON sorts keys and normalizes integers", () => {
  assert.equal(canonicalJson({ b: 2, a: 1 }), '{"a":1,"b":2}');
  assert.equal(canonicalJson([3, "x", true, null]), '[3,"x",true,null]');
  assert.equal(canonicalJson({ nested: { z: 0, a: "é" } }), '{"nested":{"a":"é","z":0}}');
  assert.equal(canonicalJson({ a: 1, b: 2 }), canonicalJson({ b: 2, a: 1 }));
  assert.notEqual(canonicalJson({ a: 1, b: 2 }), canonicalJson({ a: 1, b: 3 }));
  assert.equal(canonicalEquals({ a: 1, b: [2] }, { b: [2], a: 1 }), true);
});

test("canonical JSON fails closed on ambiguous values", () => {
  assert.throws(() => canonicalJson(1.5), /only integers/);
  assert.throws(() => canonicalJson(Number.MAX_SAFE_INTEGER + 1), /unsafe integer/);
  assert.throws(() => canonicalJson(undefined), /unsupported/);
  assert.throws(() => canonicalJson({ a: undefined }), /undefined value/);
  assert.throws(() => canonicalJson([undefined]), /undefined array element/);
  assert.throws(() => canonicalJson(new Date()), /unsupported/);
  assert.throws(() => canonicalJson(new Map()), /unsupported/);
  assert.throws(() => canonicalJson(10n), /unsupported/);
  assert.equal(isPlainObject(Object.create(null)), true);
  assert.equal(isPlainObject(new Date()), false);
});

test("domain hashing is separated and deterministic", () => {
  const a = domainDigest("PIAR/1:TEST-A", { x: 1 });
  const b = domainDigest("PIAR/1:TEST-B", { x: 1 });
  assert.equal(a, domainDigest("PIAR/1:TEST-A", { x: 1 }));
  assert.notEqual(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(domainHash("PIAR/1:TEST-A", { x: 1 }), "0x" + a);
  // A NUL separator means domain/data splits cannot collide.
  assert.notEqual(domainDigest("AB", { c: 1 }), domainDigest("A", { b: "C" }));
});

test("base64url round trips arbitrary bytes", () => {
  for (const length of [0, 1, 2, 3, 31, 256]) {
    const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) % 256);
    assert.deepEqual(base64UrlToBytes(bytesToBase64Url(bytes)), bytes);
  }
  assert.throws(() => base64UrlToBytes("!!!!"), /invalid characters/);
});

test("uint canonicalization", () => {
  assert.equal(canonicalUintString("0xde0b6b3a7640000"), "1000000000000000000");
  assert.equal(canonicalUintString(42), "42");
  assert.equal(canonicalUintString(42n), "42");
  assert.equal(canonicalUintString(UINT256_MAX), UINT256_MAX);
  assert.throws(() => canonicalUintString(10 ** 18), /unsafe JS Number/);
  assert.throws(() => canonicalUintString(-1), /negative/);
  assert.throws(() => canonicalUintString("0x"), /unsupported/);
  assert.throws(() => canonicalUintString("1e3"), /unsupported/);
  assert.equal(isCanonicalUintString("007"), false);
  assert.equal(isCanonicalUintString("7"), true);
});

test("securityUint rejects JS Numbers outright", () => {
  assert.throws(() => securityUint("amount", 1), /JS Number is forbidden/);
  assert.equal(securityUint("amount", "100"), "100");
  assert.equal(securityUint("amount", "0x10"), "0x10");
  assert.equal(securityUint("amount", 10n), "10");
  assert.throws(() => securityUint("amount", "007"), /non-canonical/);
  assert.throws(() => securityUint("amount", "-1"), /unsupported/);
});
