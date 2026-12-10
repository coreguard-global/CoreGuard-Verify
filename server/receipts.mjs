// Evidence receipts: a tamper-evident record of everything that happened to one
// payment, sealed with Ed25519 (verifiable with the published public key) plus an
// internal HMAC-SHA256 as a second seal.
//
// Design rules that matter for the demo:
//  - The chain is computed from the steps themselves, so editing any step breaks
//    verification (this is what the attack lab proves).
//  - Schema v2 also commits a Merkle root over the steps, so a single step can
//    be proven to belong to the sealed receipt in O(log n).
//  - The verdict, the checks, the reason, the issue time and the Merkle root are
//    all inside the sealed header: none of them can be re-labelled or edited
//    while keeping a valid stamp.
//  - Verification never needs CoreGuard internals: canonical JSON + sha256 +
//    an Ed25519 signature is reproducible by any third party holding nothing but
//    the published public key.
//
// Schema history:
//  - cg-pi-receipt/1: linear chain only, non-injective canonical encoding.
//    Still verified (read-only) so old receipts keep working.
//  - cg-pi-receipt/2: total/injective canonical encoding, Merkle root bound into
//    the header, checks/reason/issuedAt bound into the header, per-issuer HMAC.

import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';

import { canonical, canonicalV1 } from './canonical.mjs';
import { MERKLE_ALG, buildTree, inclusionProof, leafHash, rootFromProof } from './merkle.mjs';

export { canonical, canonicalV1 };
export const SCHEMA = 'cg-pi-receipt/2';
export const SCHEMA_V1 = 'cg-pi-receipt/1';
export const KNOWN_SCHEMAS = new Set([SCHEMA, SCHEMA_V1]);

export function sha256hex(input) {
  return createHash('sha256').update(String(input)).digest('hex');
}

function headerOf(input, schema) {
  if (Array.isArray(input)) return {};
  if (schema === SCHEMA_V1) {
    return { subject: input.subject, network: input.network, mode: input.mode, verdict: input.verdict };
  }
  // Recompute the checks digest when the checks themselves are supplied, so a
  // verifier cannot accept an edited `checks` array against a stale digest.
  const checksDigest = input.checks ? sha256hex(canonical(input.checks)) : input.checksDigest;
  return {
    subject: input.subject,
    network: input.network,
    mode: input.mode,
    verdict: input.verdict,
    issuedAt: input.issuedAt,
    reason: input.reason,
    checksDigest,
    merkleRoot: input.merkle?.root ?? input.merkleRoot,
  };
}

/**
 * head = H(schema | canonical(header)) then H(head | canonical(step)) per step.
 * The header covers the identity fields AND the verdict, so a receipt cannot be
 * re-labelled (different amount, payee, invoice, network or verdict) while keeping
 * a valid chain.
 */
export function digestOf(input, schema = SCHEMA) {
  const steps = Array.isArray(input) ? input : input?.steps || [];
  const enc = schema === SCHEMA_V1 ? canonicalV1 : canonical;
  let head = sha256hex(schema + '|' + enc(headerOf(input, schema)));
  for (const step of steps) head = sha256hex(head + '|' + enc(step));
  return head;
}

/** The exact bytes both seal types sign. */
export const sealMessage = (digest, verdict, schema = SCHEMA) => `${schema}|${digest}|${verdict}`;

