#!/usr/bin/env node
// Independent receipt verification — no CoreGuard code, no account, no session.
//
//   curl -s http://127.0.0.1:3000/api/receipts/rcpt_abc | node scripts/verify-receipt.mjs
//   node scripts/verify-receipt.mjs receipt.json
//   node scripts/verify-receipt.mjs receipt.json --key <base64 SPKI>
//   node scripts/verify-receipt.mjs receipt.json --pq-key <ML-DSA public key hex>
//
// What it does:
//   1. rebuilds the SHA-256 chain from the steps in the file,
//   2. checks the Merkle root and every inclusion proof (schema v2),
//   3. checks the Ed25519 seal against the issuer's published public key,
//   4. reports whether the verdict is consistent with the evidence.
//
// Old cg-pi-receipt/1 receipts are still accepted (chain + seal), because a
// verifier that quietly stopped accepting history would be worse than one that
// reports exactly which schema it checked.
//
// Exit code is 0 only when the receipt holds up.

import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Malformed input must be a refusal, not a stack trace: a verifier that
// crashes loudly on garbage teaches callers to ignore it.
process.on('uncaughtException', (err) => {
  console.log(`\nNOT ACCEPTED — malformed input refused: ${err.message}`);
  process.exit(1);
});

const SCHEMA = 'cg-pi-receipt/2';
const SCHEMA_V1 = 'cg-pi-receipt/1';
const MERKLE_ALG = 'cg-merkle/1';

/* ---------------------------------------------------------------- canonical */

// Total, injective canonical (must match server/canonical.mjs exactly).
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
    if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) {
      throw new TypeError('unsupported object');
    }
    const keys = Object.keys(v).sort();
    for (const k of keys) {
      if (v[k] === undefined) throw new TypeError(`undefined value for key ${JSON.stringify(k)}`);
    }
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + encode(v[k])).join(',') + '}';
  };
  return encode(value);
};

// The v1 encoder, kept only for receipts issued before schema v2.
const canonicalV1 = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalV1).join(',') + ']';
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalV1(value[k])).join(',') + '}';
};

const sha256hex = (input) => createHash('sha256').update(String(input)).digest('hex');

const leafHash = (index, commitment) => sha256hex(`${MERKLE_ALG}:LEAF:${index}:${commitment}`);
const nodeHash = (left, right) => sha256hex(`${MERKLE_ALG}:NODE:${left}:${right}`);

function rootFromProof(leaf, proof) {
  if (typeof leaf !== 'string' || !/^[0-9a-f]{64}$/.test(leaf)) throw new TypeError('bad leaf');
  if (!Array.isArray(proof)) throw new TypeError('bad proof');
  let acc = leaf;
  for (const step of proof) {
    if (!step || typeof step.hash !== 'string' || !/^[0-9a-f]{64}$/.test(step.hash)) throw new TypeError('bad proof step');
    if (step.side === 'left') acc = nodeHash(step.hash, acc);
    else if (step.side === 'right') acc = nodeHash(acc, step.hash);
    else throw new TypeError('bad proof side');
  }
  return acc;
}

function merkleRoot(leaves) {
  if (!leaves.length) throw new TypeError('empty tree');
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
  return level[0];
}

function headerOf(receipt, schema) {
  if (schema === SCHEMA_V1) {
    return { subject: receipt.subject, network: receipt.network, mode: receipt.mode, verdict: receipt.verdict };
  }
  return {
    subject: receipt.subject,
    network: receipt.network,
    mode: receipt.mode,
    verdict: receipt.verdict,
    issuedAt: receipt.issuedAt,
    reason: receipt.reason,
    // Recompute from the checks in the file: a stale digest must not excuse an
    // edited checks array.
    checksDigest: sha256hex(canonical(receipt.checks || [])),
    merkleRoot: receipt.merkle?.root,
  };
}

