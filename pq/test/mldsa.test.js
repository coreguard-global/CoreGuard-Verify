import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  mldsaInverseNtt,
  mldsaKeyGen,
  mldsaKeyGenInternal,
  mldsaNtt,
  mldsaPublicKeyFromSecretKey,
  mldsaSign,
  mldsaSignInternal,
  mldsaSizes,
  mldsaVerify,
} from "../src/mldsa.js";

const Q = 8380417;
const vectors = JSON.parse(readFileSync(new URL("./mldsa65-acvp.json", import.meta.url), "utf8"));
const fromHex = (hex) => Buffer.from(hex, "hex");
const hexEq = (buf, hex) => buf.toString("hex").toUpperCase() === hex.toUpperCase();

test("NIST ACVP ML-DSA-65 key generation vectors (byte-for-byte)", () => {
  for (const t of vectors.keyGen) {
    const kp = mldsaKeyGenInternal({ parameterSet: "ML-DSA-65", seed: t.seed });
    assert.equal(hexEq(kp.publicKey, t.pk), true, `tc ${t.tcId} pk`);
    assert.equal(hexEq(kp.secretKey, t.sk), true, `tc ${t.tcId} sk`);
  }
});

test("NIST ACVP ML-DSA-65 deterministic external signing vector (byte-for-byte)", () => {
  for (const t of vectors.sigGen) {
    const s = mldsaSign({
      secretKey: t.sk,
      message: fromHex(t.message),
      context: fromHex(t.context),
      rndHex: "00".repeat(32),
    });
    assert.equal(hexEq(s.signature, t.signature), true, `tc ${t.tcId} signature`);
    assert.equal(mldsaVerify({ publicKey: t.pk, message: fromHex(t.message), context: fromHex(t.context), signature: s.signature }), true);
  }
});

test("NIST ACVP ML-DSA-65 verification vectors (valid, modified hint, modified z)", () => {
  for (const t of vectors.sigVer) {
    const ok = mldsaVerify({
      publicKey: t.pk,
      message: fromHex(t.message),
      context: fromHex(t.context),
      signature: t.signature,
    });
    assert.equal(ok, t.testPassed, `tc ${t.tcId} (${t.reason})`);
  }
});

test("FIPS 204 sizes for all three parameter sets", () => {
  assert.deepEqual({ ...mldsaSizes("ML-DSA-44") }, { parameterSet: "ML-DSA-44", publicKeyLength: 1312, secretKeyLength: 2560, signatureLength: 2420 });
  assert.deepEqual({ ...mldsaSizes("ML-DSA-65") }, { parameterSet: "ML-DSA-65", publicKeyLength: 1952, secretKeyLength: 4032, signatureLength: 3309 });
  assert.deepEqual({ ...mldsaSizes("ML-DSA-87") }, { parameterSet: "ML-DSA-87", publicKeyLength: 2592, secretKeyLength: 4896, signatureLength: 4627 });
});

test("sign/verify round-trips for 44, 65 and 87; public key re-derives from secret", () => {
  for (const parameterSet of ["ML-DSA-44", "ML-DSA-65", "ML-DSA-87"]) {
    const kp = mldsaKeyGen({ parameterSet });
    const sizes = mldsaSizes(parameterSet);
    assert.equal(kp.publicKey.length, sizes.publicKeyLength);
    assert.equal(kp.secretKey.length, sizes.secretKeyLength);
    assert.equal(mldsaPublicKeyFromSecretKey(kp.secretKey).publicKey.equals(kp.publicKey), true, parameterSet);

    const message = `coreguard mldsa ${parameterSet}`;
    const sig = mldsaSign({ secretKey: kp.secretKey, message });
    assert.equal(sig.signature.length, sizes.signatureLength);
    assert.equal(mldsaVerify({ publicKey: kp.publicKey, message, signature: sig.signature }), true, parameterSet);
    assert.equal(mldsaVerify({ publicKey: kp.publicKey, message: `${message} tampered`, signature: sig.signature }), false, parameterSet);
  }
});

