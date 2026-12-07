import assert from "node:assert/strict";
import test from "node:test";

import { mlkemKeyGen } from "../src/mlkem.js";
import { openHybridSeal, sealHybrid, x25519KeyPairFromSeedHex } from "../src/seal.js";

function recipient(xSeedHex = "77".repeat(32)) {
  const mlkem = mlkemKeyGen({});
  const x = x25519KeyPairFromSeedHex(xSeedHex);
  return {
    publicKey: {
      parameterSet: "ML-KEM-768",
      mlkemEncapsulationKeyHex: mlkem.encapsulationKey.toString("hex"),
      x25519PublicKeyHex: x.publicKeyHex,
    },
    privateKey: {
      mlkemDecapsulationKeyHex: mlkem.decapsulationKey.toString("hex"),
      x25519PrivateSeedHex: xSeedHex,
    },
  };
}

test("hybrid seal round-trips text and binary plaintext", () => {
  const r = recipient();
  const text = sealHybrid({ plaintext: "receipt payload — سرّي", recipientPublic: r.publicKey });
  assert.equal(text.algorithm, "ML-KEM-768+X25519/AES-256-GCM");
  assert.equal(Buffer.from(text.mlkem.ciphertextHex, "hex").length, 1088);
  assert.equal(openHybridSeal({ envelope: text, recipientPrivate: r.privateKey, recipientPublic: r.publicKey }).toString("utf8"), "receipt payload — سرّي");

  const binary = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
  const sealed = sealHybrid({ plaintext: binary, recipientPublic: r.publicKey });
  assert.deepEqual(openHybridSeal({ envelope: sealed, recipientPrivate: r.privateKey }), binary);

  const empty = sealHybrid({ plaintext: "", recipientPublic: r.publicKey });
  assert.equal(openHybridSeal({ envelope: empty, recipientPrivate: r.privateKey }).length, 0);
});

test("tampering with ciphertext, ML-KEM ciphertext, or tag fails as UNSEAL_FAILED", () => {
  const r = recipient();
  const seal = sealHybrid({ plaintext: "integrity matters", recipientPublic: r.publicKey });
  const open = (envelope) => openHybridSeal({ envelope, recipientPrivate: r.privateKey });

  const cases = [];
  const byCiphertext = structuredClone(seal);
  const c = Buffer.from(byCiphertext.ciphertextHex, "hex"); c[0] ^= 1; byCiphertext.ciphertextHex = c.toString("hex");
  cases.push(byCiphertext);

  const byMlkem = structuredClone(seal);
  const mc = Buffer.from(byMlkem.mlkem.ciphertextHex, "hex"); mc[500] ^= 1; byMlkem.mlkem.ciphertextHex = mc.toString("hex");
  cases.push(byMlkem);

  const byTag = structuredClone(seal);
  const tg = Buffer.from(byTag.tagHex, "hex"); tg[0] ^= 1; byTag.tagHex = tg.toString("hex");
  cases.push(byTag);

  const byNonce = structuredClone(seal);
  const nn = Buffer.from(byNonce.nonceHex, "hex"); nn[0] ^= 1; byNonce.nonceHex = nn.toString("hex");
  cases.push(byNonce);

  for (const [index, forged] of cases.entries()) {
    assert.throws(() => open(forged), (e) => e.code === "UNSEAL_FAILED", `case ${index}`);
  }
});

test("wrong recipient keys (either half) cannot open the seal", () => {
  const r = recipient();
  const seal = sealHybrid({ plaintext: "for one recipient only", recipientPublic: r.publicKey });

  const otherMlkem = recipient(); // same X25519 seed, different ML-KEM key
  assert.throws(
    () => openHybridSeal({ envelope: seal, recipientPrivate: otherMlkem.privateKey }),
    (e) => e.code === "UNSEAL_FAILED",
  );

  const otherX = recipient("88".repeat(32)); // different ML-KEM and X25519
  assert.throws(
    () => openHybridSeal({ envelope: seal, recipientPrivate: { mlkemDecapsulationKeyHex: r.privateKey.mlkemDecapsulationKeyHex, x25519PrivateSeedHex: otherX.privateKey.x25519PrivateSeedHex } }),
    (e) => e.code === "UNSEAL_FAILED",
  );

  // A mismatched recipientPublic (when supplied) is refused before decryption.
  assert.throws(
    () => openHybridSeal({ envelope: seal, recipientPrivate: r.privateKey, recipientPublic: otherMlkem.publicKey }),
    (e) => e.code === "UNSEAL_FAILED",
  );
});

test("malformed envelopes are refused as MALFORMED_SEAL", () => {
  const r = recipient();
  for (const bad of [null, {}, { v: 99 }, { v: 1, mlkem: {}, x25519: {}, recipient: {} }]) {
    assert.throws(() => openHybridSeal({ envelope: bad, recipientPrivate: r.privateKey }), (e) => e.code === "MALFORMED_SEAL");
  }
});
