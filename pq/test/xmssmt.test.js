import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  XMSSMT_ALGORITHMS,
  XmssMtError,
  createXmssmtStateFile,
  decodeXmssmtPublicKey,
  encodeXmssmtPublicKey,
  generateXmssmtKeyPair,
  loadXmssmtStateFile,
  parseXmssmtState,
  serializeXmssmtState,
  signWithXmssmtStateFile,
  xmssmtPublicKeyFromState,
  xmssmtSignatureLength,
  xmssmtSign,
  xmssmtVerify,
} from "../src/xmssmt.js";

const SEEDS = {
  secretSeedHex: "11".repeat(32),
  skPrfHex: "22".repeat(32),
  publicSeedHex: "33".repeat(32),
};
const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

test("deterministic regression vector (h=4 d=2 custom set, RFC 8391 hypertree)", () => {
  const { state, publicKey } = generateXmssmtKeyPair({ h: 4, d: 2, seeds: SEEDS });
  assert.equal(publicKey.algorithm, "XMSSMT-SHA2_4/2_256-custom");
  assert.equal(publicKey.oid, null);
  assert.equal(publicKey.rootHex, "a7eb36a73180cb081f9e9696b9b92624fe537218eb70ada1b000703544efb173");

  const { signature, idx } = xmssmtSign(state, "coreguard-xmssmt-vector");
  assert.equal(idx, "0");
  assert.equal(state.idx, "1");
  assert.equal(signature.length, 4449);
  assert.equal(signature.subarray(0, 1).toString("hex"), "00"); // ceil(4/8) = 1 index byte
  assert.equal(sha256Hex(signature), "c1cf93ab0570bf5c80788a03c3e8aa4b8844a903a3a4b7e0a614c5430aa63131");
  assert.equal(xmssmtVerify(publicKey, "coreguard-xmssmt-vector", signature), true);
});

test("RFC 8391 section 5.4 sizes and OID public-key byte form", () => {
  const expected = {
    "20/2": 4963,
    "20/4": 9251,
    "40/2": 5605,
    "40/4": 9893,
    "40/8": 18469,
    "60/3": 8392,
    "60/6": 14824,
    "60/12": 27688,
  };
  for (const [key, size] of Object.entries(expected)) {
    const [h, d] = key.split("/").map(Number);
    assert.equal(xmssmtSignatureLength(h, d), size, `${key} signature length`);
    const set = XMSSMT_ALGORITHMS[key];
    assert.equal(set.oid, Object.keys(expected).indexOf(key) + 1);
  }

  const pk = {
    v: 1,
    algorithm: "XMSSMT-SHA2_20/2_256",
    h: 20,
    d: 2,
    hPrime: 10,
    oid: 1,
    rootHex: "ab".repeat(32),
    seedHex: "cd".repeat(32),
  };
  const encoded = encodeXmssmtPublicKey(pk);
  assert.equal(encoded.length, 68);
  assert.equal(encoded.subarray(0, 4).toString("hex"), "00000001");
  assert.deepEqual(decodeXmssmtPublicKey(encoded), pk);
  const custom = { ...pk, algorithm: "XMSSMT-SHA2_8/2_256-custom", h: 8, d: 2, hPrime: 4, oid: null };
  assert.throws(
    () => encodeXmssmtPublicKey(custom),
    (err) => err instanceof XmssMtError && err.code === "NO_OID",
  );
});

test("successive signatures burn successive one-time keys across layers", () => {
  const { state, publicKey } = generateXmssmtKeyPair({ h: 8, d: 4, seeds: SEEDS });
  const first = xmssmtSign(state, "same message");
  const second = xmssmtSign(state, "same message");
  assert.equal(first.idx, "0");
  assert.equal(second.idx, "1");
  assert.equal(state.idx, "2");
  assert.equal(first.signature.equals(second.signature), false);
  assert.equal(xmssmtVerify(publicKey, "same message", first.signature), true);
  assert.equal(xmssmtVerify(publicKey, "same message", second.signature), true);
});

test("signatures verify across the whole index space, including tree boundaries", () => {
  // h=8, d=2 => 4-bit leaves, 16 trees on the bottom layer; idx 15|16 and 255
  // cross a tree boundary and force the parent layer to sign a new root.
  const { state, publicKey } = generateXmssmtKeyPair({ h: 8, d: 2, seeds: SEEDS });
  const wanted = new Set([0, 1, 15, 16, 17, 254, 255]);
  const signed = [];
  for (let idx = 0; idx <= 255; idx++) {
    const { signature, idx: used } = xmssmtSign(state, `message ${idx}`);
    signed.push([used, signature]);
    if (wanted.has(Number(used))) {
      assert.equal(xmssmtVerify(publicKey, `message ${idx}`, signature), true, `idx ${used}`);
    }
  }
  assert.equal(state.idx, "256");
  // Every signature stays bound to its own message and index.
  assert.equal(xmssmtVerify(publicKey, "message 0", signed[1][1]), false);
  assert.equal(xmssmtVerify(publicKey, "message 1", signed[0][1]), false);
});

