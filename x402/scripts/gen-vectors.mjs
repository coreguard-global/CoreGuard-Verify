#!/usr/bin/env node
// Generate the committed x402 Pi conformance vectors.
//
// Deterministic: the fixtures derive every key from a fixed seed label and a
// fixed clock, so re-running this script reproduces the file byte for byte.
// The vectors test (test/vectors.test.js) replays each case against the
// facilitator, so a stale file fails CI instead of drifting.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { setup, NOW } from "../test/fixtures.js";

const outPath = join(dirname(fileURLToPath(import.meta.url)), "..", "conformance", "pi-vectors.json");

function vector(name, fixture, nowSeconds, expected) {
  return {
    name,
    nowSeconds,
    paymentPayload: fixture.paymentPayload,
    paymentRequirements: fixture.requirements,
    expected,
  };
}

const exact = setup({ amount: "1.5", price: "1.5" });
const tampered = structuredClone(exact.paymentPayload);
tampered.payload.receipt.signature = "0".repeat(128);

const file = {
  generatedWith: "x402/scripts/gen-vectors.mjs (deterministic fixtures, fixed clock)",
  generatedAt: "2026-12-06",
  issuerPublicKeyHex: exact.issuer.publicKeyHex,
  vectors: [
    vector("exact-ok", exact, NOW + 30, { isValid: true }),
    vector("upto-ok", setup({ amount: "1", price: "2", scheme: "upto" }), NOW + 30, { isValid: true }),
    vector("exact-amount-mismatch", setup({ amount: "1.5", price: "2" }), NOW + 30, {
      isValid: false,
      invalidReason: "invalid_exact_pi_payload_amount_mismatch",
    }),
    vector("upto-amount-over-price", setup({ amount: "3", price: "2", scheme: "upto" }), NOW + 30, {
      isValid: false,
      invalidReason: "invalid_upto_pi_payload_amount_mismatch",
    }),
    vector("expired-authorization", exact, NOW + 1000, {
      isValid: false,
      invalidReason: "invalid_exact_pi_payload_authorization_expired",
    }),
    {
      name: "tampered-receipt-signature",
      nowSeconds: NOW + 30,
      paymentPayload: tampered,
      paymentRequirements: exact.requirements,
      expected: { isValid: false, invalidReason: "invalid_pi_receipt" },
    },
  ],
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(file, null, 2) + "\n");
console.log(`wrote ${file.vectors.length} vectors to ${outPath}`);
