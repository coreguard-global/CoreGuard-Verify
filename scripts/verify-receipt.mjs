#!/usr/bin/env node
// Independent receipt verification — no CoreGuard code, no account, no session.
//
//   curl -s http://127.0.0.1:3000/api/receipts/rcpt_abc | node scripts/verify-receipt.mjs
//   node scripts/verify-receipt.mjs receipt.json
//   node scripts/verify-receipt.mjs receipt.json --key <base64 SPKI>
//
// What it does:
//   1. rebuilds the SHA-256 chain from the steps in the file,
//   2. checks the Ed25519 seal against the issuer's published public key,
//   3. reports whether the verdict is consistent with the evidence.
//
// Exit code is 0 only when the receipt holds up.

import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const SCHEMA = 'cg-pi-receipt/1';

/* ---------------------------------------------------------------- canonical */

const canonical = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return (
    '{' +
    Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
      .join(',') +
    '}'
  );
};

const sha256hex = (input) => createHash('sha256').update(String(input)).digest('hex');

function digestOf(receipt) {
  let head = sha256hex(SCHEMA + '|' + canonical({ subject: receipt.subject, network: receipt.network, mode: receipt.mode, verdict: receipt.verdict }));
  for (const step of receipt.steps) head = sha256hex(head + '|' + canonical(step));
  return head;
}

/* -------------------------------------------------------------------- input */

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : null;
};
// Values belonging to flags are not file names: `--endpoint http://…` used to be
// read as a path, which broke piped input in CI.
const file = args.find((a) => !a.startsWith('--') && a !== flag('key') && a !== flag('endpoint'));

let raw = '';
try {
  raw = file ? readFileSync(file, 'utf8') : readFileSync(0, 'utf8');
} catch (err) {
  console.error(`cannot read receipt: ${err.message}`);
  process.exit(2);
}

let receipt = null;
try {
  const parsed = JSON.parse(raw);
  receipt = parsed.receipt || parsed;
} catch {
  console.error('that is not JSON');
  process.exit(2);
}

if (!receipt || !Array.isArray(receipt.steps) || !receipt.subject) {
  console.error('not a CoreGuard receipt: missing subject or steps');
  process.exit(2);
}

/* ---------------------------------------------------------------------- key */

let publicKeyB64 = flag('key');
let keySource = 'provided with --key';

if (!publicKeyB64) {
  const endpoint = (flag('endpoint') || 'http://127.0.0.1:3000').replace(/\/$/, '');
  try {
    const res = await fetch(endpoint + '/api/issuer-key');
    const data = await res.json();
    publicKeyB64 = data.publicKey;
    keySource = `${endpoint}/api/issuer-key`;
  } catch {
    publicKeyB64 = receipt.seal?.publicKey || null;
    keySource = 'the receipt itself (self-declared — compare it with the published key)';
  }
}

/* ------------------------------------------------------------------ results */

const problems = [];
const lines = [];

lines.push(`receipt   ${receipt.receiptId || '—'}`);
lines.push(`issuer    ${receipt.issuer || '—'} · ${receipt.network || '?'} · ${receipt.mode || '?'}`);
lines.push(`verdict   ${receipt.verdict || '—'}`);
lines.push(`key from  ${keySource}`);

if (receipt.schemaVersion !== SCHEMA) {
  problems.push(`schema is ${receipt.schemaVersion || 'missing'}, expected ${SCHEMA}`);
}

const recomputed = digestOf(receipt);
const chainOk = recomputed === receipt.chainHead;
lines.push(`chain     ${chainOk ? 'OK' : 'BROKEN'} ${recomputed.slice(0, 16)}…`);
if (!chainOk) problems.push('the chain does not match the steps — the file was edited after sealing');

let sealOk = false;
if (!receipt.seal || receipt.seal.alg !== 'ed25519') {
  problems.push('no ed25519 seal on this receipt');
} else if (!publicKeyB64) {
  problems.push('no issuer key available to check the seal');
} else {
  const message = Buffer.from(`${SCHEMA}|${recomputed}|${receipt.verdict}`);
  try {
    sealOk = verify(
      null,
      message,
      createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' }),
      Buffer.from(String(receipt.seal.value || ''), 'base64')
    );
  } catch {
    sealOk = false;
  }
  lines.push(`seal      ${sealOk ? 'OK' : 'INVALID'} ed25519`);
  if (!sealOk) problems.push('the seal does not match the contents or the key');
}

const failedChecks = (receipt.checks || []).filter((c) => !c.pass);
if (receipt.verdict === 'ALLOW' && failedChecks.length) {
  problems.push(`verdict ALLOW but ${failedChecks.length} check(s) failed`);
}
if (receipt.verdict === 'ALLOW' && !String(receipt.reason || '').length) {
  problems.push('verdict ALLOW with no reason recorded');
}

const stepsOk = receipt.steps.length > 0 && receipt.steps.every((s, i) => s.seq === i + 1);
lines.push(`steps     ${receipt.steps.length} ${stepsOk ? 'ordered' : 'OUT OF ORDER'}`);
if (!stepsOk) problems.push('steps are empty or out of order');

console.log(lines.join('\n'));

if (problems.length) {
  console.log('\nNOT ACCEPTED');
  for (const p of problems) console.log(`  - ${p}`);
  process.exit(1);
}

console.log(`\nACCEPTED — chain and seal match. VERIFIED != SAFE; UNKNOWN != success.`);
process.exit(0);
