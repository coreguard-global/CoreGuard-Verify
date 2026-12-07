/**
 * Post-quantum hybrid demo: Ed25519 + XMSS-SHA2_10_256 (RFC 8391).
 *
 * Generates a real XMSS key pair (h=10: 1,024 one-time keys; key generation
 * in this pure-JS implementation takes seconds), signs a receipt-shaped
 * message twice through the state-file signer (persist-before-release),
 * verifies both, and shows a tampered message BLOCKing. No quantum
 * hardware, no QKD, and no ML-KEM/ML-DSA claim: the probe prints what this
 * runtime actually supports.
 */

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createXmssStateFile,
  ed25519IssuerFromSeedHex,
  encodeXmssPublicKey,
  mlkemDecaps,
  mlkemEncaps,
  mlkemKeyGen,
  mldsaKeyGen,
  mldsaSign,
  mldsaVerify,
  slhdsaKeyGen,
  slhdsaSign,
  slhdsaVerify,
  openHybridSeal,
  openQkdSession,
  probePostQuantumRuntime,
  probeQkd,
  sealHybrid,
  signHybridWithStateFile,
  verifyHybrid,
  x25519KeyPairFromSeedHex,
} from "../src/index.js";

const timed = async (label, fn) => {
  const start = performance.now();
  const out = await fn();
  console.log(`${label}: ${Math.round(performance.now() - start)} ms`);
  return out;
};

const probe = probePostQuantumRuntime();
console.log("runtime probe:", JSON.stringify(probe, null, 2));

const dir = mkdtempSync(join(tmpdir(), "cg-pq-demo-"));
try {
  const statePath = join(dir, "xmss-state.json");
  const { publicKey } = await timed("XMSS-SHA2_10_256 keygen (pure JS, 1024 leaves)", () =>
    createXmssStateFile(statePath, { h: 10 }));
  console.log("pq public key (RFC OID form):", encodeXmssPublicKey(publicKey).length, "bytes");
  console.log("pq public key root:", publicKey.rootHex);

  const classical = ed25519IssuerFromSeedHex(createHash("sha256").update("coreguard-pq-demo").digest("hex"));
  const message = JSON.stringify({ receipt: "demo-1", amountPi: "1.5", decision: "ALLOW" });

  const first = await timed("hybrid sign #1 (state persisted first)", () =>
    signHybridWithStateFile({ classicalIssuer: classical, pqStatePath: statePath, message }));
  const second = await timed("hybrid sign #2 (cached tree)", () =>
    signHybridWithStateFile({ classicalIssuer: classical, pqStatePath: statePath, message }));
  console.log("pq signature bytes: classical 64 + XMSS", Buffer.from(first.pq.signatureHex, "hex").length);
  console.log("pq indices used:", first.pq.idx, second.pq.idx);

  for (const envelope of [first, second]) {
    const result = await timed("hybrid verify", () => verifyHybrid({
      envelope,
      message,
      classicalPublicKeys: [classical.publicKeyHex],
      pqPublicKey: publicKey,
    }));
    console.log("verify:", result.decision);
    if (result.decision !== "PASS") process.exitCode = 1;
  }

  const tampered = verifyHybrid({
    envelope: first,
    message: message.replace("1.5", "150"),
    classicalPublicKeys: [classical.publicKeyHex],
    pqPublicKey: publicKey,
  });
  console.log("tampered message verify:", tampered.decision);
  if (tampered.decision !== "BLOCK") process.exitCode = 1;

  // --- Post-quantum confidentiality: ML-KEM-768 + X25519 hybrid seal ---
  const recipientMlkem = await timed("ML-KEM-768 keygen (pure JS, FIPS 203)", () => mlkemKeyGen({}));
  const recipientX = x25519KeyPairFromSeedHex(createHash("sha256").update("coreguard-pq-demo-robot").digest("hex"));
  await timed("ML-KEM-768 encapsulate", () => mlkemEncaps({ encapsulationKey: recipientMlkem.encapsulationKey }));
  const seal = await timed("hybrid seal (ML-KEM + X25519 + AES-256-GCM)", () => sealHybrid({
    plaintext: message,
    recipientPublic: {
      parameterSet: "ML-KEM-768",
      mlkemEncapsulationKeyHex: recipientMlkem.encapsulationKey.toString("hex"),
      x25519PublicKeyHex: recipientX.publicKeyHex,
    },
  }));
  const opened = await timed("hybrid open", () => openHybridSeal({
    envelope: seal,
    recipientPrivate: {
      mlkemDecapsulationKeyHex: recipientMlkem.decapsulationKey.toString("hex"),
      x25519PrivateSeedHex: createHash("sha256").update("coreguard-pq-demo-robot").digest("hex"),
    },
  }));
  console.log("seal open round-trip:", opened.toString("utf8") === message);
  if (opened.toString("utf8") !== message) process.exitCode = 1;

  // --- Post-quantum signatures, stateless lattice variant: ML-DSA-65 ---
  const mldsaKeys = await timed("ML-DSA-65 keygen (pure JS, FIPS 204)", () => mldsaKeyGen({}));
  const mldsaSig = await timed("ML-DSA-65 sign (hedged)", () =>
    mldsaSign({ secretKey: mldsaKeys.secretKey, message }));
  const mldsaOk = await timed("ML-DSA-65 verify", () =>
    mldsaVerify({ publicKey: mldsaKeys.publicKey, message, signature: mldsaSig.signature }));
  console.log("ML-DSA sizes: pk", mldsaKeys.publicKey.length, "sk", mldsaKeys.secretKey.length, "sig", mldsaSig.signature.length);
  console.log("ML-DSA verify:", mldsaOk);
  if (!mldsaOk) process.exitCode = 1;
  const mldsaTampered = Buffer.from(mldsaSig.signature);
  mldsaTampered[100] ^= 0xff;
  console.log("ML-DSA tampered:", mldsaVerify({ publicKey: mldsaKeys.publicKey, message, signature: mldsaTampered }) ? "ACCEPTED (bug)" : "BLOCK");
  if (mldsaVerify({ publicKey: mldsaKeys.publicKey, message, signature: mldsaTampered })) process.exitCode = 1;

  // --- Post-quantum signatures, hash-based stateless: SLH-DSA-128f ---
  const slhKeys = await timed("SLH-DSA-SHA2-128f keygen (pure JS, FIPS 205)", () =>
    slhdsaKeyGen({ parameterSet: "SLH-DSA-SHA2-128f" }));
  const slhSig = await timed("SLH-DSA sign (hedged)", () =>
    slhdsaSign({ secretKey: slhKeys.secretKey, message, parameterSet: "SLH-DSA-SHA2-128f" }));
  const slhOk = await timed("SLH-DSA verify", () =>
    slhdsaVerify({ publicKey: slhKeys.publicKey, message, signature: slhSig.signature, parameterSet: "SLH-DSA-SHA2-128f" }));
  console.log("SLH-DSA sizes: pk", slhKeys.publicKey.length, "sk", slhKeys.secretKey.length, "sig", slhSig.signature.length);
  console.log("SLH-DSA verify:", slhOk);
  if (!slhOk) process.exitCode = 1;

  // --- QKD: hardware territory; software must refuse, not simulate ---
  console.log("QKD probe:", JSON.stringify(probeQkd()));
  try {
    openQkdSession({});
    console.log("QKD without hardware: NOT refused (bug)");
    process.exitCode = 1;
  } catch (e) {
    console.log("QKD without hardware adapter refused:", e.code);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
