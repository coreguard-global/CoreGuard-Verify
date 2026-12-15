#!/usr/bin/env node
// Operator-only store owner setup and handover. It writes the ledger file, so it
// is reachable only by someone with shell access to the deployment — no HTTP
// route runs it.
//
//   node scripts/set-merchant.mjs <uid> [username]             first owner only
//   node scripts/set-merchant.mjs --handover <uid> [username]  move an owned store
//   node scripts/set-merchant.mjs --show                       print the current owner
//   node scripts/set-merchant.mjs --clear                      remove a ledger-set owner
//
// A handover is the only way to move an owned store, and it is deliberately
// louder than a set: the record keeps who it came from, the event log names both
// accounts, and the old owner loses the ledger and every price write as soon as
// the server restarts. A deployment pinned with PI_MERCHANT_UID changes that
// variable instead — the pin always wins, so this script refuses to run.

import { db, save, event, DATA_DIR } from '../server/store.mjs';
import { initStorage, flushStorage } from '../server/storage.mjs';

// Postgres needs its connection and snapshot before db() is usable.
await initStorage();

const PINNED = String(process.env.PI_MERCHANT_UID || '').trim();
const args = process.argv.slice(2);
const HANDOVER = args[0] === '--handover';

function fail(message) {
  console.error(`set-merchant: ${message}`);
  process.exit(1);
}

function label(record) {
  if (!record?.uid) return 'none';
  return `${record.username || 'merchant'} (uid ${record.uid}, source ${record.source || 'claim'})`;
}

function show() {
  if (PINNED) {
    const record = db().merchant;
    const username = record?.uid === PINNED ? record.username : null;
    console.log(`owner: ${username || 'configured merchant'} (uid ${PINNED}) — pinned by PI_MERCHANT_UID`);
  } else {
    console.log(`owner: ${label(db().merchant)}`);
  }
  console.log(`data:  ${DATA_DIR}`);
}

if (!args.length || args[0] === '--help' || args[0] === '-h') {
  console.log('usage: node scripts/set-merchant.mjs <uid> [username]');
  console.log('       node scripts/set-merchant.mjs --handover <uid> [username]');
  console.log('       node scripts/set-merchant.mjs --show');
  console.log('       node scripts/set-merchant.mjs --clear');
  process.exit(args.length ? 0 : 1);
}

if (args[0] === '--show') {
  show();
  process.exit(0);
}

// A pinned deployment ignores the ledger record, so writing one would be a silent
// no-op and a confusing one.
if (PINNED) fail('PI_MERCHANT_UID is set in this environment and wins over the ledger; change that variable instead');

if (args[0] === '--clear') {
  if (!db().merchant) {
    console.log('no ledger-set owner to clear');
    process.exit(0);
  }
  delete db().merchant;
  event('merchant.owner-cleared', { via: 'operator-script' });
  save();
  await flushStorage();
  console.log('owner cleared — writes to the store are closed until an owner is configured');
  console.log('restart the server to apply');
  process.exit(0);
}

if (HANDOVER && !String(args[1] || '').trim()) fail('--handover needs the new owner uid: --handover <uid> [username]');
const uid = String(HANDOVER ? args[1] : args[0] ?? '').trim();
if (!uid || uid === 'undefined') fail('a uid is required');
const username = String(HANDOVER ? args[2] : args[1] || '').trim() || uid;
if (!HANDOVER && !args[0]) fail('a uid is required');
if (!uid || uid.length > 128 || /\s/.test(uid)) fail('uid must be a non-empty, whitespace-free string (<= 128 chars)');
if (username.length > 64) fail('username must be 64 characters or fewer');

const current = db().merchant;

if (HANDOVER) {
  if (!current?.uid) {
    fail('this store has no owner to hand over from — establish one first with: node scripts/set-merchant.mjs <uid> [username]');
  }
  if (current.uid === uid) fail(`${current.username || 'that account'} already owns the store`);
  db().merchant = {
    uid,
    username,
    source: 'handover',
    claimedAt: new Date().toISOString(),
    handover: { from: { uid: current.uid, username: current.username || 'merchant' }, at: new Date().toISOString() },
  };
  event('merchant.handed-over', { from: current.uid, to: uid, via: 'operator-script' });
} else {
  if (current?.uid) {
    fail(
      `this store already has an owner (${current.username || current.uid}); move it explicitly with --handover <uid> [username]`
    );
  }
  db().merchant = { uid, username, source: 'operator', claimedAt: new Date().toISOString() };
  event('merchant.owner-set', { uid, username, via: 'operator-script' });
}

save();
await flushStorage();

if (HANDOVER) {
  console.log(`handover: ${current.username || current.uid} -> ${username} (uid ${uid})`);
  console.log(
    `note:     ${current.username || 'the old owner'} loses the ledger and every price write when the server restarts — only ${username} can write from then on`
  );
} else {
  console.log(`owner set: ${username} (uid ${uid})`);
}
console.log(`data:      ${DATA_DIR}`);
console.log('restart the server to apply — it holds the ledger in memory');
