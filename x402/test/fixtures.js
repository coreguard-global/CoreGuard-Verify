import { createHash } from "node:crypto";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { createPaymentIntent } from "../../piar1/packages/core/src/intent.js";
import { createPaymentPolicy } from "../../piar1/packages/core/src/policy.js";
import { issueReceipt } from "../../piar1/packages/core/src/receipt.js";
import { createPaymentRequirements, createPiPaymentPayload, piToStroops } from "../packages/core/src/pi-scheme.js";

export const NOW = 1_800_000_000;

export function seed(label) {
  return createHash("sha256").update(`coreguard-x402-test:${label}`).digest("hex");
}

export function setup({ amount = "1.5", price = "2", scheme = "exact", ttlSeconds = 600, nowSeconds = NOW } = {}) {
  const issuer = createIssuer({ seedHex: seed("issuer") });
  const merchant = createIssuer({ seedHex: seed("merchant") });
  const destination = publicKeyToStrKey(merchant.publicKeyHex);

  const requirements = createPaymentRequirements({
    scheme,
    network: "testnet",
    amount: piToStroops(price),
    payTo: destination,
    maxTimeoutSeconds: 300,
  });

  const intent = createPaymentIntent({
    network: "testnet",
    paymentId: "pi_x402_test_1",
    amount,
    destination,
    memo: "x402-resource-1",
  });
  const policy = createPaymentPolicy({ amountMax: amount, destination, maxTtlSeconds: String(ttlSeconds) });
  const issued = issueReceipt({ network: "testnet", intent, policy, issuer, nowSeconds, ttlSeconds });
  if (!issued.ok) throw new Error(`fixture receipt failed: ${issued.error}`);

  const paymentPayload = createPiPaymentPayload({
    resource: { url: "https://api.example.com/robot-action", description: "one robot action", mimeType: "application/json" },
    accepted: requirements,
    receipt: issued.receipt,
    intent,
  });

  return { issuer, merchant, destination, requirements, intent, receipt: issued.receipt, paymentPayload, issuerPublicKeys: [issuer.publicKeyHex] };
}
