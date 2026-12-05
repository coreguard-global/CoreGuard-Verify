// Evidence receipts: a tamper-evident record of everything that happened to one
// payment, sealed with Ed25519 (verifiable with the published public key) plus an
// internal HMAC-SHA256 as a second seal.
//
// Design rules that matter for the demo:
//  - The chain is computed from the steps themselves, so editing any step breaks
//    verification (this is what the attack lab proves).
//  - The verdict is sealed together with the chain, so you cannot flip a BLOCK
//    into an ALLOW and keep a valid stamp.
//  - Verification never needs CoreGuard internals: canonical JSON + sha256 +
//    an Ed25519 signature is reproducible by any third party holding nothing but
//    the published public key.

import { createHash, createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';

export const SCHEMA = 'cg-pi-receipt/1';

/** Deterministic JSON with sorted keys — the canonical form used for hashing. */
export function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

export function sha256hex(input) {
  return createHash('sha256').update(String(input)).digest('hex');
}

/**
 * head = H(prev | canonical(header)) then H(prev | canonical(step)) per step.
 * The header covers the identity fields AND the verdict, so a receipt cannot be
 * re-labelled (different amount, payee, invoice, network or verdict) while keeping
 * a valid chain.
 */
export function digestOf(input) {
  const steps = Array.isArray(input) ? input : input?.steps || [];
  const header = Array.isArray(input)
    ? {}
    : { subject: input.subject, network: input.network, mode: input.mode, verdict: input.verdict };
  let head = sha256hex(SCHEMA + '|' + canonical(header));
  for (const step of steps) head = sha256hex(head + '|' + canonical(step));
  return head;
}

export function seal(digest, verdict, key) {
  return createHmac('sha256', key).update(`${SCHEMA}|${digest}|${verdict}`).digest('hex');
}

/** The exact bytes both seal types sign. */
export const sealMessage = (digest, verdict) => `${SCHEMA}|${digest}|${verdict}`;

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
  const sealedSteps = steps.map((step, index) => ({ seq: index + 1, ...step }));
  const chainHead = digestOf({ subject, network, mode, verdict, steps: sealedSteps });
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
    issuedAt: new Date().toISOString(),
    network,
    mode,
    subject,
    verdict,
    reason,
    checks,
    steps: sealedSteps,
    chainHead,
    signature: seal(chainHead, verdict, key),
    seal: ed,
    issuer: 'CoreGuard Pi Verify',
    verifier: 'coreguard-pi-verify/0.1.0',
    notices: ['VERIFIED != SAFE', 'UNKNOWN != success', 'no mainnet claim'],
  };
}

/**
 * Independent verification. Returns VALID / TAMPERED / INCOMPLETE plus the
 * individual reasons, so a judge can see *why* a receipt failed.
 */
export function verifyReceipt(receipt, { hmacKey, issuerPublicKey, issuerPublicKeys } = {}) {
  const out = { status: 'INCOMPLETE', checks: [], receiptId: null, verdict: null };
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

  out.checks.push({
    id: 'shape',
    label: 'Receipt shape',
    pass: receipt.schemaVersion === SCHEMA,
    detail: receipt.schemaVersion || 'missing schemaVersion',
  });

  const recomputed = digestOf({
    subject: receipt.subject,
    network: receipt.network,
    mode: receipt.mode,
    verdict: receipt.verdict,
    steps: receipt.steps,
  });
  const chainOk = recomputed === receipt.chainHead;
  out.checks.push({
    id: 'chain',
    label: 'Hash chain intact',
    pass: chainOk,
    detail: chainOk ? `head ${String(receipt.chainHead).slice(0, 18)}…` : 'steps were modified after sealing',
  });

  const message = sealMessage(recomputed, receipt.verdict);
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
  } else if (hmacKey) {
    sealedOk = safeEqual(seal(recomputed, receipt.verdict, hmacKey), receipt.signature);
    sealDetail = sealedOk ? 'HMAC-SHA256 verified (legacy seal)' : 'signature does not match contents';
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
  const knownSchema = receipt.schemaVersion === SCHEMA;
  if (!sealed || !knownSchema) out.status = 'INCOMPLETE';
  else if (!chainOk || !sealedOk) out.status = 'TAMPERED';
  else out.status = out.checks.every((c) => c.pass) ? 'VALID' : 'TAMPERED';
  return out;
}
