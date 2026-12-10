#!/usr/bin/env node
// Independent verifier for a cg-guard log — imports no CoreGuard code.
//
//   node scripts/verify-guard.mjs guard.ndjson
//   node scripts/verify-guard.mjs guard.ndjson --key <base64 SPKI>
//
// What it checks:
//   1. every record's id is SHA-256(canonical(core)),
//   2. every `prev` links to the previous record id,
//   3. per-actor nonces are sequential,
//   4. every preHash matches the recorded input and every postHash matches the
//      recorded output,
//   5. optional Ed25519 seals against a key you supply.
//
// Exit code is 0 only when every record holds up.

import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const GUARD_SCHEMA = 'cg-guard-record/1';
const GUARD_VERSION = 'cg-guard/1';

/* ---------------------------------------------------------------- canonical */

// Must match server/canonical.mjs exactly.
const canonical = (value) => {
  const encode = (v) => {
    if (v === null) return 'null';
    const t = typeof v;
    if (t === 'string') return JSON.stringify(v);
    if (t === 'boolean') return v ? 'b:1' : 'b:0';
    if (t === 'number') {
      if (!Number.isFinite(v)) throw new TypeError('non-finite number');
      return Object.is(v, -0) ? 'n:-0' : 'n:' + String(v);
    }
    if (t !== 'object') throw new TypeError(`unsupported type ${t}`);
    if (Array.isArray(v)) return '[' + v.map(encode).join(',') + ']';
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) throw new TypeError('unsupported object');
    const keys = Object.keys(v).sort();
    for (const k of keys) {
      if (v[k] === undefined) throw new TypeError(`undefined value for key ${JSON.stringify(k)}`);
    }
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + encode(v[k])).join(',') + '}';
  };
  return encode(value);
};

const sha256hex = (input) => createHash('sha256').update(String(input)).digest('hex');

const inputCommitment = ({ actor, operation, nonce, input }) =>
  sha256hex(canonical({ kind: `${GUARD_VERSION}:input`, actor, operation, nonce, input }));

const outputCommitment = ({ actor, operation, nonce, preHash, output }) =>
  sha256hex(canonical({ kind: `${GUARD_VERSION}:output`, actor, operation, nonce, preHash, output }));

const recordId = (core) => sha256hex(canonical(core));

/* -------------------------------------------------------------------- input */

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : null;
};
const file = args.find((a) => !a.startsWith('--') && a !== flag('key'));

let raw = '';
try {
  raw = file ? readFileSync(file, 'utf8') : readFileSync(0, 'utf8');
} catch (err) {
  console.error(`cannot read guard log: ${err.message}`);
  process.exit(2);
}

const records = [];
for (const [index, line] of raw.split('\n').entries()) {
  if (!line.trim()) continue;
  try {
    records.push(JSON.parse(line));
  } catch {
    console.error(`line ${index + 1} is not JSON`);
    process.exit(2);
  }
}

if (!records.length) {
  console.error('the guard log is empty');
  process.exit(2);
}

/* ------------------------------------------------------------------ results */

const problems = [];
const nonces = new Map();
let prev = null;

records.forEach((record, index) => {
  if (!record || typeof record !== 'object') {
    problems.push(`record ${index}: not an object`);
    return;
  }
  if (record.v !== GUARD_SCHEMA) problems.push(`record ${index}: schema is ${record.v || 'missing'}`);
  if (record.prev !== prev) problems.push(`record ${index}: prev does not link to the previous id`);
  const core = { ...record };
  delete core.id;
  delete core.seal;
  delete core.mac;
  try {
    if (recordId(core) !== record.id) problems.push(`record ${index}: id does not match the canonical core`);
  } catch (err) {
    problems.push(`record ${index}: core is not canonical (${err.message})`);
  }
  const expectedNonce = (nonces.get(record.actor) || 0) + 1;
  if (record.nonce !== expectedNonce) problems.push(`record ${index}: nonce ${record.nonce} does not follow ${expectedNonce - 1}`);
  nonces.set(record.actor, record.nonce);

  try {
    if (record.preHash !== inputCommitment(record)) problems.push(`record ${index}: preHash does not match the input`);
    const expectedPost =
      record.postHash === null
        ? null
        : outputCommitment({
            actor: record.actor,
            operation: record.operation,
            nonce: record.nonce,
            preHash: record.preHash,
            output: record.output,
          });
    if (expectedPost !== record.postHash) problems.push(`record ${index}: postHash does not match the output`);
  } catch (err) {
    problems.push(`record ${index}: input/output is not canonical (${err.message})`);
  }

  const publicKeyB64 = flag('key');
  if (publicKeyB64 && record.seal) {
    try {
      const key = createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' });
      if (!verify(null, Buffer.from(`${GUARD_SCHEMA}|${record.id}`), key, Buffer.from(String(record.seal.value || ''), 'base64'))) {
        problems.push(`record ${index}: seal does not verify`);
      }
    } catch {
      problems.push(`record ${index}: seal is unreadable`);
    }
  }
  prev = record.id;
});

const actors = [...nonces.keys()].map((actor) => `${actor}#${nonces.get(actor)}`).join(', ');
console.log(`records   ${records.length}`);
console.log(`actors    ${actors}`);
console.log(`head      ${prev}`);
console.log(`outcomes  ${records.map((r) => r.outcome).join(' → ')}`);

if (problems.length) {
  console.log('\nNOT ACCEPTED');
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exit(1);
}

console.log('\nACCEPTED — every id, chain link, nonce, input and output commitment matches.');
process.exit(0);
