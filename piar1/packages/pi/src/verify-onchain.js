/**
 * Execution verification: offline receipt + Horizon read-back.
 *
 * Offline verification (receipt.js) proves an authorization was signed. This
 * module answers the next, separate question: did the authorized payment
 * actually execute on Pi, and does the ledger object match the binding?
 *
 * Outcomes:
 *   PASS  — receipt valid AND ledger evidence matches.
 *   BLOCK — receipt invalid, transaction failed, wrong XDR, or executed
 *           outside the authorization window.
 *   HOLD  — the ledger cannot confirm yet (not found, Horizon unavailable,
 *           payment operation not observable). HOLD is never a pass.
 *
 * The adapter is read-only. It never submits, signs or completes a payment.
 */

import { verifyReceipt } from "../../core/src/receipt.js";
import {
  BINDING_PAYMENT,
  BINDING_XDR,
  expectedBinding,
  xdrFingerprint,
} from "../../core/src/binding.js";
import { piAmountToStroops } from "../../core/src/intent.js";
import { requireNetwork } from "../../core/src/networks.js";
import { createHorizon, HorizonError } from "./horizon.js";
import { transactionHashFromEnvelope } from "./xdr.js";

const HEX64_RE = /^[0-9a-f]{64}$/;

function addCheck(checks, reasons, id, ok, detail = "") {
  checks.push({ id, ok: Boolean(ok), detail });
  if (!ok) reasons.push({ code: id, message: detail || id });
  return ok;
}

