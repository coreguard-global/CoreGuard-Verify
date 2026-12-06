// Filesystem layout for the data directory.
//
// One module owns the paths so store, evidence, storage and lock never disagree
// about where a file lives. PI_DATA_DIR is the only input.

import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// PI_DATA_DIR exists so a verification run can exercise a throwaway ledger (the
// operator-only ownership scenario) without touching the real store.
export const DATA_DIR = process.env.PI_DATA_DIR ? resolve(process.env.PI_DATA_DIR) : join(here, '..', '.data');

// Mutable bookkeeping (price book, intents, payments, sessions, keys).
export const DATA_FILE = join(DATA_DIR, 'store.json');

// Immutable evidence, one complete JSON document per line.
export const RECEIPTS_FILE = join(DATA_DIR, 'receipts.ndjson');

// The shared SQLite database when PI_STORE=sqlite.
export const DB_FILE = join(DATA_DIR, 'store.db');

// Structured audit trail: who did what, per merchant tenant. Append-only NDJSON,
// separate from evidence (evidence is about payments; audit is about operators).
export const AUDIT_FILE = join(DATA_DIR, 'audit.ndjson');

// Local single-writer lock for the JSON backend.
export const LOCK_FILE = join(DATA_DIR, 'server.lock');
