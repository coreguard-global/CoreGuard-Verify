#!/usr/bin/env node
/**
 * Deterministic offline demo: issue, verify, and show every failure mode.
 * No network, no wallet, no real funds. The seed is public demo material.
 */

import { createHash } from "node:crypto";
import { createIssuer } from "../packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../packages/core/src/keys.js";
import { createPaymentIntent } from "../packages/core/src/intent.js";
import { createPaymentPolicy } from "../packages/core/src/policy.js";
import { issueReceipt, verifyReceipt, receiptId } from "../packages/core/src/receipt.js";
import { buildBundle, encodeBundle } from "../packages/verify/src/bundle.js";
import { inspectEnvelopeXdr } from "../packages/pi/src/xdr.js";

const NOW = 1_800_000_000;
const NETWORK = "testnet";
const seedHex = createHash("sha256").update("coreguard-verify-demo-issuer").digest("hex");
const merchantSeed = createHash("sha256").update("coreguard-verify-demo-merchant").digest("hex");
const issuer = createIssuer({ seedHex });
const merchant = createIssuer({ seedHex: merchantSeed });
const destination = publicKeyToStrKey(merchant.publicKeyHex);

const intent = createPaymentIntent({
  network: NETWORK,
  paymentId: "demo_payment_1042",
  amount: "1.5",
  destination,
  memo: "order-1042",
});

const policy = createPaymentPolicy({
  amountMax: "2",
  destination,
  maxTtlSeconds: "600",
});

const issued = issueReceipt({
  network: NETWORK,
  intent,
  policy,
  issuer,
  nowSeconds: NOW,
  ttlSeconds: 600,
});

if (!issued.ok) {
  console.error("demo issuance failed", issued);
  process.exit(1);
}

const context = { network: NETWORK, intent };
const pinned = [issuer.publicKeyHex];
const at = NOW + 30;

const mainnetIntent = createPaymentIntent({
  network: "mainnet",
  paymentId: intent.paymentId,
  amount: intent.amount,
  destination: intent.destination,
  memo: intent.memo,
});

const cases = [
  ["valid receipt", issued.receipt, context, pinned, at],
  ["amount tampered to 1.6", issued.receipt, { network: NETWORK, intent: { ...intent, amount: "1.6" } }, pinned, at],
  ["destination tampered", issued.receipt, { network: NETWORK, intent: { ...intent, destination: publicKeyToStrKey(issuer.publicKeyHex) } }, pinned, at],
  ["network tampered", issued.receipt, { network: "mainnet", intent: mainnetIntent }, pinned, at],
  ["wrong pinned issuer", issued.receipt, context, [merchant.publicKeyHex], at],
  ["expired receipt", issued.receipt, context, pinned, NOW + 700],
  ["no pinned key", issued.receipt, context, [], at],
];

let failures = 0;
console.log("CoreGuard-Verify — PIAR/1 offline demo\n");
console.log(`issuer:      ${issuer.publicKeyHex}`);
console.log(`issuer addr: ${publicKeyToStrKey(issuer.publicKeyHex)}`);
console.log(`destination: ${destination}`);
console.log(`receipt id:  ${receiptId(issued.receipt)}\n`);

for (const [label, receipt, ctx, keys, nowSeconds] of cases) {
  const result = verifyReceipt({ receipt, context: ctx, issuerPublicKeys: keys, nowSeconds });
  const expected = label === "valid receipt" ? "PASS" : "BLOCK";
  const good = result.decision === expected;
  if (!good) failures++;
  console.log(`${good ? "ok  " : "FAIL"} ${label.padEnd(28)} -> ${result.decision}${result.code ? ` (${result.code})` : ""}`);
}

// XDR binding: a structurally plausible envelope, binding-only.
const fakeEnvelope = Buffer.alloc(160);
fakeEnvelope.writeUInt32BE(2, 0);
const xdr = fakeEnvelope.toString("base64");
const xdrInfo = inspectEnvelopeXdr(xdr);
const xdrIssued = issueReceipt({
  network: NETWORK,
  xdr,
  policy,
  issuer,
  nowSeconds: NOW,
  ttlSeconds: 600,
});
const xdrResult = verifyReceipt({
  receipt: xdrIssued.receipt,
  context: { network: NETWORK, xdr },
  issuerPublicKeys: pinned,
  nowSeconds: at,
});
console.log(`${xdrInfo.valid && xdrResult.decision === "PASS" ? "ok  " : "FAIL"} ${"XDR binding".padEnd(28)} -> ${xdrResult.decision} (${xdrResult.policyEnforcement})`);
if (!xdrInfo.valid || xdrResult.decision !== "PASS") failures++;

const bundle = buildBundle({ receipt: issued.receipt, context, issuerPublicKey: issuer.publicKeyHex });
const link = encodeBundle(bundle);
console.log(`\nshare link: #${link.slice(0, 72)}… (${link.length} chars)`);
console.log(`\n${failures === 0 ? "demo passed" : `${failures} demo case(s) failed`}`);
process.exit(failures === 0 ? 0 : 1);