function executionTime(tx) {
  const parsed = Date.parse(tx?.created_at ?? "");
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

/**
 * @param {object} args
 * @param {object} args.receipt
 * @param {object} args.context             { network, intent } or { network, xdr }
 * @param {string|string[]} args.issuerPublicKeys
 * @param {number} args.nowSeconds
 * @param {string} args.txHash
 * @param {object} [args.horizon]           createHorizon() instance; created from context if absent
 * @param {number} [args.executionGraceSeconds=120]
 */
export async function verifyExecution({
  receipt,
  context,
  issuerPublicKeys,
  nowSeconds,
  txHash,
  horizon,
  expectedPolicy,
  maxTtlSeconds,
  clockSkewSeconds = 30,
  executionGraceSeconds = 120,
} = {}) {
  const offline = verifyReceipt({
    receipt,
    context,
    issuerPublicKeys,
    nowSeconds,
    expectedPolicy,
    maxTtlSeconds,
    clockSkewSeconds,
  });

  const base = {
    receiptId: offline.receiptId,
    checkedAtSeconds: offline.checkedAtSeconds,
    bindingKind: offline.bindingKind,
    policyEnforcement: offline.policyEnforcement,
    offline,
  };

  if (offline.decision !== "PASS") {
    return {
      ...base,
      decision: "BLOCK",
      code: offline.code,
      reasons: offline.reasons,
      executionProof: "NOT_INCLUDED",
      execution: null,
      checks: offline.checks,
    };
  }

  const reasons = [];
  const checks = [...offline.checks];
  const finish = (decision, code, execution, executionProof) => ({
    ...base,
    decision,
    code,
    reasons,
    executionProof,
    execution,
    checks,
  });

  let expected;
  try {
    expected = expectedBinding(context);
  } catch (e) {
    addCheck(checks, reasons, "MALFORMED_INPUT", false, e?.message ?? String(e));
    return finish("BLOCK", "MALFORMED_INPUT", null, "NOT_INCLUDED");
  }

  if (typeof txHash !== "string" || !HEX64_RE.test(txHash.toLowerCase())) {
    addCheck(checks, reasons, "MALFORMED_INPUT", false, "txHash must be 64 hex characters");
    return finish("BLOCK", "MALFORMED_INPUT", null, "NOT_INCLUDED");
  }
  const hash = txHash.toLowerCase();

  let client = horizon;
  if (!client) {
    try {
      client = createHorizon({ network: expected.network });
    } catch (e) {
      addCheck(checks, reasons, "MALFORMED_INPUT", false, e?.message ?? String(e));
      return finish("BLOCK", "MALFORMED_INPUT", null, "NOT_INCLUDED");
    }
  }
  if (client.network && client.network !== expected.network) {
    addCheck(checks, reasons, "NETWORK_MISMATCH", false, `horizon is ${client.network}, receipt context is ${expected.network}`);
    return finish("BLOCK", "NETWORK_MISMATCH", null, "NOT_INCLUDED");
  }

  let found;
  try {
    found = await client.getTransaction(hash);
  } catch (e) {
    addCheck(checks, reasons, "HORIZON_UNAVAILABLE", false, e?.message ?? String(e));
    return finish("HOLD", "HORIZON_UNAVAILABLE", null, "NOT_INCLUDED");
  }

  if (!found.found || !found.tx) {
    addCheck(checks, reasons, "EXECUTION_NOT_FOUND", false, `no transaction ${hash} on ${expected.network}`);
    return finish("HOLD", "EXECUTION_NOT_FOUND", null, "NOT_INCLUDED");
  }

  const tx = found.tx;
  const execution = {
    txHash: hash,
    ledger: tx.ledger ?? null,
    createdAt: tx.created_at ?? null,
    successful: tx.successful === true,
    network: expected.network,
    source: "HORIZON",
  };

  if (!addCheck(checks, reasons, "TX_HASH", String(tx.hash ?? "").toLowerCase() === hash, "ledger transaction hash matches")) {
    return finish("BLOCK", "TX_HASH_MISMATCH", execution, "HORIZON_TX");
  }
  if (!addCheck(checks, reasons, "EXECUTION_SUCCESS", tx.successful === true, "transaction executed successfully")) {
    return finish("BLOCK", "EXECUTION_FAILED", execution, "HORIZON_TX");
  }

  // Independent identity check: the hash must be the hash of the envelope
  // that was returned, not just a field the server echoed back.
  if (typeof tx.envelope_xdr === "string" && tx.envelope_xdr.length > 0) {
    let computed = null;
    try {
      computed = transactionHashFromEnvelope(tx.envelope_xdr, requireNetwork(expected.network).passphrase);
    } catch (e) {
      // An XDR-bound receipt already compares the exact envelope fingerprint,
      // so an unparseable envelope is not a new failure there. For a PAYMENT
      // binding, an unverifiable hash is HOLD, never a pass.
      if (expected.binding.kind !== BINDING_XDR) {
        addCheck(checks, reasons, "ENVELOPE_HASH_UNVERIFIABLE", false, e?.message ?? String(e));
        return finish("HOLD", "ENVELOPE_HASH_UNVERIFIABLE", execution, "HORIZON_TX");
      }
    }
    if (computed !== null && !addCheck(checks, reasons, "TX_HASH_ENVELOPE", computed === hash, "the transaction hash is the hash of the returned envelope")) {
      return finish("BLOCK", "TX_HASH_ENVELOPE", execution, "HORIZON_TX");
    }
  }

  const executedAt = executionTime(tx);
  if (executedAt === null) {
    addCheck(checks, reasons, "EXECUTION_TIME_UNKNOWN", false, "transaction has no parseable created_at");
    return finish("HOLD", "EXECUTION_TIME_UNKNOWN", execution, "HORIZON_TX");
  }
  execution.executedAtSeconds = executedAt;

  if (!Number.isSafeInteger(executionGraceSeconds) || executionGraceSeconds < 0) {
    addCheck(checks, reasons, "MALFORMED_INPUT", false, "executionGraceSeconds must be a non-negative integer");
    return finish("BLOCK", "MALFORMED_INPUT", execution, "HORIZON_TX");
  }
  if (!addCheck(checks, reasons, "EXECUTION_BEFORE_WINDOW", executedAt >= receipt.issuedAt - executionGraceSeconds, `executed ${executedAt}, issued ${receipt.issuedAt}`)) {
    return finish("BLOCK", "EXECUTION_BEFORE_WINDOW", execution, "HORIZON_TX");
  }
  if (!addCheck(checks, reasons, "EXECUTION_AFTER_WINDOW", executedAt <= receipt.expiresAt + executionGraceSeconds, `executed ${executedAt}, expired ${receipt.expiresAt}`)) {
    return finish("BLOCK", "EXECUTION_AFTER_WINDOW", execution, "HORIZON_TX");
  }

  if (expected.binding.kind === BINDING_XDR) {
    if (typeof tx.envelope_xdr !== "string" || tx.envelope_xdr.length === 0) {
      addCheck(checks, reasons, "ENVELOPE_NOT_OBSERVED", false, "Horizon did not return envelope_xdr");
      return finish("HOLD", "ENVELOPE_NOT_OBSERVED", execution, "HORIZON_TX");
    }
    let observed;
    try {
      observed = xdrFingerprint(tx.envelope_xdr);
    } catch (e) {
      addCheck(checks, reasons, "ENVELOPE_NOT_OBSERVED", false, e?.message ?? String(e));
      return finish("HOLD", "ENVELOPE_NOT_OBSERVED", execution, "HORIZON_TX");
    }
    if (!addCheck(checks, reasons, "XDR_BINDING_MISMATCH", observed === expected.binding.xdrFingerprint, "ledger envelope matches the authorized XDR")) {
      return finish("BLOCK", "XDR_BINDING_MISMATCH", execution, "HORIZON_TX");
    }
    return finish("PASS", null, execution, "HORIZON_TX");
  }

  // PAYMENT binding: observable amount/destination.
  const intent = expected.intent;

  if (intent.memo) {
    const memoOk = tx.memo_type === "text" && tx.memo === intent.memo;
    if (!addCheck(checks, reasons, "MEMO_MISMATCH", memoOk, "ledger memo matches the authorized memo")) {
      return finish("BLOCK", "MEMO_MISMATCH", execution, "HORIZON_TX");
    }
  } else if (tx.memo_type === "text" && tx.memo && intent.paymentId && tx.memo !== intent.paymentId) {
    // No memo was authorized, but the ledger carries one that is not the
    // payment id: the transaction is not provably this payment.
    addCheck(checks, reasons, "MEMO_MISMATCH", false, "ledger memo is neither the authorized memo nor the payment id");
    return finish("BLOCK", "MEMO_MISMATCH", execution, "HORIZON_TX");
  }

  let payments;
  try {
    payments = await client.getTransactionPayments(hash);
  } catch (e) {
    addCheck(checks, reasons, "PAYMENT_NOT_OBSERVED", false, `could not read payment operations: ${e?.message ?? e}`);
    return finish("HOLD", "PAYMENT_NOT_OBSERVED", execution, "HORIZON_TX");
  }

  const wanted = piAmountToStroops(intent.amount);
  const match = payments.find((op) => {
    if (op?.type !== "payment") return false;
    if (op.to !== intent.destination) return false;
    if (op.asset_type !== "native") return false;
    try {
      return piAmountToStroops(op.amount) === wanted;
    } catch {
      return false;
    }
  });

  if (!match) {
    addCheck(
      checks,
      reasons,
      "PAYMENT_NOT_OBSERVED",
      false,
      `no payment of ${intent.amount} PI to ${intent.destination} in transaction ${hash}`
    );
    return finish("HOLD", "PAYMENT_NOT_OBSERVED", execution, "HORIZON_TX");
  }

  addCheck(checks, reasons, "PAYMENT_OBSERVED", true, "ledger payment matches amount, asset and destination");
  execution.operationId = match.id ?? null;
  return finish("PASS", null, execution, "HORIZON_TX");
}

export { HorizonError };