function digestOf(receipt) {
  const schema = receipt.schemaVersion === SCHEMA_V1 ? SCHEMA_V1 : SCHEMA;
  const enc = schema === SCHEMA_V1 ? canonicalV1 : canonical;
  let head = sha256hex(schema + '|' + enc(headerOf(receipt, schema)));
  for (const step of receipt.steps) head = sha256hex(head + '|' + enc(step));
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
const schema = receipt.schemaVersion;
const knownSchema = schema === SCHEMA || schema === SCHEMA_V1;
const v1 = schema === SCHEMA_V1;

lines.push(`receipt   ${receipt.receiptId || '—'}`);
lines.push(`schema    ${schema || 'missing'}${knownSchema ? '' : ` (expected ${SCHEMA})`}`);
lines.push(`issuer    ${receipt.issuer || '—'} · ${receipt.network || '?'} · ${receipt.mode || '?'}`);
lines.push(`verdict   ${receipt.verdict || '—'}`);
lines.push(`key from  ${keySource}`);

if (!knownSchema) {
  problems.push(`schema is ${schema || 'missing'}, expected ${SCHEMA}`);
}

let recomputed = null;
let chainOk = false;
try {
  recomputed = digestOf(receipt);
  chainOk = recomputed === receipt.chainHead;
} catch (err) {
  problems.push(`receipt contains a value the canonical encoder refuses: ${err.message}`);
}
lines.push(`chain     ${chainOk ? 'OK' : 'BROKEN'} ${String(recomputed || '').slice(0, 16)}…`);
if (!chainOk && recomputed) problems.push('the chain does not match the steps — the file was edited after sealing');

if (!v1 && knownSchema) {
  const storedChecks = sha256hex(canonical(receipt.checks || []));
  if (receipt.checksDigest !== storedChecks) {
    problems.push('the checks digest does not match the checks (the header copy was edited)');
  }
  try {
    const leaves = receipt.steps.map((step, index) => leafHash(index, canonical(step)));
    const root = merkleRoot(leaves);
    const rootOk = root === receipt.merkle?.root;
    const countOk = receipt.merkle?.leaves === receipt.steps.length;
    const algOk = receipt.merkle?.alg === MERKLE_ALG;
    const proofsOk =
      Array.isArray(receipt.merkle?.proofs) &&
      receipt.merkle.proofs.length === receipt.steps.length &&
      receipt.merkle.proofs.every((entry, index) => {
        if (!entry || entry.seq !== index + 1 || entry.leaf !== leaves[index]) return false;
        return rootFromProof(entry.leaf, entry.proof) === root;
      });
    const merkleOk = algOk && countOk && rootOk && proofsOk;
    lines.push(`merkle    ${merkleOk ? 'OK' : 'BROKEN'} ${String(root).slice(0, 16)}… · ${receipt.steps.length} leaves`);
    if (!merkleOk) problems.push('the Merkle root or its inclusion proofs do not match the sealed steps');
  } catch (err) {
    lines.push('merkle    BROKEN');
    problems.push(`the Merkle structure is not verifiable: ${err.message}`);
  }
} else {
  lines.push('merkle    not present (schema v1 has a linear chain only)');
}

if (!v1 && knownSchema && receipt.rootSeal) {
  try {
    const core = canonical({
      v: 'cg-receipt-root-seal/1',
      schema: SCHEMA,
      merkleRoot: receipt.merkle?.root,
      checksDigest: receipt.checksDigest,
      verdict: receipt.verdict,
      subject: receipt.subject,
    });
    const rsOk =
      receipt.rootSeal.alg === 'ed25519' &&
      (!publicKeyB64 || receipt.rootSeal.publicKey === publicKeyB64) &&
      verify(
        null,
        Buffer.from(core),
        createPublicKey({ key: Buffer.from(String(receipt.rootSeal.publicKey || ''), 'base64'), format: 'der', type: 'spki' }),
        Buffer.from(String(receipt.rootSeal.value || ''), 'base64')
      );
    lines.push(`rootseal  ${rsOk ? 'OK' : 'INVALID'} ed25519`);
    if (!rsOk) problems.push('the Merkle root seal does not match the sealed root');
  } catch (err) {
    problems.push(`the Merkle root seal is not verifiable: ${err.message}`);
  }
}

let sealOk = false;
if (!receipt.seal || receipt.seal.alg !== 'ed25519') {
  problems.push('no ed25519 seal on this receipt');
} else if (!publicKeyB64) {
  problems.push('no issuer key available to check the seal');
} else {
  const message = Buffer.from(`${schema}|${recomputed}|${receipt.verdict}`);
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
  lines.push(`seal      ${sealOk ? 'OK' : 'INVALID'} ed25519${receipt.seal.kid ? ` · ${receipt.seal.kid}` : ''}`);
  if (!sealOk) problems.push('the seal does not match the contents or the key');
}

// Key fingerprint binding: kid must derive from the sealing key itself,
// and --pin-kid (when supplied) must match it exactly.
if (receipt.seal?.kid && receipt.seal.publicKey) {
  let kidOk = false;
  try {
    const rawHex = Buffer.from(receipt.seal.publicKey, 'base64').subarray(-32).toString('hex');
    kidOk = createHash('sha256').update(Buffer.from(rawHex, 'hex')).digest('hex').slice(0, 16) === receipt.seal.kid;
  } catch {
    kidOk = false;
  }
  const pinKid = flag('pin-kid');
  if (pinKid && pinKid !== receipt.seal.kid) kidOk = false;
  lines.push(`kid       ${kidOk ? 'OK' : 'INVALID'} fingerprint binding${pinKid ? ' · pinned via --pin-kid' : ''}`);
  if (!kidOk) problems.push('the seal kid does not derive from the sealing key (or pinned mismatch)');
}

// Optional hybrid post-quantum attestation (Ed25519 + ML-DSA-65 over the
// canonical receipt core). Present-but-invalid is a refusal, like every
// other seal here. The ML-DSA key is pinned by --pq-key when supplied;
// without it the attested key is used and the line says so honestly —
// full quantum assurance requires pinning (the server also publishes the
// key in /api/config as pqReceiptPublicKeyHex).
if (receipt.pqAttestation) {
  try {
    const { verifyHybridMlDsa } = await import('../pq/src/hybrid.js');
    const plainCanonical = (value) => {
      if (value === null || typeof value !== 'object') return JSON.stringify(value);
      if (Array.isArray(value)) return `[${value.map(plainCanonical).join(',')}]`;
      const keys = Object.keys(value).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${plainCanonical(value[k])}`).join(',')}}`;
    };
    const core = {
      receiptId: receipt.receiptId,
      schemaVersion: receipt.schemaVersion,
      network: receipt.network ?? null,
      mode: receipt.mode ?? null,
      verdict: receipt.verdict,
      chainHead: receipt.chainHead,
      checksDigest: receipt.checksDigest ?? null,
      merkleRoot: receipt.merkle?.root ?? null,
      subject: receipt.subject ?? null,
    };
    const message = Buffer.from(plainCanonical({ v: 1, kind: 'CG_RECEIPT_PQ', core }), 'utf8');
    const pinnedFlag = flag('pq-key');
    const mldsaKey = pinnedFlag || receipt.pqAttestation.signer?.mldsaPublicKeyHex || null;
    let classicalHex = null;
    try {
      classicalHex = Buffer.from(String(publicKeyB64 || ''), 'base64').subarray(-32).toString('hex');
    } catch {
      classicalHex = null;
    }
    const pqResult = verifyHybridMlDsa({
      envelope: receipt.pqAttestation.envelope,
      message,
      classicalPublicKeys: [classicalHex, receipt.pqAttestation.signer?.ed25519PublicKeyHex].filter(Boolean),
      mldsaPublicKey: mldsaKey,
    });
    const digestOk = receipt.pqAttestation.receiptDigestSha256 === createHash('sha256').update(message).digest('hex');
    const pqOk = digestOk && pqResult.decision === 'PASS';
    lines.push(
      `pq        ${pqOk ? 'OK' : 'INVALID'} Ed25519+ML-DSA-65 · ${
        pinnedFlag ? 'ML-DSA key pinned via --pq-key' : 'ML-DSA key from attestation (unpinned — pin via --pq-key for full assurance)'
      }`
    );
    if (!pqOk) problems.push('the post-quantum attestation does not verify');
  } catch (err) {
    lines.push(`pq        ERROR ${err.message}`);
    problems.push(`pq attestation could not be verified: ${err.message}`);
  }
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

console.log(`\nACCEPTED — chain, Merkle root and seal match. VERIFIED != SAFE; UNKNOWN != success.`);
process.exit(0);
