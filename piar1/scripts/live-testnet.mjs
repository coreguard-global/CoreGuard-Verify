/**
 * Live Pi Testnet read-back check.
 *
 * This is the only script in the repository that talks to a real network. It is
 * read-only: it reads a recent testnet ledger and transaction, issues a local
 * PIAR/1 receipt bound byte-exactly to that transaction's envelope, and then
 * asks verifyExecution() to confirm the ledger evidence.
 *
 * It proves that:
 *   - the Horizon adapter works against the real Pi Testnet API;
 *   - a PIAR/1 XDR receipt can be verified against a real executed transaction;
 *   - the byte-exact envelope fingerprint matches what Horizon reports.
 *
 * It does NOT prove a payment to the merchant, does NOT submit anything, and
 * does NOT touch mainnet. The issuer key here is a throwaway demo key.
 *
 * Usage: npm run live:testnet
 * Exits 0 only when the live read-back returns PASS with HORIZON_TX.
 */

import { createHorizon } from "../packages/pi/src/horizon.js";
import { verifyExecution } from "../packages/pi/src/verify-onchain.js";
import { createIssuer } from "../packages/core/src/issuer.js";
import { issueReceipt } from "../packages/core/src/receipt.js";
import { createPaymentPolicy } from "../packages/core/src/policy.js";
import { xdrFingerprint } from "../packages/core/src/binding.js";

const NETWORK = "testnet";
const CAIP2 = "pinet:testnet";

function fail(message, detail) {
  console.error(`live testnet check FAILED: ${message}`);
  if (detail !== undefined) console.error(JSON.stringify(detail, null, 2));
  process.exit(1);
}

const horizon = createHorizon({ network: NETWORK });
console.log("CoreGuard-Verify — live Pi Testnet read-back");
console.log(`horizon: ${horizon.baseUrl}`);

const ledger = await horizon.getLatestLedger();
if (!ledger || !Number.isSafeInteger(ledger.sequence)) fail("could not read the latest ledger");
console.log(`ledger:  ${ledger.sequence} (${ledger.closed_at})`);

const listUrl = `${horizon.baseUrl}/ledgers/${ledger.sequence}/transactions?limit=20&order=desc`;
const listResponse = await fetch(listUrl, { headers: { Accept: "application/json" } });
if (!listResponse.ok) fail(`ledger transaction list returned ${listResponse.status}`);
const list = await listResponse.json();
const candidates = (list?._embedded?.records ?? []).filter(
  (tx) => tx?.successful === true && typeof tx?.envelope_xdr === "string" && tx.envelope_xdr.length > 0
);
if (candidates.length === 0) fail("no successful transaction with an envelope in the latest ledger; retry in a moment");

const observed = candidates[0];
const readBack = await horizon.getTransaction(observed.hash);
if (!readBack.found || !readBack.tx) fail(`adapter could not read transaction ${observed.hash}`);
if (readBack.tx.hash !== observed.hash) fail("adapter returned a different transaction hash");
if (readBack.tx.envelope_xdr !== observed.envelope_xdr) fail("adapter returned a different envelope");

const executedAt = Math.floor(Date.parse(readBack.tx.created_at) / 1000);
if (!Number.isSafeInteger(executedAt)) fail("transaction has no parseable created_at");

const issuer = createIssuer({ seedHex: "11".repeat(32) });
const policy = createPaymentPolicy({ amountMax: "1000000", destination: "*", maxTtlSeconds: "86400" });
const ttlSeconds = 900;
const issued = issueReceipt({
  network: NETWORK,
  xdr: readBack.tx.envelope_xdr,
  policy,
  issuer,
  nowSeconds: Math.max(0, executedAt - 120),
  ttlSeconds,
});
if (!issued.ok) fail(`receipt issuance failed: ${issued.code} ${issued.error}`, issued);

const checkedAt = executedAt + 60;
const result = await verifyExecution({
  receipt: issued.receipt,
  context: { network: CAIP2, xdr: readBack.tx.envelope_xdr },
  issuerPublicKeys: [issuer.publicKeyHex],
  nowSeconds: checkedAt,
  txHash: readBack.tx.hash,
  horizon,
});

const evidence = {
  kind: "LIVE_TESTNET_READ_BACK",
  checkedAtUtc: new Date().toISOString(),
  network: CAIP2,
  horizon: horizon.baseUrl,
  ledger: {
    sequence: ledger.sequence,
    hash: ledger.hash,
    closedAt: ledger.closed_at,
  },
  transaction: {
    hash: readBack.tx.hash,
    ledger: readBack.tx.ledger,
    createdAt: readBack.tx.created_at,
    successful: readBack.tx.successful === true,
    envelopeChars: readBack.tx.envelope_xdr.length,
    envelopeFingerprint: xdrFingerprint(readBack.tx.envelope_xdr),
  },
  receipt: {
    id: result.receiptId,
    bindingKind: result.bindingKind,
    policyEnforcement: result.policyEnforcement,
  },
  verification: {
    decision: result.decision,
    code: result.code,
    executionProof: result.executionProof,
    reasons: result.reasons,
    checkedChecks: result.checks.filter((c) => c.ok).map((c) => c.id),
  },
};

console.log(JSON.stringify(evidence, null, 2));

if (result.decision !== "PASS" || result.executionProof !== "HORIZON_TX") {
  fail(`unexpected verification result ${result.decision} / ${result.executionProof}`, evidence);
}

console.log("\nlive testnet read-back passed: real ledger evidence matches a PIAR/1 XDR receipt");
