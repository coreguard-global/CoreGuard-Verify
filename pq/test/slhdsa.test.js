import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  SLHDSA_PARAMETER_SETS,
  slhdsaKeyGen,
  slhdsaKeyGenInternal,
  slhdsaSign,
  slhdsaSignInternal,
  slhdsaSizes,
  slhdsaVerify,
  slhdsaVerifyInternal,
} from "../src/slhdsa.js";

const vectors = JSON.parse(readFileSync(new URL("./slhdsa-acvp.json", import.meta.url), "utf8"));
const fromHex = (hex) => Buffer.from(hex, "hex");
const hexEq = (buf, hex) => buf.toString("hex").toUpperCase() === hex.toUpperCase();

test("NIST ACVP SLH-DSA key generation vectors for all 12 parameter sets (byte-for-byte)", () => {
  for (const [parameterSet, t] of Object.entries(vectors.keyGen)) {
    const kp = slhdsaKeyGenInternal({ parameterSet, skSeed: t.skSeed, skPrf: t.skPrf, pkSeed: t.pkSeed });
    assert.equal(hexEq(kp.publicKey, t.pk), true, `${parameterSet} pk`);
    assert.equal(hexEq(kp.secretKey, t.sk), true, `${parameterSet} sk`);
  }
});

test("NIST ACVP SLH-DSA verification vectors (valid + modified, SHA2/SHAKE 128s)", () => {
  for (const [parameterSet, lst] of Object.entries(vectors.sigVer)) {
    for (const t of lst) {
      const ok = slhdsaVerifyInternal({ publicKey: t.pk, messagePrime: fromHex(t.message), signature: t.signature, parameterSet });
      assert.equal(ok, t.testPassed, `${parameterSet} tc ${t.tcId} (${t.reason})`);
    }
  }
});

// Signing the -s sets in pure JS takes seconds (auth-path subtree roots
// are recomputed on demand); these two cases are the expensive ones.
test("NIST ACVP SLH-DSA deterministic internal signing vectors (SHA2/SHAKE 128s, byte-for-byte)", () => {
  for (const [parameterSet, t] of Object.entries(vectors.sigGen)) {
    const sk = fromHex(t.sk);
    const n = slhdsaSizes(parameterSet).publicKeyLength / 2;
    const s = slhdsaSignInternal({
      secretKey: t.sk,
      messagePrime: fromHex(t.message),
      optRand: sk.subarray(2 * n, 3 * n), // deterministic variant: optRand = pk.seed
      parameterSet,
    });
    assert.equal(hexEq(s.signature, t.signature), true, `${parameterSet} tc ${t.tcId}`);
  }
});

test("FIPS 205 sizes for all twelve parameter sets", () => {
  const expected = {
    "SLH-DSA-SHA2-128s": [32, 64, 7856],
    "SLH-DSA-SHA2-128f": [32, 64, 17088],
    "SLH-DSA-SHA2-192s": [48, 96, 16224],
    "SLH-DSA-SHA2-192f": [48, 96, 35664],
    "SLH-DSA-SHA2-256s": [64, 128, 29792],
    "SLH-DSA-SHA2-256f": [64, 128, 49856],
    "SLH-DSA-SHAKE-128s": [32, 64, 7856],
    "SLH-DSA-SHAKE-128f": [32, 64, 17088],
    "SLH-DSA-SHAKE-192s": [48, 96, 16224],
    "SLH-DSA-SHAKE-192f": [48, 96, 35664],
    "SLH-DSA-SHAKE-256s": [64, 128, 29792],
    "SLH-DSA-SHAKE-256f": [64, 128, 49856],
  };
  assert.deepEqual([...SLHDSA_PARAMETER_SETS].sort(), Object.keys(expected).sort());
  for (const [name, [pk, sk, sig]] of Object.entries(expected)) {
    const sizes = slhdsaSizes(name);
    assert.equal(sizes.publicKeyLength, pk, `${name} pk`);
    assert.equal(sizes.secretKeyLength, sk, `${name} sk`);
    assert.equal(sizes.signatureLength, sig, `${name} sig`);
  }
});

