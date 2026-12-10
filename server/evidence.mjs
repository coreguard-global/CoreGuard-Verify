// Append-only evidence store.
//
// Receipts are the audit record, so they must never be silently truncated. With
// PI_STORE=json they are one complete JSON document per line in receipts.ndjson
// (O_APPEND + fsync). With PI_STORE=sqlite they are rows in the receipts table of
// store.db, inserted under the leadership lease. Either way old records are
// never rewritten or removed, and a restart reads them back in arrival order.
//
// Legacy stores that still carry `receipts: []` inside the state document are
// migrated once: every missing receipt is appended, then the array is dropped.

import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

import { db, save } from './store.mjs';
import { appendReceiptRecord, evidenceBytes, readReceiptRecords } from './storage.mjs';

export { EVIDENCE_FORMAT } from './storage.mjs';
export { RECEIPTS_FILE, DB_FILE } from './paths.mjs';

let cache = null;

function migrateLegacy() {
  const state = db();
  const legacy = Array.isArray(state.receipts) ? state.receipts : [];
  if (legacy.length) {
    const known = new Set(readReceiptRecords().map((r) => r.receiptId));
    let appended = 0;
    // Oldest first, so file order matches the order the receipts were issued.
    for (const record of [...legacy].reverse()) {
      if (!record || typeof record.receiptId !== 'string' || known.has(record.receiptId)) continue;
      appendReceiptRecord(record);
      known.add(record.receiptId);
      appended += 1;
    }
    if (appended) {
      // A migration is worth seeing in the log, not a secret.
      process.stdout.write(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'info',
          event: 'evidence.migrated',
          receipts: appended,
        }) + '\n'
      );
    }
  }
  if ('receipts' in state) {
    delete state.receipts;
    state.receiptsMigratedAt = state.receiptsMigratedAt || new Date().toISOString();
    save();
  }
}

/** All receipts, newest first. */
export function allReceipts() {
  if (!cache) {
    migrateLegacy();
    cache = readReceiptRecords().reverse();
  }
  return cache;
}

/** Append a sealed receipt and make it visible to readers immediately. */
export function addReceipt(record) {
  appendReceiptRecord(record);
  if (cache) cache.unshift(record);
  return record;
}

export function findReceiptById(receiptId) {
  if (!receiptId) return null;
  return allReceipts().find((r) => r.receiptId === receiptId) || null;
}

/** The newest receipt for a payment, optionally constrained to one kind. */
export function findReceiptForPayment(paymentId, kind) {
  if (!paymentId) return null;
  return (
    allReceipts().find(
      (r) => r.subject?.paymentId === paymentId && (!kind || r.kind === kind)
    ) || null
  );
}

export function receiptCounts() {
  const counts = { ALLOW: 0, BLOCK: 0, UNKNOWN: 0 };
  for (const receipt of allReceipts()) {
    if (receipt.verdict in counts) counts[receipt.verdict] += 1;
  }
  return counts;
}

/** Re-read from storage. Used by the evidence test after a restart. */
export function reloadReceipts() {
  migrateLegacy();
  cache = readReceiptRecords().reverse();
  return cache;
}

/** Bytes of immutable evidence, for metrics. */
export function evidenceFileBytes() {
  return evidenceBytes();
}

/**
 * Stream-audit an NDJSON evidence file one receipt per line: O(1) memory in
 * the size of the file (one parsed receipt at a time), O(file size) work.
 * Full verification of every record is inherently linear in the input —
 * you cannot deterministically audit data you refuse to read — but the
 * memory stays bounded no matter how large the evidence file grows.
 * `verifyFn(record)` must return an object with a `status` string.
 */
export async function auditEvidenceFile(filePath, verifyFn) {
  if (typeof verifyFn !== 'function') throw new TypeError('auditEvidenceFile requires a verify function');
  const rl = createInterface({ input: createReadStream(filePath, { encoding: 'utf8' }), crlfDelay: Infinity });
  let count = 0;
  const failures = [];
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    count += 1;
    let record;
    try {
      record = JSON.parse(trimmed);
    } catch (err) {
      failures.push({ line: count, receiptId: null, detail: `unparseable line: ${String(err?.message || err)}` });
      continue;
    }
    let result;
    try {
      result = verifyFn(record);
    } catch (err) {
      failures.push({ line: count, receiptId: record.receiptId || null, detail: String(err?.message || err) });
      continue;
    }
    if (!result || result.status !== 'VALID') {
      failures.push({ line: count, receiptId: record.receiptId || null, detail: result?.status || 'no verdict' });
    }
  }
  return { count, failures };
}
