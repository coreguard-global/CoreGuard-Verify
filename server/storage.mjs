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
// PI_STORE=postgres uses a Postgres server (Supabase is hosted Postgres) through
// the optional `pg` package. Reads are served from an in-memory snapshot; writes
// are queued and flushed before the HTTP response is sent, so a success is never
// returned before the row is committed. The same leadership lease and write
// fencing apply.
//
// The lease is a leadership lease, not a sharding mechanism: one instance serves
// at a time, a standby waits for the lease, and a write is fenced against a lost
// lease.

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import pg from 'pg';

import { DATA_DIR, DATA_FILE, DB_FILE, RECEIPTS_FILE } from './paths.mjs';
import { mergeState } from './state-merge.mjs';

const BACKENDS = new Set(['json', 'sqlite', 'postgres']);

export const STORE_BACKEND = (() => {
  const value = String(process.env.PI_STORE || 'json').trim().toLowerCase();
  if (!BACKENDS.has(value)) {
    throw new Error(`PI_STORE must be json, sqlite or postgres (got ${value})`);
  }
  return value;
})();

export const EVIDENCE_FORMAT = { json: 'ndjson/1', sqlite: 'sqlite/1', postgres: 'postgres/1' }[STORE_BACKEND];
export const LEASE_NAME = 'pi-verify-leader';

// Active-active mode (Postgres only): instances skip the leadership lease and
// write through optimistic concurrency instead. A conflicting write folds the
// other writer's document into the live state (three-way merge, see
// state-merge.mjs) and writes again; only a write that keeps losing fails
// that one request with STATE_CONFLICT. No writer's records are overwritten.
export const MULTIINSTANCE_ACTIVE_ACTIVE =
  STORE_BACKEND === 'postgres' && String(process.env.PI_MULTIINSTANCE || '').trim() === '1';

let sqlite = null;
let leaseOwner = null;

// Postgres runtime state.
let pgPool = null;
let pgReady = false;
let pgState = null;
let pgReceipts = [];
let pgReceiptBytes = 0;
let pgLease = null;
let pgRevision = 0;
// The exact document this instance last saw in the database (at pgRevision).
// It is the common ancestor for the three-way merge when a write conflicts.
let pgBaseJson = null;
let stateReloadHandler = null;

/** Register the callback that swaps the in-memory state after a conflict reload. */
export function onStateReload(fn) {
  stateReloadHandler = fn;
}
let writeQueue = Promise.resolve();
let writeError = null;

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
    -- Evidence is append-only at the storage layer, not only in application
    -- code: a direct SQL edit or delete aborts instead of silently rewriting
    -- history.
    CREATE TRIGGER IF NOT EXISTS receipts_append_only_update
      BEFORE UPDATE ON receipts
      BEGIN SELECT RAISE(ABORT, 'receipts are append-only: UPDATE refused'); END;
    CREATE TRIGGER IF NOT EXISTS receipts_append_only_delete
      BEFORE DELETE ON receipts
      BEGIN SELECT RAISE(ABORT, 'receipts are append-only: DELETE refused'); END;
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

/* ---------------------------------------------------------------- Postgres */

function pgSslOption(url) {
  const mode = String(process.env.PI_PG_SSL || '').trim().toLowerCase();
  if (mode === 'disable') return false;
  if (mode === 'require') return { rejectUnauthorized: false };
  if (mode === 'verify') return true;
  // No explicit setting: let pg parse sslmode from the URL when present.
  return url.includes('sslmode=') ? undefined : false;
}

async function loadPgPool() {
  // Static import (top of this module): bundlers/file tracers reliably
  // include pg this way; createRequire/dynamic import were not traced
  // into the Vercel function bundle and production crashed at boot.
  const Pool = pg.Pool || pg.default?.Pool;
  if (!Pool) throw new Error('PI_STORE=postgres requires the pg package: npm install pg');
  return Pool;
}

export function pgQuery(text, params) {
  if (!pgPool) throw new Error('initStorage() must be awaited before using the postgres backend');
  return pgPool.query(text, params);
}

