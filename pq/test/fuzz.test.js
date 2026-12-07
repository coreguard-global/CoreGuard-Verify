/**
 * Mutation fuzz hardening for every PQ parser/verifier.
 *
 * Deterministic (seeded PRNG, same corpus every run): thousands of
 * single-byte mutations across XMSS signatures/public keys, ML-KEM
 * ciphertexts, ML-DSA signatures, hybrid envelopes, and seal envelopes.
 * The invariants are the security contract:
 *   - verifiers return false/BLOCK, never throw, never accept;
 *   - ML-KEM decapsulation of a mutated ciphertext returns a different
 *     32-byte secret (implicit rejection), never the honest one;
 *   - seal opening throws only typed MlKemErrors (MALFORMED_SEAL /
 *     UNSEAL_FAILED) and never returns plaintext.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  ed25519IssuerFromSeedHex,
  generateXmssKeyPair,
  mlkemDecaps,
  mlkemEncaps,
  mlkemKeyGen,
  mldsaKeyGen,
  mldsaSign,
  mldsaVerify,
  openHybridSeal,
  sealHybrid,
  signHybrid,
  signHybridMlDsa,
  signHybridSlhDsa,
  slhdsaKeyGen,
  slhdsaSign,
  slhdsaVerify,
  verifyHybrid,
  verifyHybridMlDsa,
  verifyHybridSlhDsa,
  x25519KeyPairFromSeedHex,
  xmssSign,
  xmssVerify,
} from "../src/index.js";

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mutated(rng, buf) {
  const out = Buffer.from(buf);
  const pos = Math.floor(rng() * out.length);
  out[pos] ^= 1 << Math.floor(rng() * 8);
  return out;
}

const SEEDS = { secretSeedHex: "11".repeat(32), skPrfHex: "22".repeat(32), publicSeedHex: "33".repeat(32) };

test("fuzz: mutated XMSS signatures and public keys never verify, never throw", () => {
  const rng = mulberry32(0xC0FFEE);
  const { state, publicKey } = generateXmssKeyPair({ h: 4, seeds: SEEDS });
  const messages = [xmssSign(state, "alpha"), xmssSign(state, "beta"), xmssSign(state, "alpha")];
  const texts = ["alpha", "beta", "alpha"];
  for (let i = 0; i < 400; i++) {
    const pick = Math.floor(rng() * messages.length);
    const forged = mutated(rng, messages[pick].signature);
    assert.equal(xmssVerify(publicKey, texts[pick], forged), false, `sig mutation ${i}`);
  }
  for (let i = 0; i < 100; i++) {
    const field = rng() < 0.5 ? "rootHex" : "seedHex";
    const badPk = { ...publicKey, [field]: mutated(rng, Buffer.from(publicKey[field], "hex")).toString("hex") };
    assert.equal(xmssVerify(badPk, "alpha", messages[0].signature), false, `pk mutation ${i}`);
  }
});

test("fuzz: mutated ML-KEM ciphertexts decapsulate to a different secret, truncated ones refuse typed", () => {
  const rng = mulberry32(0xBADC0DE);
  const kp = mlkemKeyGen({});
  const enc = mlkemEncaps({ encapsulationKey: kp.encapsulationKey });
  for (let i = 0; i < 200; i++) {
    const forged = mutated(rng, enc.ciphertext);
    const out = mlkemDecaps({ decapsulationKey: kp.decapsulationKey, ciphertext: forged });
    assert.equal(out.sharedSecret.length, 32);
    assert.equal(out.sharedSecret.equals(enc.sharedSecret), false, `ct mutation ${i} must not reproduce the honest secret`);
  }
  for (let i = 0; i < 10; i++) {
    const truncated = enc.ciphertext.subarray(0, enc.ciphertext.length - 1 - i);
    assert.throws(
      () => mlkemDecaps({ decapsulationKey: kp.decapsulationKey, ciphertext: truncated }),
      (e) => e.code === "MALFORMED_CIPHERTEXT",
    );
  }
});

test("fuzz: mutated ML-DSA signatures and messages never verify", () => {
  const rng = mulberry32(0xFEEDFACE);
  const kp = mldsaKeyGen({});
  const message = "fuzz target message";
  const { signature } = mldsaSign({ secretKey: kp.secretKey, message });
  for (let i = 0; i < 150; i++) {
    const forged = mutated(rng, signature);
    assert.equal(mldsaVerify({ publicKey: kp.publicKey, message, signature: forged }), false, `sig mutation ${i}`);
  }
  for (let i = 0; i < 50; i++) {
    const forgedMessage = mutated(rng, Buffer.from(message, "utf8"));
    assert.equal(mldsaVerify({ publicKey: kp.publicKey, message: forgedMessage, signature }), false, `msg mutation ${i}`);
  }
});

test("fuzz: mutated seals throw only typed seal errors and never return plaintext", () => {
  const rng = mulberry32(0x5EED);
  const mlkem = mlkemKeyGen({});
  const x = x25519KeyPairFromSeedHex("77".repeat(32));
  const recipientPublic = {
    parameterSet: "ML-KEM-768",
    mlkemEncapsulationKeyHex: mlkem.encapsulationKey.toString("hex"),
    x25519PublicKeyHex: x.publicKeyHex,
  };
  const recipientPrivate = {
    mlkemDecapsulationKeyHex: mlkem.decapsulationKey.toString("hex"),
    x25519PrivateSeedHex: "77".repeat(32),
  };
  const seal = sealHybrid({ plaintext: "fuzz seal payload", recipientPublic });
  const fields = [
    (env) => { env.ciphertextHex = mutated(rng, Buffer.from(env.ciphertextHex, "hex")).toString("hex"); },
    (env) => { env.tagHex = mutated(rng, Buffer.from(env.tagHex, "hex")).toString("hex"); },
    (env) => { env.nonceHex = mutated(rng, Buffer.from(env.nonceHex, "hex")).toString("hex"); },
    (env) => { env.mlkem.ciphertextHex = mutated(rng, Buffer.from(env.mlkem.ciphertextHex, "hex")).toString("hex"); },
    (env) => { env.x25519.ephemeralPublicKeyHex = mutated(rng, Buffer.from(env.x25519.ephemeralPublicKeyHex, "hex")).toString("hex"); },
  ];
  for (let i = 0; i < 150; i++) {
    const forged = structuredClone(seal);
    fields[Math.floor(rng() * fields.length)](forged);
    assert.throws(
      () => openHybridSeal({ envelope: forged, recipientPrivate, recipientPublic }),
      (e) => e.code === "UNSEAL_FAILED" || e.code === "MALFORMED_SEAL",
      `seal mutation ${i}`,
    );
  }
});

test("fuzz: mutated hybrid envelopes BLOCK (XMSS and ML-DSA halves)", () => {
  const rng = mulberry32(0xABCD);
  const classical = ed25519IssuerFromSeedHex("44".repeat(32));

  const xmss = generateXmssKeyPair({ h: 4, seeds: SEEDS });
  const xmssEnv = signHybrid({ classicalIssuer: classical, pqState: xmss.state, message: "hybrid-fuzz" });
  for (let i = 0; i < 60; i++) {
    const forged = structuredClone(xmssEnv);
    if (rng() < 0.5) {
      forged.classical.signatureHex = mutated(rng, Buffer.from(forged.classical.signatureHex, "hex")).toString("hex");
    } else {
      forged.pq.signatureHex = mutated(rng, Buffer.from(forged.pq.signatureHex, "hex")).toString("hex");
    }
    const r = verifyHybrid({ envelope: forged, message: "hybrid-fuzz", classicalPublicKeys: [classical.publicKeyHex], pqPublicKey: xmss.publicKey });
    assert.equal(r.decision, "BLOCK", `xmss hybrid mutation ${i}`);
  }

  const mldsaKeys = mldsaKeyGen({ seedHex: "55".repeat(32) });
  const mldsaEnv = signHybridMlDsa({ classicalIssuer: classical, mldsaSecretKey: mldsaKeys.secretKey, message: "hybrid-fuzz" });
  for (let i = 0; i < 60; i++) {
    const forged = structuredClone(mldsaEnv);
    if (rng() < 0.5) {
      forged.classical.signatureHex = mutated(rng, Buffer.from(forged.classical.signatureHex, "hex")).toString("hex");
    } else {
      forged.mldsa.signatureHex = mutated(rng, Buffer.from(forged.mldsa.signatureHex, "hex")).toString("hex");
    }
    const r = verifyHybridMlDsa({ envelope: forged, message: "hybrid-fuzz", classicalPublicKeys: [classical.publicKeyHex], mldsaPublicKey: mldsaKeys.publicKey });
    assert.equal(r.decision, "BLOCK", `mldsa hybrid mutation ${i}`);
  }
});

test("fuzz: mutated SLH-DSA signatures never verify", () => {
  const rng = mulberry32(0x51d15ea);
  const parameterSet = "SLH-DSA-SHA2-128f";
  const kp = slhdsaKeyGen({ parameterSet, skSeedHex: "11".repeat(16), skPrfHex: "22".repeat(16), pkSeedHex: "33".repeat(16) });
  const message = "slh fuzz target";
  const { signature } = slhdsaSign({ secretKey: kp.secretKey, message, parameterSet });
  assert.equal(slhdsaVerify({ publicKey: kp.publicKey, message, signature, parameterSet }), true);
  for (let i = 0; i < 120; i++) {
    const forged = mutated(rng, signature);
    assert.equal(slhdsaVerify({ publicKey: kp.publicKey, message, signature: forged, parameterSet }), false, `slh mutation ${i}`);
  }
});

test("fuzz: mutated SLH-DSA hybrid envelopes BLOCK", () => {
  const rng = mulberry32(0x1b21d5);
  const parameterSet = "SLH-DSA-SHA2-128f";
  const classical = ed25519IssuerFromSeedHex("44".repeat(32));
  const kp = slhdsaKeyGen({ parameterSet, skSeedHex: "11".repeat(16), skPrfHex: "22".repeat(16), pkSeedHex: "33".repeat(16) });
  const envelope = signHybridSlhDsa({
    classicalIssuer: classical,
    slhdsaSecretKey: kp.secretKey,
    slhdsaParameterSet: parameterSet,
    message: "hybrid-fuzz",
  });
  for (let i = 0; i < 40; i++) {
    const forged = structuredClone(envelope);
    if (rng() < 0.5) {
      forged.classical.signatureHex = mutated(rng, Buffer.from(forged.classical.signatureHex, "hex")).toString("hex");
    } else {
      forged.slhdsa.signatureHex = mutated(rng, Buffer.from(forged.slhdsa.signatureHex, "hex")).toString("hex");
    }
    const r = verifyHybridSlhDsa({
      envelope: forged,
      message: "hybrid-fuzz",
      classicalPublicKeys: [classical.publicKeyHex],
      slhdsaPublicKey: kp.publicKey,
    });
    assert.equal(r.decision, "BLOCK", `slh hybrid mutation ${i}`);
  }
});
