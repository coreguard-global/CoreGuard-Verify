// Merchant attestation service (hosted half).
//
// Issues signed attestations over a tenant's verified receipts: the
// caller (route) has already run every receipt through verifySeal and
// kept only VALID + ALLOW ones; this module binds that set into one
// signed envelope a third party can check offline forever after.
// Mirrors anchor.mjs: canonical core, sha256 digest, Ed25519 signature
// with the published issuer key, verify against pinned keys.

import { createPublicKey, sign, verify } from 'node:crypto';

import { canonical, sha256hex } from './receipts.mjs';
import { keypair } from './store.mjs';
import { issuerKeyHistory } from './kms.mjs';

export const ATTESTATION_VERSION = 'cg-attest/1';
export const ATTESTATION_KIND = 'MERCHANT_ATTESTATION';

const HEX64 = /^[0-9a-f]{64}$/;

function attestationCore({ tenantId, tenantName, receiptRefs, receiptsDigest, anchorRoot, issuedAt, expiresAt, issuer }) {
  return {
    v: ATTESTATION_VERSION,
    kind: ATTESTATION_KIND,
    tenantId,
    tenantName: tenantName ?? null,
    receiptRefs,
    receiptCount: receiptRefs.length,
    receiptsDigest,
    anchorRoot: anchorRoot ?? null,
    issuedAt,
    expiresAt,
    issuer,
  };
}

/** Build (and sign) a merchant attestation over already-verified receipt refs. */
export function buildMerchantAttestation({
  tenantId,
  tenantName = null,
  receiptRefs,
  anchorRoot = null,
  issuedAt = new Date().toISOString(),
  ttlSeconds = 86400,
  issuer = keypair('issuer'),
} = {}) {
  if (typeof tenantId !== 'string' || !tenantId) throw new TypeError('tenantId is required');
  if (!Array.isArray(receiptRefs) || receiptRefs.length === 0) {
    throw new TypeError('receiptRefs must be a non-empty array');
  }
  const seen = new Set();
  for (const ref of receiptRefs) {
    if (!ref || typeof ref.receiptId !== 'string' || !ref.receiptId || typeof ref.chainHead !== 'string' || !HEX64.test(ref.chainHead)) {
      throw new TypeError('each receiptRef must be { receiptId, chainHead (64 hex) }');
    }
    if (seen.has(ref.receiptId)) throw new TypeError(`duplicate receiptRef ${ref.receiptId}`);
    seen.add(ref.receiptId);
  }
  if (anchorRoot !== null && (typeof anchorRoot !== 'string' || !HEX64.test(anchorRoot))) {
    throw new TypeError('anchorRoot must be 64 hex chars when supplied');
  }
  const issuedMs = Date.parse(issuedAt);
  if (!Number.isFinite(issuedMs)) throw new TypeError('issuedAt must be an ISO timestamp');
  if (!issuer || typeof issuer.publicKey !== 'string' || !issuer.privateKeyObject) {
    throw new TypeError('issuer must be { publicKey (base64 SPKI), privateKeyObject }');
  }
  const sortedRefs = [...receiptRefs]
    .map((r) => ({ receiptId: r.receiptId, chainHead: r.chainHead }))
    .sort((a, b) => (a.receiptId < b.receiptId ? -1 : a.receiptId > b.receiptId ? 1 : 0));
  const core = attestationCore({
    tenantId,
    tenantName,
    receiptRefs: sortedRefs,
    receiptsDigest: sha256hex(canonical(sortedRefs)),
    anchorRoot,
    issuedAt,
    expiresAt: new Date(issuedMs + ttlSeconds * 1000).toISOString(),
    issuer: issuer.publicKey,
  });
  const bytes = Buffer.from(canonical(core), 'utf8');
  const digest = sha256hex(canonical(core));
  return {
    ...core,
    id: `att_${digest.slice(0, 24)}`,
    digest,
    signature: sign(null, bytes, issuer.privateKeyObject).toString('base64'),
  };
}

/**
 * Verify a merchant attestation. Pure check: digest, receipt-set binding,
 * validity window, pinned issuer signature. { valid, reason } like anchor.
 */
export function verifyMerchantAttestation(attestation, { pinnedIssuers, now = new Date() } = {}) {
  const fail = (reason) => ({ valid: false, reason });
  if (!attestation || typeof attestation !== 'object') return fail('attestation must be an object');
  const { v, kind, tenantId, tenantName, receiptRefs, receiptCount, receiptsDigest, anchorRoot, issuedAt, expiresAt, issuer, id, digest, signature } = attestation;
  if (v !== ATTESTATION_VERSION) return fail('wrong attestation version');
  if (kind !== ATTESTATION_KIND) return fail('wrong attestation kind');
  if (typeof tenantId !== 'string' || !tenantId) return fail('tenantId is required');
  if (!Array.isArray(receiptRefs) || receiptRefs.length === 0) return fail('receiptRefs must be a non-empty array');
  if (receiptCount !== receiptRefs.length) return fail('receiptCount does not match receiptRefs');
  for (const ref of receiptRefs) {
    if (!ref || typeof ref.receiptId !== 'string' || !ref.receiptId || typeof ref.chainHead !== 'string' || !HEX64.test(ref.chainHead)) {
      return fail('receiptRefs are malformed');
    }
  }
  if (sha256hex(canonical(receiptRefs)) !== receiptsDigest) return fail('receiptsDigest does not match receiptRefs');
  if (anchorRoot !== null && (typeof anchorRoot !== 'string' || !HEX64.test(anchorRoot))) return fail('anchorRoot malformed');
  const issuedMs = Date.parse(issuedAt);
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(issuedMs) || !Number.isFinite(expiresMs) || expiresMs <= issuedMs) return fail('validity window malformed');
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  if (nowMs < issuedMs) return fail('attestation not yet valid');
  if (nowMs > expiresMs) return fail('attestation expired');
  if (typeof digest !== 'string' || !HEX64.test(digest)) return fail('digest malformed');
  if (id !== `att_${digest.slice(0, 24)}`) return fail('attestation id does not match digest');

  const core = attestationCore({ tenantId, tenantName, receiptRefs, receiptsDigest, anchorRoot, issuedAt, expiresAt, issuer });
  let canonicalCore;
  try {
    canonicalCore = canonical(core);
  } catch {
    return fail('attestation core is not canonical');
  }
  if (sha256hex(canonicalCore) !== digest) return fail('digest does not match attestation core');

  const pair = keypair('issuer');
  const pinned = pinnedIssuers?.length
    ? new Set(pinnedIssuers)
    : new Set([pair.publicKey, ...issuerKeyHistory().map((key) => key.spki)]);
  if (!pinned.has(issuer)) return fail('attestation was not signed by a published issuer key');
  let issuerKey;
  try {
    issuerKey = createPublicKey({ key: Buffer.from(issuer, 'base64'), format: 'der', type: 'spki' });
  } catch {
    return fail('issuer is not a readable Ed25519 public key');
  }
  let ok = false;
  try {
    ok = verify(null, Buffer.from(canonicalCore, 'utf8'), issuerKey, Buffer.from(String(signature || ''), 'base64'));
  } catch {
    ok = false;
  }
  if (!ok) return fail('signature does not verify');
  return { valid: true, reason: 'ok' };
}
