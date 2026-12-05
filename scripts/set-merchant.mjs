#!/usr/bin/env node
// Operator-only store owner setup. It writes the ledger file, so it is reachable
// only by someone with shell access to the deployment — no HTTP route runs it.
//
//   node scripts/set-merchant.mjs <uid> [username]   set the owner
//   node scripts/set-merchant.mjs --show             print the current owner
//   node scripts/set-merchant.mjs --clear            remove a ledger-set owner
//
// The server reads the ledger into memory at boot, so restart it afterwards.
// A deployment that sets PI_MERCHANT_UID does not need this script; the env pin
// always wins and this script refuses to run against it.

import { db, save, event, DATA_DIR } from '../server/store.mjs';

const PINNED = String(process.env.PI_MERCHANT_UID || '').trim();
const args = process.argv.slice(2);

function fail(message) {
  console.error(`set-merchant: ${message}`);
  process.exit(1);
}

function show() {
  const record = db().merchant;
  if (PINNED) {
    console.log(`owner: ${record?.username || 'configured merchant'} (uid ${PINNED}) — pinned by PI_MERCHANT_UID`);
  } else if (record?.uid) {
    console.log(`owner: ${record.username || 'merchant'} (uid ${record.uid}, source ${record.source || 'claim'})`);
  } else {
    console.log('owner: none — this store has no owner');
  }
  console.log(`data:  ${DATA_DIR}`);
}

if (!args.length || args[0] === '--help' || args[0] === '-h') {
  console.log('usage: node scripts/set-merchant.mjs <uid> [username]');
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
  console.log(`owner cleared — writes to the store are closed until an owner is configured\nrestart the server to apply`);
  process.exit(0);
}

const uid = String(args[0]).trim();
const username = String(args[1] || '').trim() || uid;
if (!uid || uid.length > 128 || /\s/.test(uid)) fail('uid must be a non-empty, whitespace-free string (<= 128 chars)');
if (username.length > 64) fail('username must be 64 characters or fewer');

db().merchant = {
  uid,
  username,
  source: 'operator',
  claimedAt: new Date().toISOString(),
};
event('merchant.owner-set', { uid, username, via: 'operator-script' });
save();

console.log(`owner set: ${username} (uid ${uid})\ndata:      ${DATA_DIR}\nrestart the server to apply — it holds the ledger in memory`);
