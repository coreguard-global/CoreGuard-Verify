import test from "node:test";
import assert from "node:assert/strict";

import {
  issueReceipt,
  verifyReceipt,
  receiptCore,
  receiptCanonical,
  receiptDigest,
  receiptId,
  CORE_FIELDS,
  RECEIPT_FIELDS,
  RECEIPT_SCOPE,
  EXECUTION_PROOF_FIELD,
} from "../packages/core/src/receipt.js";
import { createPaymentIntent } from "../packages/core/src/intent.js";
import { canonicalJson } from "../packages/core/src/canonical.js";
import { createPaymentPolicy } from "../packages/core/src/policy.js";
import { createIssuer } from "../packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../packages/core/src/keys.js";
import { makeFixture, forgeReceipt, seed, NOW } from "./fixtures.js";

function issue(overrides = {}) {
  const fx = makeFixture();
  const base = {
    network: "testnet",
    intent: fx.intent,
    policy: fx.policy,
    issuer: fx.issuer,
    nowSeconds: fx.nowSeconds,
    ttlSeconds: fx.ttlSeconds,
  };
  return { fx, result: issueReceipt({ ...base, ...overrides }) };
}

test("issue produces an exact PIAR/1 receipt and verify PASSes", () => {
  const { fx, result } = issue();
  assert.equal(result.ok, true);
  assert.equal(result.code, null);
  assert.equal(result.policyEnforcement, "OBSERVABLE");
  assert.deepEqual(Object.keys(result.receipt).sort(), [...RECEIPT_FIELDS].sort());
  assert.equal(result.receipt.scope, RECEIPT_SCOPE);
  assert.equal(result.receipt.network, "pinet:testnet");
  assert.equal(result.receipt.issuedAt, NOW);
  assert.equal(result.receipt.expiresAt, NOW + 600);
  assert.deepEqual(receiptCore(result.receipt), {
    v: result.receipt.v,
    scope: result.receipt.scope,
    network: result.receipt.network,
    binding: result.receipt.binding,
    policy: result.receipt.policy,
    issuedAt: result.receipt.issuedAt,
    expiresAt: result.receipt.expiresAt,
    issuer: result.receipt.issuer,
  });
  assert.deepEqual(Object.keys(receiptCore(result.receipt)).sort(), [...CORE_FIELDS].sort());
  assert.equal(receiptDigest(result.receipt), result.receipt.digest);
  assert.equal(receiptCanonical(result.receipt), canonicalJson(receiptCore(result.receipt)));
  assert.match(receiptId(result.receipt), /^[0-9a-f]{64}$/);

  const verdict = verifyReceipt({
    receipt: result.receipt,
    context: fx.context,
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW + 30,
  });
  assert.equal(verdict.decision, "PASS");
  assert.equal(verdict.code, null);
  assert.equal(verdict.executionProof, EXECUTION_PROOF_FIELD);
  assert.equal(verdict.policyEnforcement, "OBSERVABLE");
  assert.equal(verdict.bindingKind, "PAYMENT");
  assert.equal(verdict.receiptId, receiptId(result.receipt));
  assert.deepEqual(verdict.reasons, []);
  assert.equal(verdict.checks.every((c) => c.ok), true);
});

test("every offline result says execution proof is NOT_INCLUDED", () => {
  const { fx, result } = issue();
  const pin = fx.issuerPublicKeys;
  const verdicts = [
    verifyReceipt({ receipt: result.receipt, context: fx.context, issuerPublicKeys: pin, nowSeconds: NOW + 1 }),
    verifyReceipt({ receipt: result.receipt, context: null, issuerPublicKeys: pin, nowSeconds: NOW + 1 }),
    verifyReceipt({ receipt: null, context: fx.context, issuerPublicKeys: pin, nowSeconds: NOW + 1 }),
    verifyReceipt({ receipt: result.receipt, context: fx.context, issuerPublicKeys: [], nowSeconds: NOW + 1 }),
  ];
  for (const verdict of verdicts) assert.equal(verdict.executionProof, "NOT_INCLUDED");
});

