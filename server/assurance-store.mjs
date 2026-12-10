// Durable case and nonce store for cg-assurance/1.
//
// Two properties are enforced at the storage layer, not by caller discipline:
//
//   * one (actor, nonce) can authorize at most one case — a UNIQUE constraint,
//     so two concurrent processes cannot both win;
//   * case events are append-only — UPDATE and DELETE abort by trigger.
//
// The memory store exists for tests and single-process tools. The SQLite store
// (node:sqlite, built into Node 22+) is the durable one and uses BEGIN IMMEDIATE
// so the insert and the nonce check are one serialized transaction.

import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

import { DATA_DIR } from './paths.mjs';
import { AssuranceError } from './assurance.mjs';

function uniqueFailure(err) {
  return /UNIQUE constraint failed: cases\.actor, cases\.nonce/.test(String(err?.message || err));
}

export function createMemoryAssuranceStore({ cases = [] } = {}) {
  const byId = new Map();
  const byIdempotency = new Map();
  for (const doc of cases) {
    byId.set(doc.caseId, doc);
    if (doc.idempotencyKey) byIdempotency.set(doc.idempotencyKey, doc.caseId);
  }
  const nonces = new Map();
  for (const doc of byId.values()) nonces.set(`${doc.actor.uid}:${doc.authorization_proof.nonce}`, doc.caseId);

  return {
    backend: 'memory',
    get: (caseId) => byId.get(caseId) || null,
    findByIdempotencyKey: (key) => (key && byIdempotency.has(key) ? byId.get(byIdempotency.get(key)) : null),
    list: () => [...byId.values()],
    put(doc) {
      const nonceKey = `${doc.actor.uid}:${doc.authorization_proof.nonce}`;
      const holder = nonces.get(nonceKey);
      if (holder && holder !== doc.caseId) {
        throw new AssuranceError('NONCE_REUSED', 'this actor nonce already authorized a different case', {
          holder,
          attempted: doc.caseId,
        });
      }
      const existing = byId.get(doc.caseId);
      if (existing && (existing.actor.uid !== doc.actor.uid || existing.authorization_proof.nonce !== doc.authorization_proof.nonce)) {
        throw new AssuranceError('CASE_IDENTITY_CHANGED', 'a case cannot change actor or nonce');
      }
      byId.set(doc.caseId, doc);
      nonces.set(nonceKey, doc.caseId);
      if (doc.idempotencyKey) byIdempotency.set(doc.idempotencyKey, doc.caseId);
      return doc;
    },
  };
}

