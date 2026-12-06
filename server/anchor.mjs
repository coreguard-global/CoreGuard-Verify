// Daily evidence anchor.
//
// One signed Merkle root over a day's evidence receipts. Anyone holding the
// anchor and the day's chain heads can recompute the root and check the
// signature against the published issuer key — without trusting this server
// to still be honest about what it issued that day.
//
// Leaves are the evidence receipts' chainHeads in issuance order (oldest
// first). Pairs are hashed with domain separation; an odd leaf at any level
// is paired with itself, exactly like robot-anchor.js, so the two agree.

import { createPublicKey, sign, verify } from 'node:crypto';

import { canonical, sha256hex } from './receipts.mjs';
import { keypair } from './store.mjs';
import { issuerKeyHistory } from './kms.mjs';
import { allReceipts } from './evidence.mjs';

export const ANCHOR_VERSION = 'cg-anchor/1';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function leafHash(chainHead) {
  return sha256hex(`cg-anchor/1:LEAF:${chainHead}`);
}

function nodeHash(left, right) {
  return sha256hex(`cg-anchor/1:NODE:${left}:${right}`);
}

export function merkleRoot(leaves) {
  if (!Array.isArray(leaves) || leaves.length === 0) return sha256hex('cg-anchor/1:EMPTY');
  let level = leaves.map(leafHash);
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

function anchorCore({ date, count, root, issuedAt, issuer }) {
  return { v: ANCHOR_VERSION, date, count, root, issuedAt, issuer };
}

/** Build (and sign) the anchor for one UTC day from stored evidence receipts. */
export function buildDailyAnchor(date, { issuedAt = new Date().toISOString() } = {}) {
  if (typeof date !== 'string' || !DATE_RE.test(date)) {
    throw new TypeError('date must be YYYY-MM-DD');
  }
  const dayReceipts = allReceipts()
    .filter((receipt) => typeof receipt.issuedAt === 'string' && receipt.issuedAt.startsWith(date))
    .slice()
    .reverse(); // evidence store is newest-first; anchors are oldest-first
  const leaves = dayReceipts.map((receipt) => receipt.chainHead).filter((head) => typeof head === 'string');
  const issuer = keypair('issuer');
  const core = anchorCore({
    date,
    count: leaves.length,
    root: merkleRoot(leaves),
    issuedAt,
    issuer: issuer.publicKey,
  });
  const bytes = Buffer.from(canonical(core), 'utf8');
  return {
    ...core,
    leaves,
    digest: sha256hex(canonical(core)),
    signature: sign(null, bytes, issuer.privateKeyObject).toString('base64'),
  };
}

/**
 * Verify an anchor against its leaves and the published issuer key.
 * Pure check: recomputes the root and digest, then verifies the signature.
 */
export function verifyDailyAnchor(anchor, { pinnedIssuers } = {}) {
  const fail = (reason) => ({ valid: false, reason });
  if (!anchor || typeof anchor !== 'object') return fail('anchor must be an object');
  const { v, date, count, root, issuedAt, issuer, leaves, digest, signature } = anchor;
  if (v !== ANCHOR_VERSION) return fail('wrong anchor version');
  if (typeof date !== 'string' || !DATE_RE.test(date)) return fail('date must be YYYY-MM-DD');
  if (!Array.isArray(leaves)) return fail('leaves must be an array');
  if (count !== leaves.length) return fail('count does not match leaves');
  if (typeof issuer !== 'string' || !issuer) return fail('issuer is required');
  if (typeof signature !== 'string' || !signature) return fail('signature is required');

  const core = anchorCore({ date, count, root, issuedAt, issuer });
  let canonicalCore;
  try {
    canonicalCore = canonical(core);
  } catch {
    return fail('anchor core is not canonical');
  }
  if (sha256hex(canonicalCore) !== digest) return fail('digest does not match anchor core');
  if (merkleRoot(leaves) !== root) return fail('root does not match leaves');

  const pair = keypair('issuer');
  const pinned = pinnedIssuers?.length
    ? new Set(pinnedIssuers)
    : new Set([pair.publicKey, ...issuerKeyHistory().map((key) => key.spki)]);
  if (!pinned.has(issuer)) return fail('anchor was not signed by a published issuer key');
  let issuerKey;
  try {
    issuerKey = createPublicKey({ key: Buffer.from(issuer, 'base64'), format: 'der', type: 'spki' });
  } catch {
    return fail('issuer is not a readable Ed25519 public key');
  }
  let ok = false;
  try {
    ok = verify(null, Buffer.from(canonicalCore, 'utf8'), issuerKey, Buffer.from(signature, 'base64'));
  } catch {
    ok = false;
  }
  if (!ok) return fail('signature does not verify');
  return { valid: true, reason: 'ok' };
}
