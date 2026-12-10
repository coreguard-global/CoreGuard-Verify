// cg-proof/1 — evidence proof backend.
//
// Scope, stated before anything else: this is a signed Merkle proof that a set
// of evidence items (receipt chain heads or assurance-case digests) existed in
// exactly that set at a point in time. It is NOT a zero-knowledge proof and it
// does not prove that an execution was correct; it proves inclusion and
// authenticity of the evidence itself.
//
// A verifier needs only this file's format: canonical JSON, SHA-256, a Merkle
// tree and the published Ed25519 key. `scripts/verify-proof.mjs` does exactly
// that without importing any CoreGuard code.

import { createHash, createPublicKey, verify } from 'node:crypto';

import { canonical } from './canonical.mjs';
import { buildTree, inclusionProof, verifyInclusion } from './merkle.mjs';

export const PROOF_VERSION = 'cg-proof/1';
export const PROOF_ALG = 'cg-merkle/1';
const HEX64 = /^[0-9a-f]{64}$/;

const sha256hex = (input) => createHash('sha256').update(String(input)).digest('hex');

function normalizeItems(items) {
  if (!Array.isArray(items) || !items.length) throw new TypeError('items must be a non-empty array');
  const seen = new Set();
  return items
    .map((item) => {
      if (!item || typeof item !== 'object') throw new TypeError('each item must be an object');
      const id = String(item.id || '');
      const type = String(item.type || '');
      const digest = String(item.digest || '');
      if (!id) throw new TypeError('each item needs an id');
      if (!type) throw new TypeError('each item needs a type');
      if (!HEX64.test(digest)) throw new TypeError('each item digest must be 64 lowercase hex');
      if (seen.has(id)) throw new TypeError(`duplicate item id ${id}`);
      seen.add(id);
      return { id, type, digest };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Build and sign a proof over evidence items.
 * @param {{items: Array<{id:string,type:string,digest:string}>, signer:{publicKey:string,sign:Function}, issuedAt?:string}} input
 */
export function buildEvidenceProof({ items, signer, issuedAt = new Date().toISOString() }) {
  if (!signer || typeof signer.sign !== 'function' || typeof signer.publicKey !== 'string') {
    throw new TypeError('a signer with { publicKey, sign } is required');
  }
  const sorted = normalizeItems(items);
  if (!Number.isFinite(Date.parse(issuedAt))) throw new TypeError('issuedAt must be an ISO timestamp');
  if (typeof signer.publicKey !== 'string' || !signer.publicKey) throw new TypeError('signer.publicKey is required');

  const tree = buildTree(sorted.map((item) => item.digest));
  const core = {
    v: PROOF_VERSION,
    alg: PROOF_ALG,
    items: sorted,
    count: sorted.length,
    merkleRoot: tree.root,
    root: tree.root,
    issuedAt,
    issuer: signer.publicKey,
  };
  const digest = sha256hex(canonical(core));
  const signature = signer.sign(Buffer.from(`${PROOF_VERSION}:${digest}`, 'utf8')).toString('base64');
  const proofs = sorted.map((item, index) => ({
    index,
    id: item.id,
    leaf: tree.levels[0][index],
    proof: inclusionProof(tree.levels, index),
  }));
  return {
    ...core,
    id: `proof_${digest.slice(0, 24)}`,
    digest,
    signature,
    merkle: { alg: PROOF_ALG, root: tree.root, leaves: sorted.length, proofs },
    proofVerdict: 'PROVEN',
  };
}

/**
 * Verify a proof. Returns { valid, verdict, failures }.
 * verdict is PROVEN only when every hash, leaf, root, item and signature agrees.
 */
export function verifyEvidenceProof(proof, { pinnedIssuers = [] } = {}) {
  const failures = [];
  const fail = (reason) => failures.push(reason);
  if (!proof || typeof proof !== 'object') return { valid: false, verdict: 'NOT_PROVEN', failures: ['proof is not an object'] };
  if (proof.v !== PROOF_VERSION) fail(`wrong version ${proof.v || 'missing'}`);
  if (proof.alg !== PROOF_ALG) fail(`wrong algorithm ${proof.alg || 'missing'}`);

  let items;
  try {
    items = normalizeItems(proof.items);
  } catch (err) {
    fail(`items are malformed: ${err.message}`);
  }
  if (items) {
    if (proof.count !== items.length) fail('count does not match items');
    const tree = buildTree(items.map((item) => item.digest));
    if (proof.merkleRoot !== tree.root || proof.root !== tree.root) fail('Merkle root does not match the item set');
    if (proof.merkle?.root !== tree.root) fail('merkle.root does not match the item set');
    if (!Array.isArray(proof.merkle?.proofs) || proof.merkle.proofs.length !== items.length) {
      fail('every item needs one inclusion proof');
    } else {
      for (const [index, entry] of proof.merkle.proofs.entries()) {
        if (entry.index !== index) fail(`proof ${index} has the wrong index`);
        if (entry.id !== items[index].id) fail(`proof ${index} names the wrong item`);
        if (entry.leaf !== tree.levels[0][index]) fail(`proof ${index} leaf does not match the item digest`);
        if (!verifyInclusion({ root: tree.root, leafHash: entry.leaf, proof: entry.proof })) {
          fail(`proof ${index} does not recompute the root`);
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
  let canonicalCore;
  try {
    canonicalCore = canonical(core);
  } catch (err) {
    fail(`core is not canonical: ${err.message}`);
  }
  if (canonicalCore && sha256hex(canonicalCore) !== proof.digest) fail('digest does not match the proof core');
  if (proof.id !== `proof_${String(proof.digest).slice(0, 24)}`) fail('proof id does not match its digest');

  const keys = pinnedIssuers.filter((key) => typeof key === 'string' && key);
  if (keys.length) {
    if (!keys.includes(proof.issuer)) fail('proof was not issued by a pinned key');
    else {
      let ok = false;
      try {
        const key = createPublicKey({ key: Buffer.from(proof.issuer, 'base64'), format: 'der', type: 'spki' });
        ok = verify(
          null,
          Buffer.from(`${PROOF_VERSION}:${proof.digest}`, 'utf8'),
          key,
          Buffer.from(String(proof.signature || ''), 'base64')
        );
      } catch {
        ok = false;
      }
      if (!ok) fail('signature does not verify');
    }
  }

  return {
    valid: failures.length === 0,
    verdict: failures.length ? 'NOT_PROVEN' : 'PROVEN',
    failures,
    root: proof.merkleRoot || null,
    count: items ? items.length : 0,
  };
}