export function seal(digest, verdict, key, schema = SCHEMA) {
  return createHmac('sha256', key).update(sealMessage(digest, verdict, schema)).digest('hex');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/**
 * @param {object} input
 * @param {object} input.subject   identity of the payment being receipted
 * @param {Array}  input.steps     ordered evidence steps
 * @param {Array}  input.checks    policy / execution checks with pass flags
 * @param {'ALLOW'|'BLOCK'|'UNKNOWN'} input.verdict
 * @param {string} input.reason    human readable verdict reason
 */
export function buildReceipt({ subject, steps, checks, verdict, reason, network, mode, key, signer }) {
  const issuedAt = new Date().toISOString();
  const sealedSteps = steps.map((step, index) => ({ seq: index + 1, ...step }));
  const tree = buildTree(sealedSteps.map((step) => canonical(step)));
  const proofs = sealedSteps.map((step, index) => ({
    seq: index + 1,
    leaf: leafHash(index, canonical(step)),
    proof: inclusionProof(tree.levels, index),
  }));
  const checksDigest = sha256hex(canonical(checks || []));
  const merkle = { alg: MERKLE_ALG, root: tree.root, leaves: tree.leaves, proofs };
  const chainHead = digestOf({ subject, network, mode, verdict, issuedAt, reason, checksDigest, merkle, steps: sealedSteps });
  // Ed25519: the receipt carries a signature anyone can check against the
  // published issuer key. The HMAC below stays as a second, internal seal.
  const ed = signer
    ? {
        alg: 'ed25519',
        publicKey: signer.publicKey,
        value: signer.sign(Buffer.from(sealMessage(chainHead, verdict))).toString('base64'),
      }
    : null;
  return {
    schemaVersion: SCHEMA,
    receiptId: subject.receiptId,
    issuedAt,
    network,
    mode,
    subject,
    verdict,
    reason,
    checks,
    checksDigest,
    steps: sealedSteps,
    merkle,
    chainHead,
    signature: seal(chainHead, verdict, key),
    seal: ed,
    issuer: 'CoreGuard Pi Verify',
    verifier: 'coreguard-pi-verify/0.1.0',
    notices: ['VERIFIED != SAFE', 'UNKNOWN != success', 'no mainnet claim'],
  };
}

/**
 * Verify one step's inclusion in the sealed Merkle root in O(log n) — no other
 * step has to be read. The caller supplies the step as it appears in the receipt.
 */
export function verifyStepInclusion(receipt, index) {
  if (!receipt || receipt.schemaVersion !== SCHEMA) return false;
  if (!receipt.merkle || receipt.merkle.alg !== MERKLE_ALG) return false;
  if (!Array.isArray(receipt.steps) || !Array.isArray(receipt.merkle.proofs)) return false;
  const entry = receipt.merkle.proofs[index];
  const step = receipt.steps[index];
  if (!entry || !step || entry.seq !== index + 1) return false;
  try {
    const leaf = leafHash(index, canonical(step));
    if (leaf !== entry.leaf) return false;
    return rootFromProof(leaf, entry.proof) === receipt.merkle.root;
  } catch {
    return false;
  }
}

/**
 * Independent verification. Returns VALID / TAMPERED / INCOMPLETE plus the
 * individual reasons, so a judge can see *why* a receipt failed.
 */
export function verifyReceipt(receipt, { hmacKey, hmacKeyLegacy, issuerPublicKey, issuerPublicKeys } = {}) {
  const out = { status: 'INCOMPLETE', checks: [], receiptId: null, verdict: null, schemaVersion: null };
  // The current key plus any rotated-out keys the issuer still publishes.
  const pinned = new Set(
    [...(Array.isArray(issuerPublicKeys) ? issuerPublicKeys : []), ...(issuerPublicKey ? [issuerPublicKey] : [])].filter(Boolean)
  );

  if (!receipt || typeof receipt !== 'object' || !Array.isArray(receipt.steps) || !receipt.subject) {
    out.checks.push({ id: 'shape', label: 'Receipt shape', pass: false, detail: 'missing subject or steps' });
    return out;
  }

  out.receiptId = receipt.receiptId || null;
  out.verdict = receipt.verdict || null;
  out.schemaVersion = receipt.schemaVersion || null;
  const schema = receipt.schemaVersion;
  const knownSchema = KNOWN_SCHEMAS.has(schema);
  const v1 = schema === SCHEMA_V1;

  out.checks.push({
    id: 'shape',
    label: 'Receipt shape',
    pass: knownSchema,
    detail: knownSchema ? schema : `${schema || 'missing schemaVersion'} (expected ${SCHEMA})`,
  });

  let recomputed = null;
  let chainOk = false;
  try {
    recomputed = digestOf(
      {
        subject: receipt.subject,
        network: receipt.network,
        mode: receipt.mode,
        verdict: receipt.verdict,
        issuedAt: receipt.issuedAt,
        reason: receipt.reason,
        checks: receipt.checks,
        checksDigest: receipt.checksDigest,
        merkle: receipt.merkle,
        steps: receipt.steps,
      },
      knownSchema ? schema : SCHEMA
    );
    chainOk = recomputed === receipt.chainHead;
  } catch (err) {
    out.checks.push({
      id: 'chain',
      label: 'Hash chain intact',
      pass: false,
      detail: `receipt contains a value the encoder refuses: ${String(err.message || err)}`,
    });
  }
  if (!out.checks.some((c) => c.id === 'chain')) {
    out.checks.push({
      id: 'chain',
      label: 'Hash chain intact',
      pass: chainOk,
      detail: chainOk ? `head ${String(receipt.chainHead).slice(0, 18)}…` : 'steps or sealed header were modified after sealing',
    });
  }

  // The stored checks digest is a readable convenience copy; verification
  // recomputes it from the checks themselves, and this check proves the copy
  // was not edited independently.
  let checksDigestOk = true;
  if (!v1 && knownSchema) {
    try {
      checksDigestOk = receipt.checksDigest === sha256hex(canonical(receipt.checks || []));
    } catch {
      checksDigestOk = false;
    }
    out.checks.push({
      id: 'checks',
      label: 'Checks digest matches the checks',
      pass: checksDigestOk,
      detail: checksDigestOk ? `${(receipt.checks || []).length} checks bound into the header` : 'checks were edited or the digest is stale',
    });
  }

  // Merkle root + per-step inclusion proofs. Schema v1 receipts have no tree.
  let merkleOk = v1;
  if (!v1 && knownSchema) {
    try {
      const tree = buildTree(receipt.steps.map((step) => canonical(step)));
      const leaves = tree.levels[0];
      const rootOk = tree.root === receipt.merkle?.root;
      const countOk = receipt.merkle?.leaves === receipt.steps.length;
      const algOk = receipt.merkle?.alg === MERKLE_ALG;
      const proofsOk =
        Array.isArray(receipt.merkle?.proofs) &&
        receipt.merkle.proofs.length === receipt.steps.length &&
        receipt.merkle.proofs.every((entry, index) => {
          if (!entry || entry.seq !== index + 1 || entry.leaf !== leaves[index]) return false;
          return rootFromProof(entry.leaf, entry.proof) === receipt.merkle.root;
        });
      merkleOk = algOk && countOk && rootOk && proofsOk;
      out.checks.push({
        id: 'merkle',
        label: 'Merkle root and inclusion proofs',
        pass: merkleOk,
        detail: merkleOk
          ? `${receipt.steps.length} leaves, root ${String(tree.root).slice(0, 18)}…, every proof shape-checked`
          : `alg=${receipt.merkle?.alg || 'missing'} leaves=${receipt.merkle?.leaves ?? 'missing'} rootMatches=${rootOk} proofs=${proofsOk}`,
      });
    } catch (err) {
      out.checks.push({
        id: 'merkle',
        label: 'Merkle root and inclusion proofs',
        pass: false,
        detail: `merkle structure is not verifiable: ${String(err.message || err)}`,
      });
    }
  }

  const message = sealMessage(recomputed ?? '', receipt.verdict, knownSchema ? schema : SCHEMA);
  let sealedOk = false;
  let sealDetail = 'signature does not match contents';

  if (receipt.seal && receipt.seal.alg === 'ed25519' && pinned.size) {
    const claimed = receipt.seal.publicKey;
    if (!claimed || !pinned.has(claimed)) {
      sealDetail = 'signed by a key the issuer does not publish';
    } else {
      try {
        sealedOk = verify(
          null,
          Buffer.from(message),
          createPublicKey({ key: Buffer.from(claimed, 'base64'), format: 'der', type: 'spki' }),
          Buffer.from(String(receipt.seal.value || ''), 'base64')
        );
      } catch {
        sealedOk = false;
      }
      sealDetail = sealedOk ? 'ed25519 verified against the published issuer key' : 'signature does not match contents';
    }
  } else if (hmacKey || hmacKeyLegacy) {
    // v1 receipts were sealed with the single legacy root key; v2 receipts use
    // the per-issuer key. Accept the matching historical key for v1 only, so a
    // schema change never turns a valid old receipt into a false tamper report.
    const keys = (v1 ? [hmacKeyLegacy, hmacKey] : [hmacKey]).filter(Boolean);
    sealedOk = keys.some((candidate) =>
      safeEqual(seal(recomputed ?? '', receipt.verdict, candidate, knownSchema ? schema : SCHEMA), receipt.signature)
    );
    sealDetail = sealedOk ? 'HMAC-SHA256 verified (internal seal)' : 'signature does not match contents';
  }

  out.checks.push({ id: 'seal', label: 'Issuer seal valid', pass: sealedOk, detail: sealDetail });

  // A verdict has to be earned by the checks it carries: ALLOW with a failing
  // check is a lie, and so is BLOCK or UNKNOWN with nothing failing.
  const failed = (receipt.checks || []).filter((c) => !c.pass);
  const coherent = receipt.verdict === 'ALLOW' ? failed.length === 0 : failed.length > 0;
  out.checks.push({
    id: 'coherence',
    label: 'Verdict matches evidence',
    pass: coherent,
    detail: coherent
      ? `${receipt.verdict} is consistent with ${(receipt.checks || []).length} checks`
      : receipt.verdict === 'ALLOW'
        ? 'ALLOW claimed while a check failed'
        : `${receipt.verdict} claimed while every check passed`,
  });

  const stepSeqOk = receipt.steps.length > 0 && receipt.steps.every((s, i) => s.seq === i + 1);
  out.checks.push({
    id: 'order',
    label: 'Evidence order',
    pass: stepSeqOk,
    detail: `${receipt.steps.length} steps`,
  });

  // Order matters: an unevaluable receipt is INCOMPLETE, a disagreeing one is
  // TAMPERED. "Missing signature" must never be reported as tampering, and a
  // failed check under a valid seal is a contradiction in the evidence itself.
  const sealed = !!((receipt.signature || receipt.seal) && receipt.chainHead);
  if (!sealed || !knownSchema) out.status = 'INCOMPLETE';
  else if (!chainOk || !merkleOk || !checksDigestOk || !sealedOk) out.status = 'TAMPERED';
  else out.status = out.checks.every((c) => c.pass) ? 'VALID' : 'TAMPERED';
  return out;
}
