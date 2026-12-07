import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  byteDecodePoly,
  byteEncodePoly,
  inverseNttTransform,
  mlkemDecaps,
  mlkemEncaps,
  mlkemEncapsInternal,
  mlkemKeyGen,
  mlkemKeyGenInternal,
  mlkemSizes,
  multiplyNtt,
  nttTransform,
} from "../src/mlkem.js";

const Q = 3329;
const vectors = JSON.parse(readFileSync(new URL("./mlkem768-acvp.json", import.meta.url), "utf8"));
const fromHex = (hex) => Buffer.from(hex, "hex");
const hexEq = (buf, hex) => buf.toString("hex").toUpperCase() === hex.toUpperCase();

test("NIST ACVP ML-KEM-768 key generation vectors (byte-for-byte)", () => {
  for (const t of vectors.keyGen) {
    const kp = mlkemKeyGenInternal({ parameterSet: "ML-KEM-768", d: t.d, z: t.z });
    assert.equal(hexEq(kp.encapsulationKey, t.ek), true, `tc ${t.tcId} ek`);
    assert.equal(hexEq(kp.decapsulationKey, t.dk), true, `tc ${t.tcId} dk`);
  }
});

test("NIST ACVP ML-KEM-768 encapsulation vector (byte-for-byte)", () => {
  for (const t of vectors.encapsulation) {
    const e = mlkemEncapsInternal({ encapsulationKey: t.ek, message: t.m });
    assert.equal(hexEq(e.ciphertext, t.c), true, `tc ${t.tcId} ct`);
    assert.equal(hexEq(e.sharedSecret, t.k), true, `tc ${t.tcId} ss`);
  }
});

test("NIST ACVP ML-KEM-768 decapsulation vectors (valid + modified ciphertext)", () => {
  for (const t of vectors.decapsulation) {
    const d = mlkemDecaps({ decapsulationKey: t.dk, ciphertext: t.c });
    assert.equal(hexEq(d.sharedSecret, t.k), true, `tc ${t.tcId} (${t.reason})`);
  }
});

test("FIPS 203 sizes for all three parameter sets", () => {
  assert.deepEqual({ ...mlkemSizes("ML-KEM-512") }, { parameterSet: "ML-KEM-512", encapsulationKeyLength: 800, decapsulationKeyLength: 1632, ciphertextLength: 768, sharedSecretLength: 32 });
  assert.deepEqual({ ...mlkemSizes("ML-KEM-768") }, { parameterSet: "ML-KEM-768", encapsulationKeyLength: 1184, decapsulationKeyLength: 2400, ciphertextLength: 1088, sharedSecretLength: 32 });
  assert.deepEqual({ ...mlkemSizes("ML-KEM-1024") }, { parameterSet: "ML-KEM-1024", encapsulationKeyLength: 1568, decapsulationKeyLength: 3168, ciphertextLength: 1568, sharedSecretLength: 32 });
});

test("encapsulate/decapsulate round-trips for 512, 768 and 1024", () => {
  for (const parameterSet of ["ML-KEM-512", "ML-KEM-768", "ML-KEM-1024"]) {
    const kp = mlkemKeyGen({ parameterSet });
    const sizes = mlkemSizes(parameterSet);
    assert.equal(kp.encapsulationKey.length, sizes.encapsulationKeyLength);
    assert.equal(kp.decapsulationKey.length, sizes.decapsulationKeyLength);
    const e = mlkemEncaps({ encapsulationKey: kp.encapsulationKey });
    assert.equal(e.ciphertext.length, sizes.ciphertextLength);
    assert.equal(e.parameterSet, parameterSet);
    const d = mlkemDecaps({ decapsulationKey: kp.decapsulationKey, ciphertext: e.ciphertext });
    assert.equal(d.sharedSecret.equals(e.sharedSecret), true, parameterSet);
  }
});

test("deterministic key generation: same seeds, same keys; z changes only dk", () => {
  const seeds = { dHex: "11".repeat(32), zHex: "22".repeat(32) };
  const a = mlkemKeyGen(seeds);
  const b = mlkemKeyGen(seeds);
  assert.equal(a.encapsulationKey.equals(b.encapsulationKey), true);
  assert.equal(a.decapsulationKey.equals(b.decapsulationKey), true);
  const c = mlkemKeyGen({ dHex: seeds.dHex, zHex: "33".repeat(32) });
  assert.equal(c.encapsulationKey.equals(a.encapsulationKey), true, "ek depends only on d");
  assert.equal(c.decapsulationKey.equals(a.decapsulationKey), false, "dk embeds z");
});