/**
 * Connect, create the schema and load the snapshot. Idempotent. Must be awaited
 * before db() when PI_STORE=postgres.
 */
export async function initStorage() {
  if (STORE_BACKEND !== 'postgres' || pgReady) return;
  // First-boot race: several serverless instances can CREATE the same
  // tables concurrently on a fresh database ('tuple concurrently
  // updated'). Retry the whole init a few times with backoff — the
  // statements are idempotent (IF NOT EXISTS / CREATE OR REPLACE).
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await initStorageOnce();
      return;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err);
      if (!/concurrently updated|duplicate key|already exists/i.test(msg) || attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function initStorageOnce() {
  const url = String(process.env.PI_DATABASE_URL || process.env.PI_PG_URL || '').trim();
  if (!url) throw new Error('PI_STORE=postgres requires PI_DATABASE_URL');
  const Pool = await loadPgPool();
  pgPool = new Pool({
    connectionString: url,
    max: Number(process.env.PI_PG_POOL || 5),
    ssl: pgSslOption(url),
    // A stuck lock must fail loudly, not hang a payment forever.
    statement_timeout: Number(process.env.PI_PG_STATEMENT_TIMEOUT_MS || 15_000),
    query_timeout: Number(process.env.PI_PG_STATEMENT_TIMEOUT_MS || 15_000) + 5000,
  });
  await pgPool.query('SELECT 1');
  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      json TEXT NOT NULL,
      revision BIGINT NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS receipts (
      seq BIGSERIAL PRIMARY KEY,
      receipt_id TEXT NOT NULL UNIQUE,
      json TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS leases (
      name TEXT PRIMARY KEY,
      owner TEXT NOT NULL,
      expires_at BIGINT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      expires_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS assurance_cases (
      case_id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      nonce TEXT NOT NULL,
      state TEXT NOT NULL,
      json TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      idempotency_key TEXT UNIQUE,
      UNIQUE(actor, nonce)
    );
    CREATE TABLE IF NOT EXISTS assurance_events (
      seq BIGSERIAL PRIMARY KEY,
      case_id TEXT NOT NULL,
      event_seq INTEGER NOT NULL,
      json TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(case_id, event_seq)
    );
  `);
  // Evidence is append-only at the storage layer. The application only ever
  // INSERTs, but a direct SQL UPDATE/DELETE from an operator or a compromised
  // client must fail loudly instead of silently rewriting sealed history.
  await pgPool.query(`
    CREATE OR REPLACE FUNCTION coreguard_receipts_append_only()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'receipts are append-only: % refused', TG_OP;
    END;
    $$;
    DROP TRIGGER IF EXISTS receipts_append_only_guard ON receipts;
    CREATE TRIGGER receipts_append_only_guard
      BEFORE UPDATE OR DELETE ON receipts
      FOR EACH ROW EXECUTE FUNCTION coreguard_receipts_append_only();
  `);
  // Assurance case events mirror the hash-chained event list inside each
  // case JSON; the mirror is append-only for the same reason receipts are.
  await pgPool.query(`
    CREATE OR REPLACE FUNCTION coreguard_assurance_events_append_only()
    RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'assurance events are append-only: % refused', TG_OP;
    END;
    $$;
    DROP TRIGGER IF EXISTS assurance_events_append_only_guard ON assurance_events;
    CREATE TRIGGER assurance_events_append_only_guard
      BEFORE UPDATE OR DELETE ON assurance_events
      FOR EACH ROW EXECUTE FUNCTION coreguard_assurance_events_append_only();
  `);
  await pgMigrate();
  const stateRow = await pgQuery('SELECT json, revision FROM state WHERE id = 1');
  pgBaseJson = stateRow.rows[0] ? String(stateRow.rows[0].json) : null;
  pgState = pgBaseJson ? JSON.parse(pgBaseJson) : null;
  pgRevision = stateRow.rows[0] ? Number(stateRow.rows[0].revision || 0) : 0;
  const receipts = await pgQuery('SELECT json FROM receipts ORDER BY seq ASC');
  pgReceipts = receipts.rows.map((row) => JSON.parse(row.json));
  pgReceiptBytes = pgReceipts.reduce((sum, record) => sum + Buffer.byteLength(JSON.stringify(record)), 0);
  const lease = await pgQuery('SELECT owner, expires_at, updated_at FROM leases WHERE name = $1', [LEASE_NAME]);
  pgLease = lease.rows[0]
    ? { owner: lease.rows[0].owner, expiresAt: Number(lease.rows[0].expires_at), updatedAt: new Date(lease.rows[0].updated_at).toISOString() }
    : null;
  pgReady = true;
}

/** One-way import of an existing JSON data directory into Postgres. */
async function pgMigrate() {
  const existing = await pgQuery('SELECT id FROM state WHERE id = 1');
  if (existing.rows.length) return;
  const legacyState = jsonLoadState();
  const legacyReceipts = jsonReadReceipts();
  if (!legacyState && !legacyReceipts.length) return;
  const now = new Date().toISOString();
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    if (legacyState) {
      legacyState.migratedFrom = { ...(legacyState.migratedFrom || {}), json: now, receipts: legacyReceipts.length };
      await client.query('INSERT INTO state (id, json, revision, updated_at) VALUES (1, $1, 1, now())', [JSON.stringify(legacyState)]);
    }
    let imported = 0;
    for (const record of legacyReceipts) {
      const result = await client.query(
        'INSERT INTO receipts (receipt_id, json, created_at) VALUES ($1, $2, $3) ON CONFLICT (receipt_id) DO NOTHING',
        [record.receiptId, JSON.stringify(record), record.issuedAt || now]
      );
      imported += result.rowCount;
    }
    await client.query('COMMIT');
    logEvent('storage.migrated', { from: 'json', to: 'postgres', receipts: imported, state: !!legacyState });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Refuse a write when another live instance owns the lease. */
async function pgFence(client) {
  // Active-active mode has no leadership lease by design: writes are fenced
  // by the revision CAS in pgSaveState instead. Fencing against a stale
  // lease row here made every serverless boot flush throw.
  if (MULTIINSTANCE_ACTIVE_ACTIVE) return;
  const { rows } = await client.query('SELECT owner, expires_at FROM leases WHERE name = $1 FOR UPDATE', [LEASE_NAME]);
  const row = rows[0];
  if (!row || Number(row.expires_at) <= Date.now()) return;
  if (row.owner !== leaseOwner) {
    throw new Error(`leadership lease is held by ${row.owner}; refusing to write`);
  }
}

async function pgSaveState(json) {
  const client = await pgPool.connect();
  let inTx = false;
  try {
    await client.query('BEGIN');
    inTx = true;
    await pgFence(client);
    const updated = await client.query(
      'UPDATE state SET json = $1, revision = revision + 1, updated_at = now() WHERE id = 1 AND revision = $2 RETURNING revision',
      [json, pgRevision]
    );
    if (updated.rowCount === 0) {
      const existing = await client.query('SELECT json, revision FROM state WHERE id = 1');
      if (existing.rows.length) {
        await client.query('ROLLBACK');
        inTx = false;
        // Another instance wrote first. Hand the winner's document to the
        // caller, which folds it into the live state and writes again — the
        // winner's records are never overwritten with this instance's copy.
        const err = new Error('state conflict: another instance wrote first; retry the request');
        err.code = 'STATE_CONFLICT';
        err.remoteJson = String(existing.rows[0].json);
        err.remoteRevision = Number(existing.rows[0].revision);
        throw err;
      }
      const inserted = await client.query(
        'INSERT INTO state (id, json, revision, updated_at) VALUES (1, $1, 1, now()) ON CONFLICT (id) DO NOTHING',
        [json]
      );
      const after = await client.query('SELECT json, revision FROM state WHERE id = 1');
      if (inserted.rowCount === 0 && after.rows.length) {
        // Two instances booted on an empty database at once: the other one
        // seeded it first. Adopt its document instead of assuming ours landed.
        await client.query('ROLLBACK');
        inTx = false;
        const err = new Error('state conflict: another instance seeded the store first; retry the request');
        err.code = 'STATE_CONFLICT';
        err.remoteJson = String(after.rows[0].json);
        err.remoteRevision = Number(after.rows[0].revision);
        throw err;
      }
      pgRevision = Number(after.rows[0]?.revision || 1);
    } else {
      pgRevision = Number(updated.rows[0].revision);
    }
    await client.query('COMMIT');
    inTx = false;
  } catch (err) {
    if (inTx) {
      try { await client.query('ROLLBACK'); } catch { /* already rolled back */ }
    }
    throw err;
  } finally {
    client.release();
  }
}

async function pgInsertReceipt(record) {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    await pgFence(client);
    await client.query('INSERT INTO receipts (receipt_id, json, created_at) VALUES ($1, $2, $3)', [
      record.receiptId,
      JSON.stringify(record),
      record.issuedAt || new Date().toISOString(),
    ]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * One atomic fixed-window hit in Postgres. Shared by every instance, so the
 * budget is fleet-wide instead of per-process. Returns retry-after seconds
 * when the window is exhausted, otherwise null.
 */
export async function rateLimitHit(key, limit, windowMs, nowMs = Date.now()) {
  if (STORE_BACKEND !== 'postgres') throw new Error('shared rate limiting requires PI_STORE=postgres');
  if (!pgPool) throw new Error('initStorage() must be awaited before rate limiting');
  if (!limit) return null;
  const expiresAt = nowMs + windowMs;
  const { rows } = await pgQuery(
    'INSERT INTO rate_limits (key, count, expires_at) VALUES ($1, 1, $3) ' +
      'ON CONFLICT (key) DO UPDATE SET ' +
      'count = CASE WHEN rate_limits.expires_at <= $2 THEN 1 ELSE rate_limits.count + 1 END, ' +
      'expires_at = CASE WHEN rate_limits.expires_at <= $2 THEN $3 ELSE rate_limits.expires_at END ' +
      'RETURNING count, expires_at',
    [key, nowMs, expiresAt]
  );
  const row = rows[0];
  if (!row || Number(row.count) <= limit) return null;
  return Math.max(1, Math.ceil((Number(row.expires_at) - nowMs) / 1000));
}

function pgEnqueue(task) {
  writeQueue = writeQueue
    .then(task)
    .then(() => {
      // In leader mode a failed write is sticky (the process will exit at the
      // next response). In active-active mode a conflict is recoverable: the
      // next successful write clears it.
      if (MULTIINSTANCE_ACTIVE_ACTIVE) writeError = null;
    })
    .catch((err) => {
      writeError = err;
      if (err?.code === 'STATE_CONFLICT' && MULTIINSTANCE_ACTIVE_ACTIVE) {
        logEvent('storage.conflict', { message: String(err?.message || err) });
      } else {
        logEvent('storage.write_failed', { message: String(err?.message || err) });
      }
    });
  return writeQueue;
}

/** Await every queued write. Throws (sticky) once a write failed. */
export async function flushStorage() {
  await writeQueue;
  if (writeError) throw writeError;
}

async function pgTryLease(owner, ttlMs) {
  const client = await pgPool.connect();
  const now = Date.now();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT owner, expires_at FROM leases WHERE name = $1 FOR UPDATE', [LEASE_NAME]);
    const row = rows[0];
    if (!row || Number(row.expires_at) <= now || row.owner === owner) {
      await client.query(
        'INSERT INTO leases (name, owner, expires_at, updated_at) VALUES ($1, $2, $3, now()) ' +
          'ON CONFLICT (name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at, updated_at = now()',
        [LEASE_NAME, owner, now + ttlMs]
      );
      await client.query('COMMIT');
      leaseOwner = owner;
      pgLease = { owner, expiresAt: now + ttlMs, updatedAt: new Date().toISOString() };
      return { acquired: true, tookOver: !!row && row.owner !== owner };
    }
    await client.query('COMMIT');
    return { acquired: false, holder: row.owner, expiresAt: Number(row.expires_at) };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function pgRenewLease(owner, ttlMs) {
  const expiresAt = Date.now() + ttlMs;
  const result = await pgQuery('UPDATE leases SET expires_at = $1, updated_at = now() WHERE name = $2 AND owner = $3', [
    expiresAt,
    LEASE_NAME,
    owner,
  ]);
  if (result.rowCount > 0) {
    pgLease = { owner, expiresAt, updatedAt: new Date().toISOString() };
    return true;
  }
  return false;
}

async function pgReleaseLease(owner) {
  await pgQuery('DELETE FROM leases WHERE name = $1 AND owner = $2', [LEASE_NAME, owner]);
  if (pgLease?.owner === owner) pgLease = null;
}

/* -------------------------------------------------------------- public API */

export function loadState() {
  if (STORE_BACKEND === 'postgres') {
    if (!pgReady) throw new Error('initStorage() must be awaited before db() on the postgres backend');
    return pgState;
  }
  return STORE_BACKEND === 'sqlite' ? sqliteLoadState() : jsonLoadState();
}

/**
 * Cross-instance read-after-write repair. On serverless Postgres every
 * instance caches its own pgState snapshot and only reloads it when ITS
 * OWN write hits a CAS conflict. A sibling instance that just created an
 * intent is therefore invisible here until this instance happens to write
 * and conflict — the live failure was POST /api/intents 201 on instance A
 * followed by POST /api/payments/authorize 404 "intent not found" every
 * 10s on instance B until the Pi approval window expired.
 *
 * refreshPgState re-reads the state row and swaps the snapshot (via the
 * registered handler) when the stored revision is newer. Callers gate it
 * with a short TTL; it is a no-op on json/sqlite backends (single writer).
 */
export async function refreshPgState() {
  if (STORE_BACKEND !== 'postgres' || !pgReady) return false;
  // Serialized with the write queue: a refresh never interleaves with a save
  // that is mid-flight, so a queued write cannot overwrite what was just read.
  const run = writeQueue.then(async () => {
    const head = await pgQuery('SELECT revision FROM state WHERE id = 1');
    if (!head.rows.length || Number(head.rows[0].revision || 0) <= pgRevision) return false;
    const { rows } = await pgQuery('SELECT json, revision FROM state WHERE id = 1');
    if (!rows.length) return false;
    const rev = Number(rows[0].revision || 0);
    if (rev <= pgRevision) return false;
    pgAdoptRemote(String(rows[0].json), rev);
    return true;
  });
  writeQueue = run.then(
    () => {},
    () => {}
  );
  return run;
}

/**
 * Fold the database's newer document into the live state, in place. Local
 * changes that are not saved yet survive; everything a sibling instance wrote
 * arrives. The object identity of the state (and of its records) is kept, so
 * a request that is mid-flight keeps writing to the stored records.
 */
function pgAdoptRemote(remoteJson, remoteRevision) {
  const theirs = JSON.parse(remoteJson);
  if (pgState && typeof pgState === 'object' && !pgBaseJson) {
    // No common ancestor (a first boot that lost the seeding race): the
    // stored document is authoritative — keys and secrets included.
    for (const k of Object.keys(pgState)) delete pgState[k];
    Object.assign(pgState, theirs);
  } else if (pgState && typeof pgState === 'object') {
    let base = {};
    try {
      base = pgBaseJson ? JSON.parse(pgBaseJson) : {};
    } catch {
      base = {};
    }
    mergeState(base, pgState, theirs);
  } else {
    pgState = theirs;
  }
  pgBaseJson = remoteJson;
  pgRevision = remoteRevision;
  stateReloadHandler?.(pgState);
}

// Bounded optimistic write. The document is serialized when the write runs
// (not when it was requested), so consecutive saves coalesce and a conflict
// can be resolved by merging: on STATE_CONFLICT the winner's document is
// folded into the live state (three-way merge against the last document this
// instance saw) and the merged result is written at the new revision. A
// sibling's records are never overwritten by a stale copy.
const PG_SAVE_ATTEMPTS = 8;
async function pgSaveWithRetry(state, attempts = PG_SAVE_ATTEMPTS) {
  let lastErr = null;
  for (let i = 0; i < attempts; i += 1) {
    const json = JSON.stringify(state);
    if (json === pgBaseJson) return; // nothing new to store
    try {
      await pgSaveState(json);
      pgBaseJson = json;
      return;
    } catch (err) {
      lastErr = err;
      if (err?.code !== 'STATE_CONFLICT' || typeof err.remoteJson !== 'string') throw err;
      pgAdoptRemote(err.remoteJson, err.remoteRevision);
      logEvent('storage.merged', { attempt: i + 1, revision: err.remoteRevision });
      await new Promise((r) => setTimeout(r, 10 * (i + 1) + Math.floor(Math.random() * 25)));
    }
  }
  throw lastErr;
}

export function saveState(state) {
  if (STORE_BACKEND === 'postgres') {
    pgState = state;
    pgEnqueue(() => pgSaveWithRetry(state));
  } else if (STORE_BACKEND === 'sqlite') {
    sqliteSaveState(state);
  } else {
    jsonSaveState(state);
  }
}

export function appendReceiptRecord(record) {
  if (STORE_BACKEND === 'postgres') {
    pgReceipts.push(record);
    pgReceiptBytes += Buffer.byteLength(JSON.stringify(record));
    pgEnqueue(() => pgInsertReceipt(record));
  } else if (STORE_BACKEND === 'sqlite') {
    sqliteAppendReceipt(record);
  } else {
    jsonAppendReceipt(record);
  }
}

/** All receipts, oldest first. */
export function readReceiptRecords() {
  if (STORE_BACKEND === 'postgres') return [...pgReceipts];
  return STORE_BACKEND === 'sqlite' ? sqliteReadReceipts() : jsonReadReceipts();
}

/** Bytes of immutable evidence, for metrics. */
export function evidenceBytes() {
  if (STORE_BACKEND === 'postgres') return pgReceiptBytes;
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

/** Size of the local database file, for metrics (0 for JSON and Postgres). */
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
  if (STORE_BACKEND === 'json') return { acquired: true, backend: 'json' };
  const attempt = STORE_BACKEND === 'postgres' ? () => pgTryLease(owner, ttlMs) : async () => tryLease(owner, ttlMs);
  const deadline = Date.now() + Math.max(0, waitMs);
  let last = null;
  for (;;) {
    last = await attempt();
    if (last.acquired) return last;
    if (Date.now() + 500 > deadline) return last;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Renew the lease. Returns false when this process no longer owns it. */
export async function renewLease(owner, ttlMs) {
  if (STORE_BACKEND === 'postgres') return pgRenewLease(owner, ttlMs);
  if (STORE_BACKEND !== 'sqlite') return true;
  const result = sqliteDb()
    .prepare('UPDATE leases SET expires_at = ?, updated_at = ? WHERE name = ? AND owner = ?')
    .run(Date.now() + ttlMs, new Date().toISOString(), LEASE_NAME, owner);
  return result.changes > 0;
}

export async function releaseLease(owner) {
  if (STORE_BACKEND === 'postgres') {
    try {
      await pgReleaseLease(owner);
    } catch {
      /* the database may already be gone during shutdown */
    }
    return;
  }
  if (STORE_BACKEND !== 'sqlite') return;
  try {
    sqliteDb().prepare('DELETE FROM leases WHERE name = ? AND owner = ?').run(LEASE_NAME, owner);
  } catch {
    /* the database may already be gone during shutdown */
  }
  if (leaseOwner === owner) leaseOwner = null;
}

export function leaseInfo() {
  if (STORE_BACKEND === 'postgres') return pgLease;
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
