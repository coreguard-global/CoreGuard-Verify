import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { createPaymentIntent } from "../../piar1/packages/core/src/intent.js";
import { createPaymentPolicy } from "../../piar1/packages/core/src/policy.js";
import { issueReceipt } from "../../piar1/packages/core/src/receipt.js";

import { evaluateWalletSignPolicy, replayPiVerification, verifyPiReceipt, verifyPiTransaction, verifyTrustExport } from "../src/index.js";
import { canonicalJson } from "../../piar1/packages/core/src/canonical.js";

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

test("wallet sign policy: ALLOW only inside every pinned bound", () => {
  const f = fixture();
  const intent = f.context.intent;
  const allowed = evaluateWalletSignPolicy({
    intent,
    policy: { network: intent.network, maxAmountPi: "2", allowedDestinations: [intent.destination] },
  });
  assert.equal(allowed.decision, "ALLOW_SIGN", JSON.stringify(allowed.reasons));

  const overCap = evaluateWalletSignPolicy({
    intent,
    policy: { maxAmountPi: "1", allowedDestinations: [intent.destination] },
  });
  assert.equal(overCap.decision, "BLOCK_SIGN");
  assert.equal(overCap.code, "AMOUNT_WITHIN_POLICY");

  const wrongDest = evaluateWalletSignPolicy({
    intent,
    policy: { maxAmountPi: "2", allowedDestinations: ["G" + "A".repeat(55)] },
  });
  assert.equal(wrongDest.decision, "BLOCK_SIGN");
  assert.equal(wrongDest.code, "DESTINATION_PINNED");

  const wrongNet = evaluateWalletSignPolicy({
    intent,
    policy: { network: "pi:somewhere-else", maxAmountPi: "2", allowedDestinations: [intent.destination] },
  });
  assert.equal(wrongNet.decision, "BLOCK_SIGN");
  assert.equal(wrongNet.code, "NETWORK_MATCH");
});

test("wallet sign policy BLOCKs malformed intent and invalid policy (never throws)", () => {
  assert.equal(evaluateWalletSignPolicy({ intent: { junk: true }, policy: { allowedDestinations: [] } }).decision, "BLOCK_SIGN");
  assert.equal(evaluateWalletSignPolicy({ intent: null, policy: {} }).decision, "BLOCK_SIGN");
  const badPolicy = evaluateWalletSignPolicy({
    intent: fixture().context.intent,
    policy: { maxAmountPi: "abc", allowedDestinations: [] },
  });
  assert.equal(badPolicy.decision, "BLOCK_SIGN");
  assert.equal(badPolicy.code, "POLICY_VALID");
});

test("browser wallet guard agrees with the SDK policy on shared fixtures", async () => {
  const browser = await import("../../public/js/wallet-guard.js");
  const f = fixture();
  const intent = f.context.intent;
  const cases = [
    { network: intent.network, maxAmountPi: "2", allowedDestinations: [intent.destination] },
    { maxAmountPi: "1", allowedDestinations: [intent.destination] },
    { maxAmountPi: "2", allowedDestinations: ["G" + "A".repeat(55)] },
    { maxAmountPi: "bogus", allowedDestinations: [] },
  ];
  for (const policy of cases) {
    const sdkDecision = evaluateWalletSignPolicy({ intent, policy });
    const browserDecision = browser.evaluateWalletSignPolicy({ intent, policy });
    assert.equal(browserDecision.decision, sdkDecision.decision, JSON.stringify(policy));
    assert.equal(browserDecision.code, sdkDecision.code, JSON.stringify(policy));
  }
  // guardCreatePayment must not invoke the wallet callback on BLOCK.
  let called = false;
  const blocked = browser.guardCreatePayment({
    intent,
    policy: { maxAmountPi: "2", allowedDestinations: [] },
    createPayment: () => { called = true; },
  });
  assert.equal(blocked.allowed, false);
  assert.equal(called, false);
});

test("trust export fingerprint verifies and tampering fails closed", () => {
  const core = {
    username: "pioneer1",
    level: "settled",
    settledPayments: 3,
    settledVolumePi: "12.50",
    storeSales: 2,
    repaidOnTime: 1,
    overdueNow: 0,
    counterparties: 4,
  };
  const fingerprint = createHash("sha256").update(canonicalJson(core)).digest("hex");
  assert.equal(verifyTrustExport({ core, fingerprint }).valid, true);
  const tampered = { ...core, settledPayments: 99 };
  assert.equal(verifyTrustExport({ core: tampered, fingerprint }).valid, false);
  assert.equal(verifyTrustExport({ core: null, fingerprint }).valid, false);
  assert.equal(verifyTrustExport({ core, fingerprint: "zz" }).valid, false);
});
