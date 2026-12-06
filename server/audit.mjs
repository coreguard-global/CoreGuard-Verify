// Structured audit trail.
//
// Evidence receipts answer "what happened to this payment". The audit trail
// answers "who changed what": a payment was authorized, an invoice was retired,
// a tenant was created, the issuer key rotated. It is a separate append-only
// NDJSON file so a merchant can be shown their own history without reading
// another merchant's evidence, and so a log rotation never touches receipts.
//
// Rules:
//  - append-only, one JSON object per line, fsynced before the response is sent;
//  - never contains secrets, session cookies, private keys or full uids;
//  - a failure to write is reported on stderr but never fails the request (audit
//    is observability, not the source of truth — evidence is).

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';

import { AUDIT_FILE } from './paths.mjs';

let warned = false;

function ensureDir() {
  const dir = dirname(AUDIT_FILE);
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    /* exists */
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
    ensureDir();
    const fd = openSync(AUDIT_FILE, 'a');
    try {
      writeSync(fd, JSON.stringify(record) + '\n');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    return record;
  } catch (err) {
    if (!warned) {
      warned = true;
      console.warn(`AUDIT: could not append to ${AUDIT_FILE}: ${err.message}`);
    }
    return null;
  }
}

/**
 * Read audit entries, newest first.
 * @param {{tenantId?: string, type?: string, limit?: number}} options
 */
export function readAudit({ tenantId, type, limit = 50 } = {}) {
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
  try {
    return existsSync(AUDIT_FILE) ? readFileSync(AUDIT_FILE).length : 0;
  } catch {
    return 0;
  }
}
