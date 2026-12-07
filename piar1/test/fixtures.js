import { createHash } from "node:crypto";

import { createIssuer } from "../packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../packages/core/src/keys.js";
import { createPaymentIntent } from "../packages/core/src/intent.js";
import { createPaymentPolicy } from "../packages/core/src/policy.js";
import { issueReceipt } from "../packages/core/src/receipt.js";
import { canonicalJson } from "../packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../packages/core/src/sha256.js";

export const NOW = 1_800_000_000;
export const NETWORK = "testnet";

export function seed(label) {
  return createHash("sha256").update(`coreguard-verify-test:${label}`).digest("hex");
}

export function makeFixture({ amount = "1.5", amountMax = "2", ttlSeconds = 600, nowSeconds = NOW, memo = "order-1" } = {}) {
  const issuer = createIssuer({ seedHex: seed("issuer") });
  const merchant = createIssuer({ seedHex: seed("merchant") });
  const destination = publicKeyToStrKey(merchant.publicKeyHex);
  const intent = createPaymentIntent({
    network: NETWORK,
    paymentId: "pay_test_1",
    amount,
    destination,
    memo,
  });
  const policy = createPaymentPolicy({ amountMax, destination, maxTtlSeconds: String(ttlSeconds) });
  const issued = issueReceipt({ network: NETWORK, intent, policy, issuer, nowSeconds, ttlSeconds });
  if (!issued.ok) throw new Error(`fixture issuance failed: ${issued.error}`);
  return {
    issuer,
    merchant,
    destination,
    intent,
    policy,
    receipt: issued.receipt,
    context: { network: NETWORK, intent },
    issuerPublicKeys: [issuer.publicKeyHex],
    nowSeconds,
    ttlSeconds,
  };
}

/** Re-sign a receipt core, simulating an issuer that signed forged content. */
export function forgeReceipt(issuer, core) {
  const bytes = canonicalJson(core);
  return {
    ...core,
    digest: sha256Hex(bytes),
    signature: issuer.sign(utf8Bytes(bytes)),
  };
}

/** Recompute only the digest, leaving the old signature (BAD_SIGNATURE path). */
export function reDigest(core, signature) {
  const bytes = canonicalJson(core);
  return { ...core, digest: sha256Hex(bytes), signature };
}

export function makeTx({
  hash = "a".repeat(64),
  successful = true,
  createdAt = new Date((NOW + 20) * 1000).toISOString(),
  ledger = 123456,
  memo = "",
  memoType = "none",
  envelopeXdr = null,
} = {}) {
  return {
    hash,
    successful,
    created_at: createdAt,
    ledger,
    memo,
    memo_type: memoType,
    envelope_xdr: envelopeXdr,
  };
}

export function paymentOp({ to, amount = "1.5000000", assetType = "native", id = "op-1" } = {}) {
  return { id, type: "payment", to, amount, asset_type: assetType };
}