test("a changed intent amount, destination or payment id BLOCKs the binding", () => {
  const { fx, result } = issue();
  assert.equal(result.ok, true);
  const tampered = [
    { ...fx.intent, amount: "1.6" },
    { ...fx.intent, destination: publicKeyToStrKey(fx.issuer.publicKeyHex) },
    { ...fx.intent, paymentId: "pay_other" },
    { ...fx.intent, memo: "other" },
  ];
  for (const intent of tampered) {
    const verdict = verifyReceipt({
      receipt: result.receipt,
      context: { network: "testnet", intent },
      issuerPublicKeys: fx.issuerPublicKeys,
      nowSeconds: NOW + 10,
    });
    assert.equal(verdict.decision, "BLOCK");
    assert.equal(verdict.code, "BINDING_MISMATCH");
  }
});

test("digest and signature tampering are distinct failures", () => {
  const { fx, result } = issue();
  const receipt = result.receipt;
  const digestTampered = { ...receipt, expiresAt: receipt.expiresAt + 1 };
  const v1 = verifyReceipt({ receipt: digestTampered, context: fx.context, issuerPublicKeys: fx.issuerPublicKeys, nowSeconds: NOW });
  assert.equal(v1.code, "BAD_DIGEST");

  const sig = receipt.signature.slice(0, -1) + (receipt.signature.endsWith("0") ? "1" : "0");
  const sigTampered = { ...receipt, signature: sig };
  const v2 = verifyReceipt({ receipt: sigTampered, context: fx.context, issuerPublicKeys: fx.issuerPublicKeys, nowSeconds: NOW });
  assert.equal(v2.code, "BAD_SIGNATURE");
});

test("a receipt forged by a different key is not accepted under the pinned issuer", () => {
  const fx = makeFixture();
  const attacker = createIssuer({ seedHex: seed("attacker") });
  const forged = forgeReceipt(attacker, receiptCore(fx.receipt));
  const verdict = verifyReceipt({
    receipt: forged,
    context: fx.context,
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW + 10,
  });
  assert.equal(verdict.decision, "BLOCK");
  assert.equal(verdict.code, "BAD_SIGNATURE");

  const forgedThenSwapped = { ...forged, issuer: attacker.publicKeyHex };
  const v2 = verifyReceipt({
    receipt: forgedThenSwapped,
    context: fx.context,
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW + 10,
  });
  assert.equal(v2.decision, "BLOCK");
  assert.equal(v2.code, "BAD_DIGEST");
});

test("issuer pinning is required and exact", () => {
  const { fx, result } = issue();
  const none = verifyReceipt({ receipt: result.receipt, context: fx.context, issuerPublicKeys: [], nowSeconds: NOW });
  assert.equal(none.code, "ISSUER_KEY_NOT_PINNED");

  const other = createIssuer({ seedHex: seed("pin-other") });
  const wrong = verifyReceipt({
    receipt: result.receipt,
    context: fx.context,
    issuerPublicKeys: [other.publicKeyHex],
    nowSeconds: NOW,
  });
  assert.equal(wrong.code, "ISSUER_MISMATCH");

  // Uppercase pins normalize; object pins are accepted.
  const upper = result.receipt.issuer.toUpperCase();
  const ok = verifyReceipt({
    receipt: result.receipt,
    context: fx.context,
    issuerPublicKeys: [upper, { publicKeyHex: "not-hex" }],
    nowSeconds: NOW,
  });
  assert.equal(ok.decision, "PASS");
});

test("network mismatch is rejected even when the signature is valid", () => {
  const { fx, result } = issue();
  const mainnetIntent = createPaymentIntent({
    network: "mainnet",
    paymentId: fx.intent.paymentId,
    amount: fx.intent.amount,
    destination: fx.intent.destination,
    memo: fx.intent.memo,
  });
  const verdict = verifyReceipt({
    receipt: result.receipt,
    context: { network: "mainnet", intent: mainnetIntent },
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW,
  });
  assert.equal(verdict.code, "NETWORK_MISMATCH");
});

test("expectedPolicy is enforced when the verifier pins one", () => {
  const { fx, result } = issue();
  const same = verifyReceipt({
    receipt: result.receipt,
    context: fx.context,
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW,
    expectedPolicy: fx.policy,
  });
  assert.equal(same.decision, "PASS");

  const different = verifyReceipt({
    receipt: result.receipt,
    context: fx.context,
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW,
    expectedPolicy: createPaymentPolicy({ amountMax: "9", destination: "*", maxTtlSeconds: "600" }),
  });
  assert.equal(different.code, "POLICY_MISMATCH");

  const malformed = verifyReceipt({
    receipt: result.receipt,
    context: fx.context,
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW,
    expectedPolicy: { nope: true },
  });
  assert.equal(malformed.code, "MALFORMED_INPUT");
});