test("NTT multiplication equals schoolbook negacyclic convolution", () => {
  const deterministic = (seed) => Array.from({ length: 256 }, (_, i) => (seed * (i + 7) * (i * i + 3)) % Q);
  const f = deterministic(5);
  const g = deterministic(11);
  const viaNtt = inverseNttTransform(multiplyNtt(nttTransform(f), nttTransform(g)));
  const school = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    for (let j = 0; j < 256; j++) {
      const k = i + j;
      const term = (f[i] * g[j]) % Q;
      if (k < 256) school[k] = (school[k] + term) % Q;
      else school[k - 256] = (((school[k - 256] - term) % Q) + Q) % Q;
    }
  }
  assert.deepEqual([...viaNtt], [...school]);
  assert.deepEqual([...inverseNttTransform(nttTransform(f))], f.map((v) => ((v % Q) + Q) % Q));
});

test("ByteEncode/ByteDecode round-trips at d = 1, 4, 10, 12", () => {
  for (const d of [1, 4, 10, 12]) {
    const max = d === 12 ? Q : 1 << d;
    const coeffs = Array.from({ length: 256 }, (_, i) => (i * 137 + d * 31) % max);
    const decoded = byteDecodePoly(byteEncodePoly(coeffs, d), d);
    assert.deepEqual([...decoded], coeffs, `d=${d}`);
  }
  assert.throws(() => byteEncodePoly(new Array(256).fill(Q), 12), (e) => e.code === "MALFORMED_INPUT");
});

test("tampered ciphertext decapsulates to a different (implicit-rejection) secret", () => {
  const kp = mlkemKeyGen({});
  const e = mlkemEncaps({ encapsulationKey: kp.encapsulationKey });
  const forged = Buffer.from(e.ciphertext);
  forged[100] ^= 0x01;
  const d = mlkemDecaps({ decapsulationKey: kp.decapsulationKey, ciphertext: forged });
  assert.equal(d.sharedSecret.equals(e.sharedSecret), false);
  // Same tampered ciphertext -> same rejection secret (deterministic J(z||c)).
  const d2 = mlkemDecaps({ decapsulationKey: kp.decapsulationKey, ciphertext: forged });
  assert.equal(d.sharedSecret.equals(d2.sharedSecret), true);
});

test("malformed keys/ciphertexts fail closed with typed codes", () => {
  const kp = mlkemKeyGen({});
  const e = mlkemEncaps({ encapsulationKey: kp.encapsulationKey });

  // Non-canonical ek: force the first 12-bit chunk to 4095 (>= q).
  const badEk = Buffer.from(kp.encapsulationKey);
  badEk[0] = 0xff;
  badEk[1] = (badEk[1] & 0xf0) | 0x0f;
  assert.throws(() => mlkemEncaps({ encapsulationKey: badEk }), (err) => err.code === "INVALID_ENCAPSULATION_KEY");
  assert.throws(() => mlkemEncaps({ encapsulationKey: kp.encapsulationKey.subarray(0, 100) }), (err) => err.code === "MALFORMED_ENCAPSULATION_KEY");

  // Corrupt the stored H(ek) inside dk (768: dkPKE 1152 || ek 1184 || h || z).
  const badDk = Buffer.from(kp.decapsulationKey);
  badDk[1152 + 1184] ^= 0xff;
  assert.throws(
    () => mlkemDecaps({ decapsulationKey: badDk, ciphertext: e.ciphertext }),
    (err) => err.code === "DECAPSULATION_KEY_CHECK_FAILED",
  );

  assert.throws(
    () => mlkemDecaps({ decapsulationKey: kp.decapsulationKey, ciphertext: e.ciphertext.subarray(0, 100) }),
    (err) => err.code === "MALFORMED_CIPHERTEXT",
  );
  assert.throws(() => mlkemKeyGen({ parameterSet: "ML-KEM-999" }), (err) => err.code === "MALFORMED_INPUT");
});

const otherVectors = JSON.parse(readFileSync(new URL("./mlkem-acvp-other.json", import.meta.url), "utf8"));

test("NIST ACVP vectors for ML-KEM-512 and ML-KEM-1024 (keygen/encaps/decaps byte-for-byte)", () => {
  for (const [parameterSet, sel] of Object.entries(otherVectors)) {
    for (const t of sel.keyGen) {
      const kp = mlkemKeyGenInternal({ parameterSet, d: t.d, z: t.z });
      assert.equal(hexEq(kp.encapsulationKey, t.ek), true, `${parameterSet} tc ${t.tcId} ek`);
      assert.equal(hexEq(kp.decapsulationKey, t.dk), true, `${parameterSet} tc ${t.tcId} dk`);
    }
    for (const t of sel.encapsulation) {
      const e = mlkemEncapsInternal({ encapsulationKey: t.ek, message: t.m });
      assert.equal(hexEq(e.ciphertext, t.c), true, `${parameterSet} tc ${t.tcId} ct`);
      assert.equal(hexEq(e.sharedSecret, t.k), true, `${parameterSet} tc ${t.tcId} ss`);
    }
    for (const t of sel.decapsulation) {
      const d = mlkemDecaps({ decapsulationKey: t.dk, ciphertext: t.c });
      assert.equal(hexEq(d.sharedSecret, t.k), true, `${parameterSet} tc ${t.tcId} (${t.reason})`);
    }
  }
});
