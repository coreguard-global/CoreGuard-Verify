/**
 * Attestation demo: issue two PIAR/1 receipts for a merchant, attest the
 * verified set, verify it offline, replay it, and show a tampered
 * receipt being refused at issuance. No network needed.
 */
import { createHash } from "node:crypto";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { createPaymentIntent } from "../../piar1/packages/core/src/intent.js";
import { createPaymentPolicy } from "../../piar1/packages/core/src/policy.js";
import { issueReceipt } from "../../piar1/packages/core/src/receipt.js";
import { issueAttestation, replayAttestationVerification, verifyAttestation } from "../src/index.js";

const NOW = 1_800_000_000;
const seed = (label) => createHash("sha256").update(`coreguard-attestation-demo:${label}`).digest("hex");

const receiptIssuer = createIssuer({ seedHex: seed("receipt-issuer") });
const attestationIssuer = createIssuer({ seedHex: seed("attestation-issuer") });
const merchant = createIssuer({ seedHex: seed("merchant") });
const destination = publicKeyToStrKey(merchant.publicKeyHex);

function makeEntry(paymentId, amount) {
  const intent = createPaymentIntent({ network: "testnet", paymentId, amount, destination, memo: `order-${paymentId}` });
  const policy = createPaymentPolicy({ amountMax: "10", destination, maxTtlSeconds: "600" });
  const issued = issueReceipt({ network: "testnet", intent, policy, issuer: receiptIssuer, nowSeconds: NOW, ttlSeconds: 600 });
  if (!issued.ok) throw new Error(`issuance failed: ${issued.error}`);
  return { receipt: issued.receipt, intent };
}

const entries = [makeEntry("pay_demo_1", "1.5"), makeEntry("pay_demo_2", "2.5")];
const subject = { kind: "merchant", id: "store-demo-1", destination };

const issued = issueAttestation({
  issuer: attestationIssuer,
  subject,
  entries,
  receiptIssuerPublicKeys: [receiptIssuer.publicKeyHex],
  anchorRoot: "cd".repeat(32),
  nowSeconds: NOW + 60,
  ttlSeconds: 86400,
});
console.log("issue:", issued.ok ? "PASS" : `BLOCK (${issued.code})`, "| receipts:", issued.attestation?.receiptCount);

const verified = verifyAttestation({
  attestation: issued.attestation,
  issuerPublicKeys: [attestationIssuer.publicKeyHex],
  nowSeconds: NOW + 120,
});
console.log("verify:", verified.decision, "| digest:", issued.attestation.digest.slice(0, 16) + "…");

const replay = replayAttestationVerification({
  attestation: issued.attestation,
  issuerPublicKeys: [attestationIssuer.publicKeyHex],
  nowSeconds: NOW + 120,
});
console.log("replay deterministic:", replay.deterministic);

const tampered = structuredClone(entries[0].receipt);
tampered.policy.amountMax = "999";
const refused = issueAttestation({
  issuer: attestationIssuer,
  subject,
  entries: [{ receipt: tampered, intent: entries[0].intent }, entries[1]],
  receiptIssuerPublicKeys: [receiptIssuer.publicKeyHex],
  nowSeconds: NOW + 60,
});
console.log("tampered receipt at issuance:", refused.ok ? "ACCEPTED (bug)" : `refused (${refused.code})`);

if (!issued.ok || verified.decision !== "PASS" || !replay.deterministic || refused.ok) process.exit(1);