test("deterministic signing (rnd=0 via internal API) repeats; hedged signing rerandomizes", () => {
  const kp = mldsaKeyGen({});
  const frame = Buffer.concat([Buffer.from([0, 0]), Buffer.from("same message", "utf8")]);
  const a = mldsaSignInternal({ secretKey: kp.secretKey, messagePrime: frame, rnd: Buffer.alloc(32) });
  const b = mldsaSignInternal({ secretKey: kp.secretKey, messagePrime: frame, rnd: Buffer.alloc(32) });
  assert.equal(a.signature.equals(b.signature), true);

  const h1 = mldsaSign({ secretKey: kp.secretKey, message: "same message" });
  const h2 = mldsaSign({ secretKey: kp.secretKey, message: "same message" });
  assert.equal(h1.signature.equals(h2.signature), false, "hedged signatures differ (random aux)");
  assert.equal(mldsaVerify({ publicKey: kp.publicKey, message: "same message", signature: h1.signature }), true);
  assert.equal(mldsaVerify({ publicKey: kp.publicKey, message: "same message", signature: h2.signature }), true);
});

test("NTT product equals schoolbook negacyclic convolution", () => {
  const f = Array.from({ length: 256 }, (_, i) => (i * 37 + 11) % Q);
  const g = Array.from({ length: 256 }, (_, i) => (i * 91 + 7) % Q);
  const gHat = mldsaNtt(g);
  const viaNtt = mldsaInverseNtt(mldsaNtt(f).map((v, i) => (v * gHat[i]) % Q));
  const school = new Array(256).fill(0);
  for (let i = 0; i < 256; i++) {
    for (let j = 0; j < 256; j++) {
      const k = i + j;
      const term = (f[i] * g[j]) % Q;
      if (k < 256) school[k] = (school[k] + term) % Q;
      else school[k - 256] = (((school[k - 256] - term) % Q) + Q) % Q;
    }
  }
  assert.deepEqual([...viaNtt], school);
  assert.deepEqual([...mldsaInverseNtt(mldsaNtt(f))], f);
});

test("tampering (challenge, z, hint, wrong key/message) fails closed without throwing", () => {
  const kp = mldsaKeyGen({});
  const other = mldsaKeyGen({});
  const message = "tamper target";
  const { signature } = mldsaSign({ secretKey: kp.secretKey, message });

  const flips = [
    0, // ctilde
    100, // z region
    signature.length - 1, // hint tail
    signature.length - 60, // hint counts region (omega+k=61 for 65)
  ];
  for (const offset of flips) {
    const forged = Buffer.from(signature);
    forged[offset] ^= 0xff;
    assert.equal(mldsaVerify({ publicKey: kp.publicKey, message, signature: forged }), false, `byte ${offset}`);
  }
  assert.equal(mldsaVerify({ publicKey: other.publicKey, message, signature }), false);
  assert.equal(mldsaVerify({ publicKey: kp.publicKey, message: "other", signature }), false);
  assert.equal(mldsaVerify({ publicKey: kp.publicKey, message, signature: signature.subarray(0, 100) }), false);
  assert.equal(mldsaVerify({ publicKey: null, message, signature }), false);
  assert.equal(mldsaVerify({ publicKey: kp.publicKey, message: null, signature }), false);
  assert.equal(mldsaVerify({}), false);
});

const otherVectors = JSON.parse(readFileSync(new URL("./mldsa-acvp-other.json", import.meta.url), "utf8"));

test("NIST ACVP vectors for ML-DSA-44 and ML-DSA-87 (keygen/sign/verify byte-for-byte)", () => {
  for (const [parameterSet, sel] of Object.entries(otherVectors)) {
    for (const t of sel.keyGen) {
      const kp = mldsaKeyGenInternal({ parameterSet, seed: t.seed });
      assert.equal(hexEq(kp.publicKey, t.pk), true, `${parameterSet} tc ${t.tcId} pk`);
      assert.equal(hexEq(kp.secretKey, t.sk), true, `${parameterSet} tc ${t.tcId} sk`);
    }
    for (const t of sel.sigGen) {
      const s = mldsaSign({
        secretKey: t.sk,
        message: fromHex(t.message),
        context: fromHex(t.context),
        rndHex: "00".repeat(32),
      });
      assert.equal(hexEq(s.signature, t.signature), true, `${parameterSet} tc ${t.tcId} signature`);
    }
    for (const t of sel.sigVer) {
      const ok = mldsaVerify({
        publicKey: t.pk,
        message: fromHex(t.message),
        context: fromHex(t.context),
        signature: t.signature,
      });
      assert.equal(ok, t.testPassed, `${parameterSet} tc ${t.tcId} (${t.reason})`);
    }
  }
});
