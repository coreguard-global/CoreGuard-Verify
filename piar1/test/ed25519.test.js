import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, createPublicKey } from "node:crypto";

import { ed25519Verify } from "../vendor/piproof/web-ed25519.js";
import { verifySignatureHex, verifySignatureUtf8 } from "../packages/core/src/ed25519.js";
import { createIssuer, publicKeyFromSeed, generateSeedHex, verifyWithNode } from "../packages/core/src/issuer.js";
import {
  publicKeyToStrKey,
  strKeyToPublicKeyHex,
  seedToSecretStrKey,
  secretStrKeyToSeedHex,
  isStrKeyAddress,
} from "../packages/core/src/keys.js";
import { seed } from "./fixtures.js";

function nodeKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const spki = publicKey.export({ type: "spki", format: "der" });
  return { privateKey, publicKeyHex: Buffer.from(spki.subarray(spki.length - 32)).toString("hex") };
}

test("RFC 8032 test vector 1 verifies", () => {
  const publicKey = Buffer.from(
    "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
    "hex"
  );
  const signature = Buffer.from(
    "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155" +
      "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
    "hex"
  );
  assert.equal(ed25519Verify(publicKey, new Uint8Array(0), signature), true);
  assert.equal(ed25519Verify(publicKey, new Uint8Array([1]), signature), false);
});

test("pure-JS verifier agrees with node:crypto on 40 vectors", () => {
  for (let i = 0; i < 40; i++) {
    const { privateKey, publicKeyHex } = nodeKeyPair();
    const message = Buffer.from(`message-${i}-${"x".repeat(i)}`, "utf8");
    const signature = sign(null, message, privateKey);
    assert.equal(verifySignatureHex(publicKeyHex, new Uint8Array(message), signature.toString("hex")), true);
    const tampered = Buffer.from(signature);
    tampered[0] ^= 1;
    assert.equal(verifySignatureHex(publicKeyHex, new Uint8Array(message), tampered.toString("hex")), false);
  }
});

test("validates hex shape before touching the curve", () => {
  assert.equal(verifySignatureHex("zz", new Uint8Array([1]), "00"), false);
  assert.equal(verifySignatureHex("a".repeat(64), new Uint8Array([1]), "00"), false);
  assert.equal(verifySignatureUtf8("a".repeat(64), "msg", "b".repeat(128)), false);
});

test("issuer signs consistently and self-check catches a mismatched key", () => {
  const seedHex = seed("issuer-unit");
  const issuer = createIssuer({ seedHex });
  const message = new Uint8Array([1, 2, 3, 4]);
  const signature = issuer.sign(message);
  assert.equal(verifyWithNode(issuer.publicKeyHex, message, signature), true);
  assert.equal(verifySignatureHex(issuer.publicKeyHex, message, signature), true);
  assert.equal(issuer.publicKeyHex, publicKeyFromSeed(seedHex));

  const other = createIssuer({ seedHex: seed("other") });
  const lying = { publicKeyHex: other.publicKeyHex, sign: issuer.sign };
  assert.equal(verifySignatureHex(lying.publicKeyHex, message, issuer.sign(message)), false);
});

test("seed generation is 32 bytes and public key derivation is deterministic", () => {
  const a = generateSeedHex();
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(publicKeyFromSeed(a), publicKeyFromSeed(a));
  assert.notEqual(publicKeyFromSeed(a), publicKeyFromSeed(generateSeedHex()));
});

test("StrKey encode/decode round trip and checksum rejection", () => {
  const issuer = createIssuer({ seedHex: seed("strkey") });
  const address = publicKeyToStrKey(issuer.publicKeyHex);
  assert.match(address, /^G[A-Z2-7]{55}$/);
  assert.equal(strKeyToPublicKeyHex(address), issuer.publicKeyHex);
  assert.equal(isStrKeyAddress(address), true);

  const secret = seedToSecretStrKey(seed("secret"));
  assert.match(secret, /^S[A-Z2-7]{55}$/);
  assert.equal(secretStrKeyToSeedHex(secret), seed("secret"));

  const broken = address.slice(0, -1) + (address.endsWith("A") ? "B" : "A");
  assert.throws(() => strKeyToPublicKeyHex(broken), /checksum/);
  assert.equal(isStrKeyAddress(broken), false);
  assert.throws(() => strKeyToPublicKeyHex(secret), /version/);
});
