import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { createPaymentIntent } from "../../piar1/packages/core/src/intent.js";
import { createPaymentPolicy } from "../../piar1/packages/core/src/policy.js";
import { issueReceipt } from "../../piar1/packages/core/src/receipt.js";

import { replayPiVerification, verifyPiReceipt, verifyPiTransaction } from "../src/index.js";

const NOW = 1_800_000_000;
const seed = (label) => createHash("sha256").update(`coreguard-sdk-test:${label}`).digest("hex");

function fixture() {
  const issuer = createIssuer({ seedHex: seed("issuer") });
  const merchant = createIssuer({ seedHex: seed("merchant") });
  const destination = publicKeyToStrKey(merchant.publicKeyHex);
  const intent = createPaymentIntent({ network: "testnet", paymentId: "pay_sdk_1", amount: "1.5", destination, memo: "order-1" });
  const policy = createPaymentPolicy({ amountMax: "2", destination, maxTtlSeconds: "600" });
  const issued = issueReceipt({ network: "testnet", intent, policy, issuer, nowSeconds: NOW, ttlSeconds: 600 });
  assert.equal(issued.ok, true, issued.error);
  return {
    receipt: issued.receipt,
    issuerPublicKeys: [issuer.publicKeyHex],
    context: { network: "testnet", intent },
    nowSeconds: NOW + 60,
  };
}

test("verifyPiTransaction PASSes a genuine authorization with honest advice", () => {
  const args = fixture();
  const result = verifyPiTransaction(args);
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
  assert.equal(result.settlementAdvice, "AUTHORIZATION_VALID__EXECUTION_NOT_PROVEN");
  assert.equal(result.executionProof, "NOT_INCLUDED");
});

test("deterministic replay reproduces the decision bit-for-bit", () => {
  const args = fixture();
  const replay = replayPiVerification(args);
  assert.equal(replay.decision, "PASS");
  assert.equal(replay.deterministic, true);
  assert.match(replay.replayDigestHex, /^[0-9a-f]{64}$/);
  // Same inputs, later wall-clock call in this process: still identical.
  const again = replayPiVerification(args);
  assert.equal(again.replayDigestHex, replay.replayDigestHex);
});

test("tampered amount BLOCKs and advises REFUSE_SETTLEMENT", () => {
  const args = fixture();
  const forged = structuredClone(args.receipt);
  // Edit a covered field without re-signing: the seal must catch it.
  forged.policy.amountMax = "999";
  const result = verifyPiTransaction({ ...args, receipt: forged });
  assert.equal(result.decision, "BLOCK");
  assert.equal(result.settlementAdvice, "REFUSE_SETTLEMENT");
});

test("unpinned issuer, expired receipt, and malformed input BLOCK (never throw)", () => {
  const args = fixture();
  const stranger = createIssuer({ seedHex: seed("stranger") });
  assert.equal(verifyPiTransaction({ ...args, issuerPublicKeys: [stranger.publicKeyHex] }).decision, "BLOCK");
  assert.equal(verifyPiTransaction({ ...args, nowSeconds: NOW + 10_000 }).decision, "BLOCK");
  assert.equal(verifyPiTransaction({ receipt: null, issuerPublicKeys: args.issuerPublicKeys, nowSeconds: NOW }).decision, "BLOCK");
  assert.equal(verifyPiReceipt({ ...args, receipt: { junk: true } }).decision, "BLOCK");
  assert.equal(replayPiVerification({ ...args, receipt: null }).decision, "BLOCK");
});