test("a signed receipt whose policy the intent violates is BLOCKed", () => {
  const fx = makeFixture();
  const strictPolicy = createPaymentPolicy({ amountMax: "1", destination: fx.destination, maxTtlSeconds: "600" });
  assert.equal(strictPolicy.amountMax, "1");
  const forged = forgeReceipt(fx.issuer, { ...receiptCore(fx.receipt), policy: strictPolicy });
  const verdict = verifyReceipt({
    receipt: forged,
    context: fx.context,
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW + 10,
  });
  assert.equal(verdict.decision, "BLOCK");
  assert.equal(verdict.code, "POLICY_VIOLATION");
  assert.equal(verdict.policyEvaluation.result, "VIOLATED");
});

test("authorization window and TTL caps are enforced with clock skew", () => {
  const { fx, result } = issue();
  const base = { receipt: result.receipt, context: fx.context, issuerPublicKeys: fx.issuerPublicKeys };

  assert.equal(verifyReceipt({ ...base, nowSeconds: NOW - 31 }).code, "NOT_YET_VALID");
  assert.equal(verifyReceipt({ ...base, nowSeconds: NOW - 30 }).decision, "PASS");
  assert.equal(verifyReceipt({ ...base, nowSeconds: NOW + 630 }).decision, "PASS");
  assert.equal(verifyReceipt({ ...base, nowSeconds: NOW + 631 }).code, "RECEIPT_EXPIRED");
  assert.equal(verifyReceipt({ ...base, nowSeconds: NOW, maxTtlSeconds: 300 }).code, "TTL_TOO_LONG");
  assert.equal(verifyReceipt({ ...base, nowSeconds: NOW, maxTtlSeconds: "600" }).decision, "PASS");
  assert.equal(verifyReceipt({ ...base, nowSeconds: NOW, maxTtlSeconds: "not-a-number" }).code, "MALFORMED_INPUT");
  assert.equal(verifyReceipt({ ...base, nowSeconds: -1 }).code, "MALFORMED_INPUT");
  assert.equal(verifyReceipt({ ...base, nowSeconds: undefined }).code, "MALFORMED_INPUT");
  assert.equal(verifyReceipt({ ...base, nowSeconds: NOW, clockSkewSeconds: -1 }).code, "MALFORMED_INPUT");
});

test("malformed receipts fail closed before signature work", () => {
  const { fx, result } = issue();
  const r = result.receipt;
  const base = { context: fx.context, issuerPublicKeys: fx.issuerPublicKeys, nowSeconds: NOW };

  const cases = [
    [{ ...r, extra: 1 }, /unknown receipt fields/],
    [(({ signature, ...rest }) => rest)(r), /missing receipt fields/],
    [{ ...r, v: "PIAR/2" }, /unsupported receipt version/],
    [{ ...r, scope: "OTHER" }, /scope/],
    [{ ...r, network: "pinet:unknown" }, /unknown receipt network/],
    [{ ...r, binding: { kind: "PAYMENT" } }, /exactly/],
    [{ ...r, expiresAt: r.issuedAt }, /greater than issuedAt/],
    [{ ...r, issuedAt: -1 }, /issuedAt/],
    [{ ...r, issuer: "ABC" }, /issuer/],
    [{ ...r, digest: "ABC" }, /digest/],
    [{ ...r, signature: "ABC" }, /signature/],
    [null, /plain object/],
    ["receipt", /plain object/],
  ];
  for (const [receipt, pattern] of cases) {
    const verdict = verifyReceipt({ ...base, receipt });
    assert.equal(verdict.decision, "BLOCK", String(pattern));
    assert.equal(verdict.code, "MALFORMED_RECEIPT", String(pattern));
    assert.match(verdict.reasons[0].message, pattern);
  }

  for (const context of [null, {}, { network: "testnet" }, { network: "testnet", intent: fx.intent, xdr: "AA==" }]) {
    const verdict = verifyReceipt({ ...base, receipt: r, context });
    assert.equal(verdict.decision, "BLOCK");
    assert.equal(verdict.code, "MALFORMED_INPUT");
  }
});

