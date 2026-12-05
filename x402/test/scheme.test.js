import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createPaymentRequirements,
  createChallenge,
  createPiPaymentPayload,
  normalizePaymentRequirements,
  piToStroops,
  stroopsToPi,
  requirementsCanonical,
} from "../packages/core/src/pi-scheme.js";
import {
  encodePaymentRequired,
  decodePaymentRequired,
  encodePaymentSignature,
  decodePaymentSignature,
  encodePaymentResponse,
  decodePaymentResponse,
  MAX_HEADER_BYTES,
} from "../packages/core/src/headers.js";

test("PI amounts convert to stroops and back exactly", () => {
  assert.equal(piToStroops("1.5"), "15000000");
  assert.equal(piToStroops("0.0000001"), "1");
  assert.equal(piToStroops("50"), "500000000");
  assert.equal(stroopsToPi("15000000"), "1.5");
  assert.equal(stroopsToPi("1"), "0.0000001");
  assert.equal(stroopsToPi("500000000"), "50");
});

test("requirements normalize and reject bad input", () => {
  const req = createPaymentRequirements({ amount: "1000", payTo: "GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD" });
  assert.equal(req.network, "pinet:testnet");
  assert.equal(req.asset, "PI");
  assert.equal(req.scheme, "exact");
  assert.throws(() => normalizePaymentRequirements({ ...req, asset: "USDC" }), /asset must be PI/);
  assert.throws(() => normalizePaymentRequirements({ ...req, amount: "1.5" }), /canonical uint/);
  assert.throws(() => normalizePaymentRequirements({ ...req, scheme: "batch" }), /unsupported scheme/);
  assert.throws(() => normalizePaymentRequirements({ ...req, network: "eip155:8453" }), /unknown network/);
  assert.throws(() => normalizePaymentRequirements({ ...req, payTo: "0xabc" }), /payTo/);
  assert.throws(() => normalizePaymentRequirements({ ...req, extra: "x" }), /extra/);
  assert.throws(() => normalizePaymentRequirements({ ...req, surprise: 1 }), /unknown field/);
});

test("the 402 challenge carries the resource and the accepted requirements", () => {
  const requirements = createPaymentRequirements({
    amount: "1000",
    payTo: "GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD",
  });
  const challenge = createChallenge({ resource: { url: "https://api.example.com/x" }, accepts: [requirements] });
  assert.equal(challenge.x402Version, 2);
  assert.equal(challenge.error, "PAYMENT-SIGNATURE header is required");
  assert.deepEqual(challenge.accepts[0], requirements);
  assert.throws(() => createChallenge({ resource: { url: "" }, accepts: [requirements] }), /resource.url/);
  assert.throws(() => createChallenge({ resource: { url: "https://x" }, accepts: [] }), /accepts/);
});

test("all three x402 headers round-trip", () => {
  const requirements = createPaymentRequirements({
    amount: "1000",
    payTo: "GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD",
  });
  const challenge = createChallenge({ resource: { url: "https://api.example.com/x" }, accepts: [requirements] });
  const payload = createPiPaymentPayload({ resource: challenge.resource, accepted: requirements, receipt: { a: 1 }, intent: { b: 2 } });
  const response = { success: true, transaction: "sandbox:1", network: "pinet:testnet", payer: null };

  for (const [encode, decode, value] of [
    [encodePaymentRequired, decodePaymentRequired, challenge],
    [encodePaymentSignature, decodePaymentSignature, payload],
    [encodePaymentResponse, decodePaymentResponse, response],
  ]) {
    const decoded = decode(encode(value));
    assert.equal(decoded.ok, true, decoded.error);
    assert.deepEqual(decoded.value, value);
  }

  assert.equal(decodePaymentRequired("not-base64!!").ok, false);
  assert.equal(decodePaymentRequired(Buffer.from("[1,2]").toString("base64")).ok, false);
  assert.equal(decodePaymentRequired("").ok, false);
  assert.throws(() => encodePaymentRequired({ pad: "x".repeat(MAX_HEADER_BYTES) }), /max/);
});

test("requirements are canonical and order independent", () => {
  const requirements = createPaymentRequirements({
    amount: "1000",
    payTo: "GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD",
  });
  const reordered = {
    payTo: requirements.payTo,
    extra: {},
    maxTimeoutSeconds: requirements.maxTimeoutSeconds,
    asset: requirements.asset,
    amount: requirements.amount,
    network: requirements.network,
    scheme: requirements.scheme,
  };
  assert.equal(requirementsCanonical(requirements), requirementsCanonical(reordered));
});
