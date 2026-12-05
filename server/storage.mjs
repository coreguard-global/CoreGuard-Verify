// Storage backends.
//
// PI_STORE=json (default) keeps the mutable document in store.json and evidence
// in receipts.ndjson, with a local pid lock for single-writer safety.
//
// PI_STORE=sqlite moves both into one SQLite database (store.db) and replaces the
// pid lock with a renewable lease row, so two processes on the same database can
// do active/passive failover instead of overwriting each other. node:sqlite is
// built into Node 22+, so the zero-dependency rule holds.
//
// The lease is a leadership lease, not a sharding mechanism: one instance serves
// at a time, a standby waits for the lease, and a write is fenced against a lost
// lease. SQLite is a local-file database; putting it on a network filesystem is
// only as safe as that filesystem's locking. For multi-host writes use a real
// database server. This repository does not claim a Postgres backend.

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

import { DATA_DIR, DATA_FILE, DB_FILE, RECEIPTS_FILE } from './paths.mjs';

export const STORE_BACKEND = (() => {
  const value = String(process.env.PI_STORE || 'json').trim().toLowerCase();
  if (value !== 'json' && value !== 'sqlite') {
    throw new Error(`PI_STORE must be json or sqlite (got ${value})`);
  }
  return value;
})();

export const EVIDENCE_FORMAT = STORE_BACKEND === 'sqlite' ? 'sqlite/1' : 'ndjson/1';
export const LEASE_NAME = 'pi-verify-leader';

let sqlite = null;
let leaseOwner = null;

function ensureDir() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
}

function logEvent(event, fields = {}) {
  process.stdout.write(JSON.stringify({ ...fields, ts: new Date().toISOString(), level: 'info', event }) + '\n');
}

/* -------------------------------------------------------------------- JSON */

function jsonLoadState() {
  if (!existsSync(DATA_FILE)) return null;
  try {
    return JSON.parse(readFileSync(DATA_FILE, 'utf8'));
  } catch {
    // Keep the prototype's recovery behaviour, but say it out loud.
    console.warn(`STORE: ${DATA_FILE} is not valid JSON — starting from a seeded state`);
    return null;
  }
}

function jsonSaveState(state) {
  ensureDir();
  const tmp = DATA_FILE + '.tmp';
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, DATA_FILE);
}

