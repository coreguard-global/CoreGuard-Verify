// Append-only evidence store.
//
// Receipts are the audit record, so they must never be silently truncated. They live
// in `receipts.ndjson` — one complete JSON document per line, written with O_APPEND
// and fsynced before the call returns. Old records are never rewritten or removed;
// a restart reads the file back into memory in arrival order.
//
// The mutable bookkeeping (price book, intents, payments, sessions) stays in
// store.json because it is small and genuinely mutable. Receipts are immutable, so
// they get an append-only file of their own.
//
// Legacy stores that still carry `receipts: []` inside store.json are migrated once:
// every missing receipt is appended, then the array is dropped and a marker written.

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';

import { DATA_DIR, db, save } from './store.mjs';

export const RECEIPTS_FILE = join(DATA_DIR, 'receipts.ndjson');
export const EVIDENCE_FORMAT = 'ndjson/1';

let cache = null;

function ensureDir() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
}

/** Append one record durably. A partial line is impossible: the write is one call. */
function appendRecord(record) {
  ensureDir();
  const line = JSON.stringify(record) + '\n';
  const fd = openSync(RECEIPTS_FILE, 'a');
  try {
    writeSync(fd, line);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function parseFile() {
  if (!existsSync(RECEIPTS_FILE)) return [];
  const raw = readFileSync(RECEIPTS_FILE, 'utf8');
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (record && typeof record === 'object' && typeof record.receiptId === 'string') out.push(record);
    } catch {
      // A torn final line from a killed process is skipped, never guessed at.
    }
  }
  return out;
}

function migrateLegacy() {
  const state = db();
  const legacy = Array.isArray(state.receipts) ? state.receipts : [];
  if (legacy.length) {
    const known = new Set(parseFile().map((r) => r.receiptId));
    let appended = 0;
    // Oldest first, so file order matches the order the receipts were issued.
    for (const record of [...legacy].reverse()) {
      if (!record || typeof record.receiptId !== 'string' || known.has(record.receiptId)) continue;
      appendRecord(record);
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
          file: RECEIPTS_FILE,
        }) + '\n'
      );
    }
  }
  const hadLegacyReceipts = 'receipts' in state;
  if (hadLegacyReceipts) delete state.receipts;
  if (legacy.length || hadLegacyReceipts || state.evidenceFormat !== EVIDENCE_FORMAT) {
    state.receiptsMigratedAt = state.receiptsMigratedAt || new Date().toISOString();
    state.evidenceFormat = EVIDENCE_FORMAT;
    save();
  }
}

/** All receipts, newest first. */
export function allReceipts() {
  if (!cache) {
    migrateLegacy();
    cache = parseFile().reverse();
  }
  return cache;
}

/** Append a sealed receipt and make it visible to readers immediately. */
export function addReceipt(record) {
  appendRecord(record);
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

/** Re-read from disk. Used by the evidence test after a restart. */
export function reloadReceipts() {
  migrateLegacy();
  cache = parseFile().reverse();
  return cache;
}

/** Size of the append-only file, for metrics. */
export function evidenceFileBytes() {
  try {
    return existsSync(RECEIPTS_FILE) ? readFileSync(RECEIPTS_FILE).length : 0;
  } catch {
    return 0;
  }
}