test("XDR receipts verify byte-exactly but report policy NOT_OBSERVABLE", () => {
  const fx = makeFixture();
  const xdr = "AAAAAgAAAAA=";
  const policy = createPaymentPolicy({ amountMax: "2", destination: "*", maxTtlSeconds: "600" });
  const issued = issueReceipt({ network: "testnet", xdr, policy, issuer: fx.issuer, nowSeconds: NOW, ttlSeconds: 600 });
  assert.equal(issued.ok, true);
  assert.equal(issued.policyEnforcement, "NOT_OBSERVABLE");
  assert.equal(issued.receipt.binding.kind, "XDR");

  const pass = verifyReceipt({
    receipt: issued.receipt,
    context: { network: "testnet", xdr },
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW + 5,
  });
  assert.equal(pass.decision, "PASS");
  assert.equal(pass.policyEnforcement, "NOT_OBSERVABLE");
  assert.equal(pass.bindingKind, "XDR");

  const changed = verifyReceipt({
    receipt: issued.receipt,
    context: { network: "testnet", xdr: xdr + "A" },
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW + 5,
  });
  assert.equal(changed.code, "BINDING_MISMATCH");
});

test("issuance refuses policy violations and impossible windows", () => {
  const fx = makeFixture();
  const base = {
    network: "testnet",
    intent: fx.intent,
    policy: fx.policy,
    issuer: fx.issuer,
    nowSeconds: NOW,
    ttlSeconds: 600,
  };

  const violation = issueReceipt({
    ...base,
    policy: createPaymentPolicy({ amountMax: "1", destination: fx.destination, maxTtlSeconds: "600" }),
  });
  assert.equal(violation.ok, false);
  assert.equal(violation.code, "POLICY_VIOLATION");
  assert.equal(violation.policyEvaluation.result, "VIOLATED");

  const tooLong = issueReceipt({ ...base, ttlSeconds: 601 });
  assert.equal(tooLong.code, "TTL_TOO_LONG");

  const zeroTtl = issueReceipt({ ...base, ttlSeconds: 0 });
  assert.equal(zeroTtl.code, "MALFORMED_INPUT");

  const badNow = issueReceipt({ ...base, nowSeconds: -1 });
  assert.equal(badNow.code, "MALFORMED_INPUT");

  const badPolicy = issueReceipt({ ...base, policy: { nope: true } });
  assert.equal(badPolicy.code, "POLICY_INVALID");

  const mainnetIntent = createPaymentIntent({
    network: "mainnet",
    paymentId: fx.intent.paymentId,
    amount: fx.intent.amount,
    destination: fx.intent.destination,
  });
  const mismatch = issueReceipt({ ...base, intent: mainnetIntent });
  assert.equal(mismatch.code, "NETWORK_MISMATCH");

  const both = issueReceipt({ ...base, xdr: "AAAAAgAAAAA=" });
  assert.equal(both.code, "MALFORMED_INPUT");

  const neither = issueReceipt({ ...base, intent: undefined });
  assert.equal(neither.code, "MALFORMED_INPUT");
});

test("issuance rejects an issuer whose signer does not match its declared key", () => {
  const fx = makeFixture();
  const other = createIssuer({ seedHex: seed("liar") });
  const liar = { publicKeyHex: other.publicKeyHex, sign: fx.issuer.sign };
  const result = issueReceipt({
    network: "testnet",
    intent: fx.intent,
    policy: fx.policy,
    issuer: liar,
    nowSeconds: NOW,
    ttlSeconds: 600,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "BAD_SIGNATURE");

  const upper = { publicKeyHex: fx.issuer.publicKeyHex.toUpperCase(), sign: fx.issuer.sign };
  assert.equal(
    issueReceipt({ network: "testnet", intent: fx.intent, policy: fx.policy, issuer: upper, nowSeconds: NOW, ttlSeconds: 600 }).code,
    "MALFORMED_INPUT"
  );
});

test("receiptId changes with the signature and is domain separated", () => {
  const { result } = issue();
  const receipt = result.receipt;
  const sig = receipt.signature.slice(0, -1) + (receipt.signature.endsWith("0") ? "1" : "0");
  assert.notEqual(receiptId(receipt), receiptId({ ...receipt, signature: sig }));
  assert.equal(receiptId(receipt), receiptId({ ...receipt }));
});
