// Structured audit trail.
//
// Evidence receipts answer "what happened to this payment". The audit trail
// answers "who changed what": a payment was authorized, an invoice was retired,
// a tenant was created, the issuer key rotated. It is a separate append-only
// NDJSON file so a merchant can be shown their own history without reading
// another merchant's evidence, and so a log rotation never touches receipts.
//
// Rules:
//  - append-only, one JSON object per line;
//  - never contains secrets, session cookies, private keys or full uids;
//  - a failure to write is reported on stderr but never fails the request (audit
//    is observability, not the source of truth — evidence is).
//
// How a line reaches the disk is a deployment choice, because the audit write
// sits on the payment path and an fsync per event is a synchronous disk wait:
//
//   PI_AUDIT_MODE=batched (default)
//     One descriptor per process; lines are buffered and written every
//     PI_AUDIT_FLUSH_MS (default 25) or PI_AUDIT_BATCH (default 200) lines, with
//     fsync on the flush. A hard crash inside that window loses at most those
//     lines. Reads flush first, and shutdown flushes, so a normal stop is whole.
//   PI_AUDIT_MODE=sync
//     Write + fsync before returning, the original behaviour, for a deployment
//     that must be able to show the last line even after SIGKILL.
//   PI_AUDIT_FSYNC=0
//     Keep writing, skip the fsync. For a throwaway benchmark only: it trades
//     crash durability for latency without batching anything.
//
// `npm run bench:audit` measures the three modes on this machine; the numbers it
// prints are the only claim made about the difference.

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

import { AUDIT_FILE } from './paths.mjs';

const MODE = String(process.env.PI_AUDIT_MODE || 'batched').trim().toLowerCase() === 'sync' ? 'sync' : 'batched';
const FSYNC = !/^(0|false|off|no)$/i.test(String(process.env.PI_AUDIT_FSYNC ?? '1').trim());
const FLUSH_MS = Math.max(0, Number(process.env.PI_AUDIT_FLUSH_MS ?? 25) || 0);
const BATCH_LINES = Math.max(1, Number(process.env.PI_AUDIT_BATCH ?? 200) || 200);

let warned = false;
let fd = null;
let buffered = [];
let timer = null;

// Small counters so the cost can be measured instead of assumed: how often the
// writer flushed, and how many microseconds it spent inside write() and fsync().
const stats = { lines: 0, flushes: 0, writeUs: 0, fsyncUs: 0 };
const us = (started) => Number(process.hrtime.bigint() - started) / 1000;

/** The active strategy, for `/api/health` and the bench. */
export const auditMode = () => ({ mode: MODE, fsync: FSYNC, flushMs: FLUSH_MS, batchLines: BATCH_LINES });

/** Cumulative writer cost since boot. */
export const auditStats = () => ({
  ...stats,
  writeUs: Math.round(stats.writeUs),
  fsyncUs: Math.round(stats.fsyncUs),
});

function ensureDir() {
  const dir = dirname(AUDIT_FILE);
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    /* exists */
  }
}

function warn(err) {
  if (warned) return;
  warned = true;
  console.warn(`AUDIT: could not append to ${AUDIT_FILE}: ${err?.message || err}`);
}

function openAudit() {
  if (fd !== null) return fd;
  ensureDir();
  fd = openSync(AUDIT_FILE, 'a');
  return fd;
}

/** writeSync may take fewer bytes than asked; a torn line would corrupt the file. */
function writeAll(handle, text) {
  const bytes = Buffer.from(text);
  let offset = 0;
  while (offset < bytes.length) offset += writeSync(handle, bytes, offset, bytes.length - offset);
}

/** Write whatever is buffered. Called by the timer, by reads, and at shutdown. */
export function flushAudit() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!buffered.length) return;
  const text = buffered.join('');
  buffered = [];
  try {
    const handle = openAudit();
    const startedWrite = process.hrtime.bigint();
    writeAll(handle, text);
    const startedFsync = process.hrtime.bigint();
    if (FSYNC) fsyncSync(handle);
    stats.flushes += 1;
    stats.lines += text.split('\n').length - 1;
    stats.writeUs += us(startedWrite);
    stats.fsyncUs += us(startedFsync);
  } catch (err) {
    warn(err);
  }
}

/**
 * Append one audit entry.
 * @param {object} entry  `type` is required; `tenantId`, `actor`, `receiptId` are conventional.
 */
export function audit(entry = {}) {
  if (!entry || typeof entry.type !== 'string' || !entry.type) return null;
  const record = { at: new Date().toISOString(), ...entry };
  try {
    buffered.push(JSON.stringify(record) + '\n');
    if (MODE === 'sync' || buffered.length >= BATCH_LINES) flushAudit();
    else if (!timer) timer = setTimeout(flushAudit, FLUSH_MS).unref();
    return record;
  } catch (err) {
    warn(err);
    return null;
  }
}

// A normal exit must not drop the tail of the trail.
function close() {
  flushAudit();
  if (fd !== null) {
    try {
      closeSync(fd);
    } catch {
      /* already closed */
    }
    fd = null;
  }
}
process.once('exit', close);

/**
 * Read audit entries, newest first. Buffered lines are flushed first, so a read
 * never reports a trail that is missing an event this process just accepted.
 * @param {{tenantId?: string, type?: string, limit?: number}} options
 */
export function readAudit({ tenantId, type, limit = 50 } = {}) {
  flushAudit();
  if (!existsSync(AUDIT_FILE)) return [];
  const out = [];
  let text = '';
  try {
    text = readFileSync(AUDIT_FILE, 'utf8');
  } catch {
    return [];
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue; // a torn line is skipped, never guessed at
    }
    if (!entry || typeof entry !== 'object') continue;
    if (tenantId && entry.tenantId !== tenantId) continue;
    if (type && entry.type !== type) continue;
    out.push(entry);
  }
  return out.reverse().slice(0, Math.max(1, Math.min(500, limit)));
}

/** Bytes on disk, for metrics. */
export function auditBytes() {
  flushAudit();
  try {
    return existsSync(AUDIT_FILE) ? readFileSync(AUDIT_FILE).length : 0;
  } catch {
    return 0;
  }
}
