// File-backed store for cg-guard.
//
// The memory store is for tests. A real deployment needs the commit to survive
// a crash, so this store appends one canonical JSON record per line, fsyncs the
// file before returning, and rebuilds its head/nonce map from the log on start.
// The log is append-only by construction: the module never opens it for writing
// except in append mode, and every record is chained to the previous id, so an
// edit, deletion, reorder, or splice is detected by verifyGuardLog.
//
// Scope: one writer per file. Multi-process writers need an external lock (the
// server's SQLite/Postgres lease is the model); this store deliberately does not
// pretend to provide cross-process atomicity.

import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';

import { GuardError, verifyGuardLog } from './cg-guard.mjs';

/**
 * @param {object} opts
 * @param {string} opts.path absolute or relative path to the .ndjson log
 */
export function createFileGuardStore({ path } = {}) {
  if (typeof path !== 'string' || !path.trim()) {
    throw new TypeError('createFileGuardStore: path is required');
  }
  mkdirSync(dirname(path), { recursive: true });

  const records = [];
  if (existsSync(path)) {
    const raw = readFileSync(path, 'utf8');
    const lines = raw.split('\n');
    // A crash between write and fsync can leave a partial last line. It was
    // never acknowledged, so it is dropped rather than treated as committed.
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    if (lines.length && raw.length && !raw.endsWith('\n')) lines.pop();
    for (const [index, line] of lines.entries()) {
      if (!line.trim()) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        throw new GuardError('CORRUPT_LOG', `guard log line ${index + 1} is not JSON`);
      }
      records.push(record);
    }
    const check = verifyGuardLog(records);
    if (records.length && !check.valid) {
      throw new GuardError('CORRUPT_LOG', `guard log does not verify: ${check.failures.slice(0, 3).join('; ')}`);
    }
  }

  let head = records.length ? records[records.length - 1].id : null;
  const nonces = new Map();
  for (const record of records) nonces.set(record.actor, record.nonce);

  return {
    head: () => head,
    getNonce: (actor) => nonces.get(actor) || 0,
    commit(record) {
      if (record.prev !== head) {
        throw new GuardError('STORE_CHAIN_MISMATCH', `record prev ${record.prev} does not follow head ${head}`);
      }
      const expected = (nonces.get(record.actor) || 0) + 1;
      if (record.nonce !== expected) {
        throw new GuardError('STORE_NONCE_MISMATCH', `actor nonce ${record.nonce} does not follow ${expected - 1}`);
      }
      const fd = openSync(path, 'a');
      try {
        writeSync(fd, JSON.stringify(record) + '\n');
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      records.push(record);
      head = record.id;
      nonces.set(record.actor, record.nonce);
    },
    records: () => [...records],
  };
}