test("tamper matrix: message, r, WOTS, auth, index and truncation all fail closed", () => {
  const { state, publicKey } = generateXmssmtKeyPair({ h: 8, d: 2, seeds: SEEDS });
  const message = "coreguard xmssmt tamper";
  const { signature } = xmssmtSign(state, message);
  const N = 32;
  const idxLen = 1;

  const flip = (offset) => {
    const copy = Buffer.from(signature);
    copy[offset] ^= 0x01;
    return copy;
  };

  assert.equal(xmssmtVerify(publicKey, message, flip(0)), false, "index byte");
  assert.equal(xmssmtVerify(publicKey, message, flip(idxLen + 5)), false, "r");
  assert.equal(xmssmtVerify(publicKey, message, flip(idxLen + N + 7)), false, "WOTS signature");
  assert.equal(xmssmtVerify(publicKey, message, flip(idxLen + N + 67 * N + 9)), false, "auth path");
  assert.equal(xmssmtVerify(publicKey, message, signature.subarray(0, signature.length - 1)), false, "truncated");
  assert.equal(xmssmtVerify(publicKey, message, Buffer.concat([signature, Buffer.alloc(1)])), false, "extended");
  assert.equal(xmssmtVerify(publicKey, `${message}!`, signature), false, "different message");

  const other = generateXmssmtKeyPair({ h: 8, d: 2, seeds: { ...SEEDS, secretSeedHex: "44".repeat(32) } });
  assert.equal(xmssmtVerify(other.publicKey, message, signature), false, "wrong key");
  assert.equal(xmssmtVerify(null, message, signature), false, "no key");
  assert.equal(xmssmtVerify(publicKey, message, "not bytes"), false, "non-byte signature");
});

test("the layer count changes the key and the signature domain", () => {
  const two = generateXmssmtKeyPair({ h: 8, d: 2, seeds: SEEDS });
  const four = generateXmssmtKeyPair({ h: 8, d: 4, seeds: SEEDS });
  assert.notEqual(two.publicKey.rootHex, four.publicKey.rootHex);
  const { signature } = xmssmtSign(two.state, "layer binding");
  assert.equal(xmssmtVerify(four.publicKey, "layer binding", signature), false);
});

test("exhaustion refuses, burns nothing further and keeps the index", () => {
  const { state, publicKey } = generateXmssmtKeyPair({ h: 2, d: 1, seeds: SEEDS });
  for (let i = 0; i < 4; i++) {
    const { signature } = xmssmtSign(state, `m${i}`);
    assert.equal(xmssmtVerify(publicKey, `m${i}`, signature), true);
  }
  assert.equal(state.idx, "4");
  assert.throws(() => xmssmtSign(state, "one too many"), (err) => err instanceof XmssMtError && err.code === "XMSSMT_STATE_EXHAUSTED");
  assert.equal(state.idx, "4");
});

test("state MAC catches tampering, rollback and stray fields", () => {
  const { state } = generateXmssmtKeyPair({ h: 4, d: 2, seeds: SEEDS });
  const text = serializeXmssmtState(state);
  const parsed = parseXmssmtState(text);
  assert.equal(parsed.idx, "0");

  const hasCode = (code) => (err) => err instanceof XmssMtError && err.code === code;

  const tampered = JSON.parse(text);
  tampered.idx = "9";
  assert.throws(() => parseXmssmtState(tampered), hasCode("STATE_INTEGRITY"));

  const rolledBack = JSON.parse(text);
  rolledBack.rootHex = "ff".repeat(32);
  assert.throws(() => parseXmssmtState(rolledBack), hasCode("STATE_INTEGRITY"));

  const extra = JSON.parse(text);
  extra.note = "x";
  assert.throws(() => parseXmssmtState(extra), hasCode("MALFORMED_STATE"));
});

test("state file persists before release and advances across reloads", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-xmssmt-"));
  const path = join(dir, "xmssmt-state.json");
  try {
    const { publicKey } = createXmssmtStateFile(path, { h: 4, d: 2, seeds: SEEDS });
    assert.throws(() => createXmssmtStateFile(path, { h: 4, d: 2 }), /refusing to overwrite/);

    const first = signWithXmssmtStateFile(path, "file signature 1");
    assert.equal(first.idx, "0");
    assert.equal(loadXmssmtStateFile(path).idx, "1");
    assert.equal(xmssmtVerify(publicKey, "file signature 1", first.signature), true);

    const second = signWithXmssmtStateFile(path, "file signature 2");
    assert.equal(second.idx, "1");
    assert.equal(loadXmssmtStateFile(path).idx, "2");
    assert.deepEqual(xmssmtPublicKeyFromState(loadXmssmtStateFile(path)), publicKey);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a corrupted state file yields no signature (fail closed)", () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-xmssmt-bad-"));
  const path = join(dir, "xmssmt-state.json");
  try {
    createXmssmtStateFile(path, { h: 4, d: 2, seeds: SEEDS });
    const raw = JSON.parse(readFileSync(path, "utf8"));
    raw.idx = "3";
    writeFileSync(path, JSON.stringify(raw));
    assert.throws(
      () => signWithXmssmtStateFile(path, "never released"),
      (err) => err instanceof XmssMtError && err.code === "STATE_INTEGRITY",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("parameters are validated (d divides h, layer height bound, no silent wrap)", () => {
  assert.throws(() => generateXmssmtKeyPair({ h: 20, d: 3 }), /must divide h/);
  assert.throws(() => generateXmssmtKeyPair({ h: 60, d: 2 }), /at most 20/);
  assert.throws(() => generateXmssmtKeyPair({ h: 1, d: 1 }), /in \[2, 60\]/);
  assert.throws(() => xmssmtSignatureLength(20, 0), /in \[1, 12\]/);
});
