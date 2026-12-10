// merkle.mjs — Merkle tree with domain-separated leaves/nodes and inclusion
// proofs. Used by schema-v2 evidence receipts so a single step can be proven
// to belong to a sealed root in O(log n) without re-reading the whole chain.
//
// Rules (matching server/anchor.mjs, so both trees agree):
//   leaf  = H("cg-merkle/1:LEAF:"   + index + ":" + commitment)
//   node  = H("cg-merkle/1:NODE:"   + left  + ":" + right)
//   odd node at any level is paired with itself
//
// The index is part of the leaf preimage on purpose: without it, two identical
// steps at different positions would produce the same leaf and a proof could
// be replayed at another position.

import { createHash } from 'node:crypto';

const LEAF_DOMAIN = 'cg-merkle/1:LEAF:';
const NODE_DOMAIN = 'cg-merkle/1:NODE:';
export const MERKLE_ALG = 'cg-merkle/1';

const sha256hex = (input) => createHash('sha256').update(String(input)).digest('hex');

export function leafHash(index, commitment) {
  return sha256hex(`${LEAF_DOMAIN}${index}:${commitment}`);
}

export function nodeHash(left, right) {
  return sha256hex(`${NODE_DOMAIN}${left}:${right}`);
}

/**
 * Build the tree for already-computed leaf commitments.
 * @param {string[]} commitments one commitment (hex or text) per item
 * @returns {{root: string, levels: string[][], leaves: number}}
 */
export function buildTree(commitments) {
  if (!Array.isArray(commitments) || commitments.length === 0) {
    throw new TypeError('buildTree: at least one commitment is required');
  }
  const leaves = commitments.map((c, i) => leafHash(i, c));
  const levels = [leaves];
  while (levels[levels.length - 1].length > 1) {
    const level = levels[levels.length - 1];
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = i + 1 < level.length ? level[i + 1] : left;
      next.push(nodeHash(left, right));
    }
    levels.push(next);
  }
  return { root: levels[levels.length - 1][0], levels, leaves: leaves.length };
}

/**
 * Inclusion proof for leaf `index`: the sibling at each level with its side.
 * @returns {Array<{hash: string, side: 'left'|'right'}>}
 */
export function inclusionProof(levels, index) {
  if (!Array.isArray(levels) || !levels.length) throw new TypeError('inclusionProof: levels required');
  if (!Number.isInteger(index) || index < 0 || index >= levels[0].length) {
    throw new RangeError(`inclusionProof: index ${index} outside 0..${levels[0].length - 1}`);
  }
  const proof = [];
  let cursor = index;
  for (let level = 0; level < levels.length - 1; level += 1) {
    const row = levels[level];
    const sibling = cursor ^ 1;
    if (sibling < row.length) {
      proof.push({ hash: row[sibling], side: cursor % 2 === 0 ? 'right' : 'left' });
    } else {
      // Odd node paired with itself: the sibling is the same hash on the left.
      proof.push({ hash: row[cursor], side: 'left' });
    }
    cursor = Math.floor(cursor / 2);
  }
  return proof;
}

/**
 * Recompute a root from one leaf hash and its proof, in O(log n).
 * @param {string} leafHashHex
 * @param {Array<{hash: string, side: 'left'|'right'}>} proof
 */
export function rootFromProof(leafHashHex, proof) {
  if (typeof leafHashHex !== 'string' || !/^[0-9a-f]{64}$/.test(leafHashHex)) {
    throw new TypeError('rootFromProof: leaf hash must be 64 lowercase hex characters');
  }
  if (!Array.isArray(proof)) throw new TypeError('rootFromProof: proof must be an array');
  let acc = leafHashHex;
  for (const step of proof) {
    if (!step || typeof step.hash !== 'string' || !/^[0-9a-f]{64}$/.test(step.hash)) {
      throw new TypeError('rootFromProof: every proof step needs a 64-hex hash');
    }
    if (step.side === 'left') acc = nodeHash(step.hash, acc);
    else if (step.side === 'right') acc = nodeHash(acc, step.hash);
    else throw new TypeError('rootFromProof: side must be "left" or "right"');
  }
  return acc;
}

/** Verify one inclusion proof against a root. */
export function verifyInclusion({ root, leafHash: leaf, proof }) {
  if (typeof root !== 'string' || !/^[0-9a-f]{64}$/.test(root)) return false;
  try {
    return rootFromProof(leaf, proof) === root;
  } catch {
    return false;
  }
}
