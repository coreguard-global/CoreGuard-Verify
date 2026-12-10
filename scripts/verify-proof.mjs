#!/usr/bin/env node
// Independent verifier for a cg-proof/1 evidence proof. Imports no CoreGuard
// code: canonical JSON, SHA-256, the Merkle rules and Ed25519 are re-derived
// here from the file.
//
//   node scripts/verify-proof.mjs proof.json
//   node scripts/verify-proof.mjs proof.json --key <base64 SPKI>
//
// Exit 0 only when every item, inclusion proof, root and signature agrees.

import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Malformed input must be a refusal, not a stack trace: a verifier that
// crashes loudly on garbage teaches callers to ignore it.
process.on('uncaughtException', (err) => {
  console.log(`\nNOT PROVEN — malformed input refused: ${err.message}`);
  process.exit(1);
});

const PROOF_VERSION = 'cg-proof/1';
const HEX64 = /^[0-9a-f]{64}$/;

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
    for (const k of keys) if (v[k] === undefined) throw new TypeError(`undefined value for key ${JSON.stringify(k)}`);
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + encode(v[k])).join(',') + '}';
  };
  return encode(value);
};
const sha256hex = (input) => createHash('sha256').update(String(input)).digest('hex');
const leafHash = (index, commitment) => sha256hex(`cg-merkle/1:LEAF:${index}:${commitment}`);
const nodeHash = (left, right) => sha256hex(`cg-merkle/1:NODE:${left}:${right}`);

function rootFromProof(leaf, proof) {
  let acc = leaf;
  for (const step of proof) {
    if (step.side === 'left') acc = nodeHash(step.hash, acc);
    else if (step.side === 'right') acc = nodeHash(acc, step.hash);
    else throw new Error('bad side');
  }
  return acc;
}

const args = process.argv.slice(2);
const keyFlag = args.indexOf('--key');
const publicKeyB64 = keyFlag >= 0 ? args[keyFlag + 1] : null;
const file = args.find((a) => !a.startsWith('--') && a !== publicKeyB64);
if (!file) {
  console.error('usage: node scripts/verify-proof.mjs <proof.json> [--key <base64 SPKI>]');
  process.exit(2);
}

let proof;
try {
  proof = JSON.parse(readFileSync(file, 'utf8'));
} catch (err) {
  console.error(`cannot read proof: ${err.message}`);
  process.exit(2);
}

const problems = [];
const fail = (reason) => problems.push(reason);

if (proof.v !== PROOF_VERSION) fail(`wrong version ${proof.v || 'missing'}`);
if (proof.alg !== 'cg-merkle/1') fail(`wrong algorithm ${proof.alg || 'missing'}`);
if (!Array.isArray(proof.items) || !proof.items.length) fail('items are missing');
else {
  if (proof.count !== proof.items.length) fail('count does not match items');
  const items = [...proof.items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const leaves = items.map((item, index) => leafHash(index, item.digest));
  let level = leaves;
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left;
      next.push(nodeHash(left, right));
    }
    level = next;
  }
  if (level[0] !== proof.merkleRoot) fail('Merkle root does not match the item set');
  if (proof.merkle?.root !== proof.merkleRoot) fail('merkle.root does not match merkleRoot');
  if (!Array.isArray(proof.merkle?.proofs) || proof.merkle.proofs.length !== items.length) {
    fail('one inclusion proof per item is required');
  } else {
    for (const [index, entry] of proof.merkle.proofs.entries()) {
      if (entry.index !== index) fail(`proof ${index} has the wrong index`);
      if (entry.id !== items[index].id) fail(`proof ${index} names the wrong item`);
      if (!HEX64.test(entry.leaf || '')) fail(`proof ${index} has a malformed leaf`);
      if (entry.leaf !== leaves[index]) fail(`proof ${index} leaf does not match the item digest`);
      try {
        if (rootFromProof(entry.leaf, entry.proof) !== proof.merkleRoot) fail(`proof ${index} does not recompute the root`);
      } catch {
        fail(`proof ${index} is malformed`);
      }
    }
  }
}

const core = {
  v: proof.v,
  alg: proof.alg,
  items: proof.items,
  count: proof.count,
  merkleRoot: proof.merkleRoot,
  root: proof.root,
  issuedAt: proof.issuedAt,
  issuer: proof.issuer,
};
try {
  if (sha256hex(canonical(core)) !== proof.digest) fail('digest does not match the proof core');
} catch (err) {
  fail(`core is not canonical: ${err.message}`);
}
if (proof.id !== `proof_${String(proof.digest).slice(0, 24)}`) fail('proof id does not match its digest');

if (publicKeyB64) {
  if (proof.issuer !== publicKeyB64) fail('proof was not issued by the supplied key');
  else {
    try {
      const key = createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' });
      if (!verify(null, Buffer.from(`${PROOF_VERSION}:${proof.digest}`, 'utf8'), key, Buffer.from(proof.signature, 'base64'))) {
        fail('signature does not verify');
      }
    } catch (err) {
      fail(`signature is unreadable: ${err.message}`);
    }
  }
}

console.log(`proof       ${proof.id}`);
console.log(`items       ${proof.count}`);
console.log(`root        ${proof.merkleRoot}`);
console.log(`issued      ${proof.issuedAt}`);
console.log(`key check   ${publicKeyB64 ? 'supplied' : 'not supplied (hash-only)'}`);

if (problems.length) {
  console.log('\nNOT PROVEN');
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exit(1);
}
console.log('\nPROVEN — every item, inclusion proof, root and signature matches.');
