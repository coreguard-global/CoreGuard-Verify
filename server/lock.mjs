// Single-writer guard.
//
// The ledger is one JSON document written with tmp-file + rename. That is safe for
// one process, but two processes sharing PI_DATA_DIR would silently overwrite each
// other's last write. This lock makes that failure loud at startup instead of quiet
// later: the second process refuses to start, and a lock left by a crashed process
// is reclaimed only when its pid is gone.
//
// It is a local lock, not a distributed one. Multi-host deployments need a shared
// database or a real distributed lock; see docs/OPERATIONS.md.

import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';

import { DATA_DIR } from './store.mjs';

const LOCK_FILE = join(DATA_DIR, 'server.lock');

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but belongs to another user.
    return err?.code === 'EPERM';
  }
}

function readOwner(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Acquire the data-directory lock or exit non-zero.
 * @returns {() => void} release function (idempotent)
 */
export function acquireDataLock() {
  if (String(process.env.PI_LOCK || '1').trim() === '0') return () => {};

  mkdirSync(DATA_DIR, { recursive: true });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(LOCK_FILE, 'wx');
      try {
        writeSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }) + '\n');
      } finally {
        closeSync(fd);
      }
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        // Only remove a lock this process still owns; never delete someone else's.
        const owner = readOwner(LOCK_FILE);
        if (owner && owner.pid === process.pid) {
          try {
            unlinkSync(LOCK_FILE);
          } catch {
            /* already gone */
          }
        }
      };
      process.once('exit', release);
      return release;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      const owner = readOwner(LOCK_FILE);
      if (owner && isAlive(owner.pid)) {
        console.error(
          `REFUSING TO START: ${LOCK_FILE} is held by pid ${owner.pid} (started ${owner.startedAt || 'unknown'}). ` +
            'One process owns a data directory. Use a different PI_DATA_DIR or stop the running server.'
        );
        process.exit(1);
      }
      // Stale lock from a crash: remove it and try once more.
      try {
        unlinkSync(LOCK_FILE);
      } catch {
        /* raced with another starter; the next open will tell the truth */
      }
    }
  }

  console.error(`REFUSING TO START: could not acquire ${LOCK_FILE}.`);
  process.exit(1);
}
