/**
 * SDK demo: issue a PIAR/1 authorization, verify it like a Pi ecosystem
 * app would, replay it deterministically, then show a tampered amount
 * refusing settlement. No network, no Pi Browser needed.
 */
import { createHash } from "node:crypto";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { createPaymentIntent, createPaymentPolicy, issueReceipt } from "../src/index.js";
import { replayPiVerification, verifyPiTransaction } from "../src/index.js";

const seed = (label) => createHash("sha256").update(`coreguard-sdk-demo:${label}`).digest("hex");
const NOW = 1_800_000_000;

const issuer = createIssuer({ seedHex: seed("issuer") });
const merchant = createIssuer({ seedHex: seed("merchant") });
const destination = publicKeyToStrKey(merchant.publicKeyHex);
const intent = createPaymentIntent({ network: "testnet", paymentId: "pay_demo_1", amount: "1.5", destination, memo: "order-42" });
const policy = createPaymentPolicy({ amountMax: "2", destination, maxTtlSeconds: "600" });
const issued = issueReceipt({ network: "testnet", intent, policy, issuer, nowSeconds: NOW, ttlSeconds: 600 });
if (!issued.ok) throw new Error(`issuance failed: ${issued.error}`);

const args = { receipt: issued.receipt, issuerPublicKeys: [issuer.publicKeyHex], context: { network: "testnet", intent }, nowSeconds: NOW + 30 };

const result = verifyPiTransaction(args);
console.log("verify:", result.decision, "advice:", result.settlementAdvice, "executionProof:", result.executionProof);

const replay = replayPiVerification(args);
console.log("replay deterministic:", replay.deterministic, "digest:", replay.replayDigestHex);

const forged = structuredClone(issued.receipt);
forged.policy.amountMax = "999";
const blocked = verifyPiTransaction({ ...args, receipt: forged });
console.log("tampered amount:", blocked.decision, "advice:", blocked.settlementAdvice);

if (result.decision !== "PASS" || !replay.deterministic || blocked.decision !== "BLOCK") process.exit(1);