function jsonAppendReceipt(record) {
  ensureDir();
  const fd = openSync(RECEIPTS_FILE, 'a');
  try {
    writeSync(fd, JSON.stringify(record) + '\n');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function jsonReadReceipts() {
  if (!existsSync(RECEIPTS_FILE)) return [];
  const out = [];
  for (const line of readFileSync(RECEIPTS_FILE, 'utf8').split('\n')) {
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

/* ------------------------------------------------------------------ SQLite */

function sqliteDb() {
  if (sqlite) return sqlite;
  ensureDir();
  // Required lazily so Node 20 can still run the JSON backend.
  const require = createRequire(import.meta.url);
  const { DatabaseSync } = require('node:sqlite');
  sqlite = new DatabaseSync(DB_FILE);
  sqlite.exec('PRAGMA journal_mode = WAL');
  sqlite.exec('PRAGMA synchronous = FULL');
  sqlite.exec('PRAGMA busy_timeout = 5000');
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      json TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS receipts (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_id TEXT NOT NULL UNIQUE,
      json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS leases (
      name TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  migrateInto(sqlite);
  return sqlite;
}

/**
 * One-way import of an existing JSON data directory. The old files are left
 * untouched; nothing is guessed and every receipt line is validated first.
 */
function migrateInto(db) {
  const stateRow = db.prepare('SELECT id FROM state WHERE id = 1').get();
  if (stateRow) return;

  const legacyState = jsonLoadState();
  const legacyReceipts = jsonReadReceipts();
  const now = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE');
  try {
    const state = legacyState || null;
    if (state) {
      state.migratedFrom = { ...(state.migratedFrom || {}), json: now, receipts: legacyReceipts.length };
      db.prepare('INSERT INTO state (id, json, revision, updated_at) VALUES (1, ?, 1, ?)').run(JSON.stringify(state), now);
    }
    let imported = 0;
    const insert = db.prepare('INSERT OR IGNORE INTO receipts (receipt_id, json, created_at) VALUES (?, ?, ?)');
    for (const record of legacyReceipts) {
      const result = insert.run(record.receiptId, JSON.stringify(record), record.issuedAt || now);
      imported += result.changes;
    }
    db.exec('COMMIT');
    if (state || imported) logEvent('storage.migrated', { from: 'json', to: 'sqlite', receipts: imported, state: !!state, file: DB_FILE });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function fence() {
  const row = sqliteDb().prepare('SELECT owner, expires_at FROM leases WHERE name = ?').get(LEASE_NAME);
  if (!row || row.expires_at <= Date.now()) return; // no active leader
  if (row.owner !== leaseOwner) {
    throw new Error(`leadership lease is held by ${row.owner}; stop that instance before writing to this database`);
  }
}

function sqliteLoadState() {
  const row = sqliteDb().prepare('SELECT json FROM state WHERE id = 1').get();
  return row ? JSON.parse(row.json) : null;
}

function sqliteSaveState(state) {
  fence();
  sqliteDb()
    .prepare(
      'INSERT INTO state (id, json, revision, updated_at) VALUES (1, ?, 1, ?) ' +
        'ON CONFLICT(id) DO UPDATE SET json = excluded.json, revision = state.revision + 1, updated_at = excluded.updated_at'
    )
    .run(JSON.stringify(state), new Date().toISOString());
}

function sqliteAppendReceipt(record) {
  fence();
  sqliteDb()
    .prepare('INSERT INTO receipts (receipt_id, json, created_at) VALUES (?, ?, ?)')
    .run(record.receiptId, JSON.stringify(record), record.issuedAt || new Date().toISOString());
}

function sqliteReadReceipts() {
  return sqliteDb()
    .prepare('SELECT json FROM receipts ORDER BY seq ASC')
    .all()
    .map((row) => JSON.parse(row.json));
}

/* -------------------------------------------------------------- public API */

export function loadState() {
  return STORE_BACKEND === 'sqlite' ? sqliteLoadState() : jsonLoadState();
}

export function saveState(state) {
  if (STORE_BACKEND === 'sqlite') sqliteSaveState(state);
  else jsonSaveState(state);
}

export function appendReceiptRecord(record) {
  if (STORE_BACKEND === 'sqlite') sqliteAppendReceipt(record);
  else jsonAppendReceipt(record);
}

/** All receipts, oldest first. */
export function readReceiptRecords() {
  return STORE_BACKEND === 'sqlite' ? sqliteReadReceipts() : jsonReadReceipts();
}

/** Bytes of immutable evidence, for metrics. */
export function evidenceBytes() {
  if (STORE_BACKEND === 'sqlite') {
    const row = sqliteDb().prepare('SELECT COALESCE(SUM(LENGTH(json)), 0) AS n FROM receipts').get();
    return Number(row?.n || 0);
  }
  try {
    return existsSync(RECEIPTS_FILE) ? readFileSync(RECEIPTS_FILE).length : 0;
  } catch {
    return 0;
  }
}

/** Size of the SQLite file, for metrics (0 for the JSON backend). */
export function databaseBytes() {
  if (STORE_BACKEND !== 'sqlite') return 0;
  try {
    sqliteDb();
    return existsSync(DB_FILE) ? readFileSync(DB_FILE).length : 0;
  } catch {
    return 0;
  }
}

/* ------------------------------------------------------------------- lease */

/**
 * Try once to take the leadership lease.
 * @returns {{acquired: boolean, holder?: string, expiresAt?: number, tookOver?: boolean}}
 */
function tryLease(owner, ttlMs) {
  const db = sqliteDb();
  const now = Date.now();
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT owner, expires_at FROM leases WHERE name = ?').get(LEASE_NAME);
    const free = !row || row.expires_at <= now || row.owner === owner;
    if (free) {
      db.prepare(
        'INSERT INTO leases (name, owner, expires_at, updated_at) VALUES (?, ?, ?, ?) ' +
          'ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at, updated_at = excluded.updated_at'
      ).run(LEASE_NAME, owner, now + ttlMs, new Date(now).toISOString());
      db.exec('COMMIT');
      leaseOwner = owner;
      return { acquired: true, tookOver: !!row && row.owner !== owner };
    }
    db.exec('COMMIT');
    return { acquired: false, holder: row.owner, expiresAt: row.expires_at };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Acquire leadership, waiting at most waitMs when another instance holds it.
 * The JSON backend has no lease (it uses the local pid lock instead).
 */
export async function acquireLease({ owner, ttlMs, waitMs = 0 } = {}) {
  if (STORE_BACKEND !== 'sqlite') return { acquired: true, backend: 'json' };
  const deadline = Date.now() + Math.max(0, waitMs);
  let last = null;
  for (;;) {
    last = tryLease(owner, ttlMs);
    if (last.acquired) return last;
    if (Date.now() + 500 > deadline) return last;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Renew the lease. Returns false when this process no longer owns it. */
export function renewLease(owner, ttlMs) {
  if (STORE_BACKEND !== 'sqlite') return true;
  const result = sqliteDb()
    .prepare('UPDATE leases SET expires_at = ?, updated_at = ? WHERE name = ? AND owner = ?')
    .run(Date.now() + ttlMs, new Date().toISOString(), LEASE_NAME, owner);
  return result.changes > 0;
}

export function releaseLease(owner) {
  if (STORE_BACKEND !== 'sqlite') return;
  try {
    sqliteDb().prepare('DELETE FROM leases WHERE name = ? AND owner = ?').run(LEASE_NAME, owner);
  } catch {
    /* the database may already be gone during shutdown */
  }
  if (leaseOwner === owner) leaseOwner = null;
}

export function leaseInfo() {
  if (STORE_BACKEND !== 'sqlite') return null;
  const row = sqliteDb().prepare('SELECT owner, expires_at, updated_at FROM leases WHERE name = ?').get(LEASE_NAME);
  return row ? { owner: row.owner, expiresAt: row.expires_at, updatedAt: row.updated_at } : null;
}

/** A unique id for this process, used as the lease owner. */
export function instanceId() {
  return (
    String(process.env.PI_INSTANCE_ID || '').trim() ||
    `${process.env.HOSTNAME || 'host'}:${process.pid}:${randomBytes(4).toString('hex')}`
  );
}