export function createSqliteAssuranceStore({ path = join(DATA_DIR, 'assurance.db') } = {}) {
  mkdirSync(dirname(path), { recursive: true });
  const require = createRequire(import.meta.url);
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path);
  // busy_timeout first: two processes may open the same new database at the
  // same instant, and a WAL switch while another holds the lock is expected.
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    db.exec('PRAGMA journal_mode = WAL');
  } catch (err) {
    if (!/locked/i.test(String(err?.message || err))) throw err;
  }
  db.exec('PRAGMA synchronous = FULL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS cases (
      case_id TEXT PRIMARY KEY,
      actor TEXT NOT NULL,
      nonce TEXT NOT NULL,
      state TEXT NOT NULL,
      json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      idempotency_key TEXT UNIQUE,
      UNIQUE(actor, nonce)
    );
    CREATE TABLE IF NOT EXISTS case_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id TEXT NOT NULL,
      event_seq INTEGER NOT NULL,
      json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(case_id, event_seq)
    );
    CREATE TRIGGER IF NOT EXISTS case_events_append_only_update
      BEFORE UPDATE ON case_events
      BEGIN SELECT RAISE(ABORT, 'case events are append-only: UPDATE refused'); END;
    CREATE TRIGGER IF NOT EXISTS case_events_append_only_delete
      BEFORE DELETE ON case_events
      BEGIN SELECT RAISE(ABORT, 'case events are append-only: DELETE refused'); END;
  `);

  const selectById = db.prepare('SELECT json FROM cases WHERE case_id = ?');
  const selectByKey = db.prepare('SELECT json FROM cases WHERE idempotency_key = ?');
  const selectAll = db.prepare('SELECT json FROM cases ORDER BY updated_at DESC');
  const insertCase = db.prepare(
    'INSERT INTO cases (case_id, actor, nonce, state, json, updated_at, idempotency_key) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const updateCase = db.prepare('UPDATE cases SET state = ?, json = ?, updated_at = ? WHERE case_id = ?');
  const insertEvent = db.prepare(
    'INSERT OR IGNORE INTO case_events (case_id, event_seq, json, created_at) VALUES (?, ?, ?, ?)'
  );

  const parse = (row) => (row ? JSON.parse(row.json) : null);

  return {
    backend: 'sqlite',
    path,
    get(caseId) {
      return parse(selectById.get(caseId));
    },
    findByIdempotencyKey(key) {
      return key ? parse(selectByKey.get(key)) : null;
    },
    list() {
      return selectAll.all().map(parse);
    },
    put(doc) {
      const nonceKey = doc.authorization_proof.nonce;
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = parse(selectById.get(doc.caseId));
        if (existing) {
          if (existing.actor.uid !== doc.actor.uid || existing.authorization_proof.nonce !== nonceKey) {
            throw new AssuranceError('CASE_IDENTITY_CHANGED', 'a case cannot change actor or nonce');
          }
          updateCase.run(doc.state, JSON.stringify(doc), doc.updated_at, doc.caseId);
        } else {
          try {
            insertCase.run(
              doc.caseId,
              doc.actor.uid,
              nonceKey,
              doc.state,
              JSON.stringify(doc),
              doc.updated_at,
              doc.idempotencyKey || null
            );
          } catch (err) {
            if (uniqueFailure(err)) {
              const holder = db
                .prepare('SELECT case_id FROM cases WHERE actor = ? AND nonce = ?')
                .get(doc.actor.uid, nonceKey);
              throw new AssuranceError('NONCE_REUSED', 'this actor nonce already authorized a different case', {
                holder: holder?.case_id || null,
                attempted: doc.caseId,
              });
            }
            if (/UNIQUE constraint failed: cases\.idempotency_key/.test(String(err?.message || err))) {
              throw new AssuranceError('IDEMPOTENCY_CONFLICT', 'this idempotency key already belongs to another case');
            }
            throw err;
          }
        }
        for (const event of doc.events) {
          insertEvent.run(doc.caseId, event.seq, JSON.stringify(event), event.at);
        }
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
      return doc;
    },
    close() {
      db.close();
    },
  };
}

/**
 * Postgres-backed store for deployments whose main storage backend is
 * Postgres (e.g. serverless hosts with an ephemeral local filesystem, where
 * the SQLite store would fall back to volatile memory).
 *
 * The store contract is intentionally cache-fronted: `init()` loads every
 * case once, reads/writes hit the cache, and each `put` writes through to
 * Postgres before returning. Uniqueness of (actor, nonce) is enforced by
 * the database constraint as well as the cache, so two instances racing the
 * same nonce across processes still produce exactly one winner — the loser
 * gets NONCE_REUSED from the database's unique-violation, not from a stale
 * local view. Case events are mirrored into assurance_events, which is
 * append-only by trigger (installed in storage.mjs initStorage).
 */
export function createPostgresAssuranceStore({ query } = {}) {
  if (typeof query !== 'function') throw new TypeError('createPostgresAssuranceStore requires a query(text, params) function');

  const byId = new Map();
  const byIdempotency = new Map();
  const nonces = new Map();
  let initialized = false;

  function cacheRow(row) {
    const doc = JSON.parse(row.json);
    byId.set(doc.caseId, doc);
    nonces.set(`${doc.actor.uid}:${doc.authorization_proof.nonce}`, doc.caseId);
    if (row.idempotency_key) byIdempotency.set(row.idempotency_key, doc.caseId);
    return doc;
  }

  async function init() {
    if (initialized) return;
    const { rows } = await query(
      'SELECT case_id, actor, nonce, json, idempotency_key FROM assurance_cases ORDER BY updated_at DESC'
    );
    for (const row of rows) cacheRow(row);
    initialized = true;
  }

  // Read-through on a cache miss: another instance may have written the case
  // after this process loaded its snapshot. Without this, cross-instance
  // visibility would depend on startup order, which is not a property a
  // shared store may have.
  async function loadBy(column, value) {
    const { rows } = await query(
      `SELECT case_id, actor, nonce, json, idempotency_key FROM assurance_cases WHERE ${column} = $1`,
      [value]
    );
    return rows.length ? cacheRow(rows[0]) : null;
  }

  return {
    backend: 'postgres',
    path: null,
    init,
    async get(caseId) {
      await init();
      // The database row is the reference: another instance may have advanced
      // the case (executed/settled) since this process cached it. A cache hit
      // must never serve a stale state back into a state transition.
      const fresh = await loadBy('case_id', caseId);
      return fresh || byId.get(caseId) || null;
    },
    async findByIdempotencyKey(key) {
      await init();
      if (!key) return null;
      const fresh = await loadBy('idempotency_key', key);
      if (fresh) return fresh;
      return byIdempotency.has(key) ? byId.get(byIdempotency.get(key)) : null;
    },
    async list() {
      await init();
      const { rows } = await query(
        'SELECT case_id, actor, nonce, json, idempotency_key FROM assurance_cases ORDER BY updated_at DESC'
      );
      for (const row of rows) cacheRow(row);
      return [...byId.values()];
    },
    async put(doc) {
      await init();
      const nonce = doc.authorization_proof.nonce;
      const nonceKey = `${doc.actor.uid}:${nonce}`;
      const holder = nonces.get(nonceKey);
      if (holder && holder !== doc.caseId) {
        throw new AssuranceError('NONCE_REUSED', 'this actor nonce already authorized a different case', {
          holder,
          attempted: doc.caseId,
        });
      }
      // Decide insert-vs-update from the database row, not the cache: another
      // instance may have created the case after this process loaded it.
      const existing = (await loadBy('case_id', doc.caseId)) || byId.get(doc.caseId) || null;
      if (existing && (existing.actor.uid !== doc.actor.uid || existing.authorization_proof.nonce !== nonce)) {
        throw new AssuranceError('CASE_IDENTITY_CHANGED', 'a case cannot change actor or nonce');
      }
      if (!existing) {
        // Cross-instance nonce race backstop: the cache may not know about a
        // case another worker authorized with this nonce a moment ago. The
        // UNIQUE constraint would also catch it at INSERT; this just turns
        // it into the precise error before writing anything.
        const { rows: holderRows } = await query('SELECT case_id FROM assurance_cases WHERE actor = $1 AND nonce = $2', [
          doc.actor.uid,
          nonce,
        ]);
        const dbHolder = holderRows[0]?.case_id || null;
        if (dbHolder && dbHolder !== doc.caseId) {
          throw new AssuranceError('NONCE_REUSED', 'this actor nonce already authorized a different case', {
            holder: dbHolder,
            attempted: doc.caseId,
          });
        }
      }
      try {
        if (existing) {
          await query('UPDATE assurance_cases SET state = $1, json = $2, updated_at = $3 WHERE case_id = $4', [
            doc.state,
            JSON.stringify(doc),
            doc.updated_at,
            doc.caseId,
          ]);
        } else {
          await query(
            'INSERT INTO assurance_cases (case_id, actor, nonce, state, json, updated_at, idempotency_key) VALUES ($1, $2, $3, $4, $5, $6, $7)',
            [doc.caseId, doc.actor.uid, nonce, doc.state, JSON.stringify(doc), doc.updated_at, doc.idempotencyKey || null]
          );
        }
      } catch (err) {
        if (err && err.code === '23505') {
          // Unique violation: either the (actor, nonce) pair or the
          // idempotency key is already held — by this instance's cache or
          // by another process. Ask the database who holds the nonce.
          let dbHolder = null;
          try {
            const found = await query('SELECT case_id FROM assurance_cases WHERE actor = $1 AND nonce = $2', [
              doc.actor.uid,
              nonce,
            ]);
            dbHolder = found.rows[0]?.case_id || null;
          } catch {
            dbHolder = null;
          }
          if (dbHolder && dbHolder !== doc.caseId) {
            throw new AssuranceError('NONCE_REUSED', 'this actor nonce already authorized a different case', {
              holder: dbHolder,
              attempted: doc.caseId,
            });
          }
          throw new AssuranceError('IDEMPOTENCY_CONFLICT', 'this idempotency key already belongs to another case');
        }
        throw err;
      }
      for (const event of doc.events) {
        await query(
          'INSERT INTO assurance_events (case_id, event_seq, json, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (case_id, event_seq) DO NOTHING',
          [doc.caseId, event.seq, JSON.stringify(event), event.at]
        );
      }
      byId.set(doc.caseId, doc);
      nonces.set(nonceKey, doc.caseId);
      if (doc.idempotencyKey) byIdempotency.set(doc.idempotencyKey, doc.caseId);
      return doc;
    },
  };
}