test("sign/verify round-trips (128f both families) and tamper rejection", () => {
  for (const parameterSet of ["SLH-DSA-SHA2-128f", "SLH-DSA-SHAKE-128f"]) {
    const kp = slhdsaKeyGen({ parameterSet });
    const message = `coreguard slhdsa ${parameterSet}`;
    const { signature } = slhdsaSign({ secretKey: kp.secretKey, message, parameterSet });
    assert.equal(signature.length, slhdsaSizes(parameterSet).signatureLength);
    assert.equal(slhdsaVerify({ publicKey: kp.publicKey, message, signature, parameterSet }), true, parameterSet);
    assert.equal(slhdsaVerify({ publicKey: kp.publicKey, message: `${message} x`, signature, parameterSet }), false, parameterSet);

    const forged = Buffer.from(signature);
    forged[100] ^= 0xff;
    assert.equal(slhdsaVerify({ publicKey: kp.publicKey, message, signature: forged, parameterSet }), false, `${parameterSet} tamper`);
  }
});

test("deterministic external signing repeats; hedged signing rerandomizes", () => {
  const kp = slhdsaKeyGen({ parameterSet: "SLH-DSA-SHA2-128f" });
  const d1 = slhdsaSign({ secretKey: kp.secretKey, message: "same", parameterSet: "SLH-DSA-SHA2-128f", deterministic: true });
  const d2 = slhdsaSign({ secretKey: kp.secretKey, message: "same", parameterSet: "SLH-DSA-SHA2-128f", deterministic: true });
  assert.equal(d1.signature.equals(d2.signature), true);

  const h1 = slhdsaSign({ secretKey: kp.secretKey, message: "same", parameterSet: "SLH-DSA-SHA2-128f" });
  const h2 = slhdsaSign({ secretKey: kp.secretKey, message: "same", parameterSet: "SLH-DSA-SHA2-128f" });
  assert.equal(h1.signature.equals(h2.signature), false);
  assert.equal(slhdsaVerify({ publicKey: kp.publicKey, message: "same", signature: h1.signature, parameterSet: "SLH-DSA-SHA2-128f" }), true);
  assert.equal(slhdsaVerify({ publicKey: kp.publicKey, message: "same", signature: h2.signature, parameterSet: "SLH-DSA-SHA2-128f" }), true);
});

test("malformed verification inputs return false, never throw", () => {
  const kp = slhdsaKeyGen({ parameterSet: "SLH-DSA-SHA2-128f" });
  const { signature } = slhdsaSign({ secretKey: kp.secretKey, message: "x", parameterSet: "SLH-DSA-SHA2-128f" });
  assert.equal(slhdsaVerify({ publicKey: kp.publicKey, message: "x", signature: signature.subarray(0, 100), parameterSet: "SLH-DSA-SHA2-128f" }), false);
  assert.equal(slhdsaVerify({ publicKey: null, message: "x", signature, parameterSet: "SLH-DSA-SHA2-128f" }), false);
  assert.equal(slhdsaVerify({ publicKey: kp.publicKey, message: null, signature, parameterSet: "SLH-DSA-SHA2-128f" }), false);
  assert.equal(slhdsaVerify({}), false);
});

test("NIST ACVP verification vectors for every parameter set (internal, valid case)", () => {
  assert.deepEqual(Object.keys(vectors.sigVerAll).sort(), [...SLHDSA_PARAMETER_SETS].sort());
  for (const [parameterSet, t] of Object.entries(vectors.sigVerAll)) {
    const ok = slhdsaVerifyInternal({
      publicKey: t.pk,
      messagePrime: fromHex(t.message),
      signature: t.signature,
      parameterSet,
    });
    assert.equal(ok, true, `${parameterSet} tc ${t.tcId} must verify`);
  }
});
