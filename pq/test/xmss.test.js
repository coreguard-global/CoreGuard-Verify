import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  createXmssStateFile,
  decodeXmssPublicKey,
  encodeXmssPublicKey,
  generateXmssKeyPair,
  loadXmssStateFile,
  parseXmssState,
  serializeXmssState,
  signWithXmssStateFile,
  xmssPublicKeyFromState,
  xmssSign,
  xmssVerify,
} from "../src/xmss.js";

const SEEDS = {
  secretSeedHex: "11".repeat(32),
  skPrfHex: "22".repeat(32),
  publicSeedHex: "33".repeat(32),
};
const sha256Hex = (buf) => createHash("sha256").update(buf).digest("hex");

test("deterministic regression vector (h=4 custom set, RFC 8391 construction)", () => {
  const { state, publicKey } = generateXmssKeyPair({ h: 4, seeds: SEEDS });
  assert.equal(publicKey.rootHex, "02761470947beb41635b0cfedb3a1fc8ba9ce1d658938b0ce55eb9f11b2fbf5c");
  assert.equal(publicKey.algorithm, "XMSS-SHA2_4_256-custom");
  assert.equal(publicKey.oid, null);

  const { signature, idx } = xmssSign(state, Buffer.from("coreguard-pq-vector", "utf8"));
  assert.equal(idx, 0);
  assert.equal(state.idx, 1);
  assert.equal(signature.length, 2308);
  assert.equal(signature.subarray(0, 4).toString("hex"), "00000000");
  assert.equal(sha256Hex(signature), "06f6b4fccea59d5d2ce5e8f7c9df3c73814e963ac321438a371c237e143e57ca");
  assert.equal(xmssVerify(publicKey, Buffer.from("coreguard-pq-vector", "utf8"), signature), true);
});

test("RFC REQUIRED set XMSS-SHA2_10_256: pinned root, OID byte form, sign/verify", () => {
  const { state, publicKey } = generateXmssKeyPair({ h: 10, seeds: SEEDS });
  assert.equal(publicKey.algorithm, "XMSS-SHA2_10_256");
  assert.equal(publicKey.oid, 1);
  assert.equal(publicKey.rootHex, "703598b26affb7928698c23b60538d8b53db3b4977c461985314c9dddb04b3e3");

  const encoded = encodeXmssPublicKey(publicKey);
  assert.equal(encoded.length, 68);
  assert.equal(encoded.subarray(0, 4).toString("hex"), "00000001");
  assert.deepEqual(decodeXmssPublicKey(encoded), publicKey);

  const { signature } = xmssSign(state, "coreguard pq required-set");
  assert.equal(signature.length, 2500); // RFC 8391 Table 3: |Sig| = 2,500 for h=10
  assert.equal(xmssVerify(publicKey, "coreguard pq required-set", signature), true);
});

test("successive signatures burn successive one-time keys", () => {
  const { state, publicKey } = generateXmssKeyPair({ h: 4, seeds: SEEDS });
  const first = xmssSign(state, "same message");
  const second = xmssSign(state, "same message");
  assert.equal(first.idx, 0);
  assert.equal(second.idx, 1);
  assert.equal(state.idx, 2);
  assert.equal(first.signature.equals(second.signature), false);
  assert.equal(xmssVerify(publicKey, "same message", first.signature), true);
  assert.equal(xmssVerify(publicKey, "same message", second.signature), true);
});

test("tampering (message, r, WOTS, auth, key, truncation) fails closed without throwing", () => {
  const { state, publicKey } = generateXmssKeyPair({ h: 4, seeds: SEEDS });
  const message = Buffer.from("tamper target", "utf8");
  const { signature } = xmssSign(state, message);

  assert.equal(xmssVerify(publicKey, Buffer.from("tamper targeu", "utf8"), signature), false);

  for (const offset of [5, 40, 500, signature.length - 1]) {
    const forged = Buffer.from(signature);
    forged[offset] ^= 0xff;
    assert.equal(xmssVerify(publicKey, message, forged), false, `byte ${offset}`);
  }

  const other = generateXmssKeyPair({ h: 4, seeds: { ...SEEDS, publicSeedHex: "44".repeat(32) } });
  assert.equal(xmssVerify(other.publicKey, message, signature), false);
  assert.equal(xmssVerify(publicKey, message, signature.subarray(0, 100)), false);
  assert.equal(xmssVerify(null, message, signature), false);
  assert.equal(xmssVerify(publicKey, message, "not bytes"), false);
  assert.equal(xmssVerify(publicKey, null, signature), false);
});

test("exhaustion refuses to sign instead of reusing a one-time key", () => {
  const { state, publicKey } = generateXmssKeyPair({ h: 2, seeds: SEEDS });
  for (let i = 0; i < 4; i++) {
    const { signature, idx } = xmssSign(state, `msg-${i}`);
    assert.equal(idx, i);
    assert.equal(xmssVerify(publicKey, `msg-${i}`, signature), true);
  }
  assert.throws(() => xmssSign(state, "one too many"), (e) => e.code === "XMSS_STATE_EXHAUSTED");
  assert.equal(state.idx, 4);
});

test("serialized state round-trips and tampering is detected by MAC", () => {
  const { state, publicKey } = generateXmssKeyPair({ h: 4, seeds: SEEDS });
  xmssSign(state, "advance");
  const restored = parseXmssState(serializeXmssState(state));
  assert.equal(restored.idx, 1);
  assert.equal(restored.rootHex, publicKey.rootHex);
  assert.deepEqual(xmssPublicKeyFromState(restored), publicKey);

  const tampered = JSON.parse(serializeXmssState(state));
  tampered.idx = 0; // rollback attempt
  assert.throws(() => parseXmssState(JSON.stringify(tampered)), (e) => e.code === "STATE_INTEGRITY");

  const tamperedRoot = JSON.parse(serializeXmssState(state));
  tamperedRoot.rootHex = "00".repeat(32);
  assert.throws(() => parseXmssState(JSON.stringify(tamperedRoot)), (e) => e.code === "STATE_INTEGRITY");
});

test("state file: persist-before-release, no index reuse across reloads, no overwrite", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cg-pq-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "state.json");

  const { publicKey } = createXmssStateFile(file, { h: 4, seeds: SEEDS });
  assert.throws(() => createXmssStateFile(file, { h: 4, seeds: SEEDS }), (e) => e.code === "STATE_EXISTS");

  const first = signWithXmssStateFile(file, "one");
  const second = signWithXmssStateFile(file, "two");
  assert.equal(first.idx, 0);
  assert.equal(second.idx, 1);
  assert.equal(loadXmssStateFile(file).idx, 2, "advanced index is persisted");
  assert.equal(xmssVerify(first.publicKey, "one", first.signature), true);
  assert.equal(xmssVerify(publicKey, "two", second.signature), true);

  // A loaded in-memory copy continues where the file left off — never reuses.
  const loaded = loadXmssStateFile(file);
  const third = xmssSign(loaded, "three");
  assert.equal(third.idx, 2);

  const raw = JSON.parse(readFileSync(file, "utf8"));
  raw.idx = 0;
  writeFileSync(file, JSON.stringify(raw));
  assert.throws(() => loadXmssStateFile(file), (e) => e.code === "STATE_INTEGRITY");
});
