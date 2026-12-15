/**
 * Post-quantum attestation for evidence receipts.
 *
 * Every receipt the server seals can additionally carry a hybrid
 * Ed25519 + ML-DSA-65 signature (AND combiner, see pq/src/hybrid.js) over a
 * canonical core that binds the receipt id, verdict, chain head, checks
 * digest, Merkle root and subject. The classical half is the server's main
 * issuer signer (whatever PI_KMS_PROVIDER resolved — env, command or
 * Vault), so one key story covers both seals; the ML-DSA half lives in its
 * own key file (`pq-receipt-keys.json` in the data dir, mode 0600, generated
 * lazily exactly like the BNPL plan keys in pq-plan.mjs).
 *
 * Honest bounds, inherited from pq-plan: pure-JS ML-DSA-65 (FIPS 204,
 * ACVP-validated), not a FIPS-validated module, not side-channel hardened,
 * not audited. A present-but-invalid attestation is tampering (fail
 * closed); an absent one keeps historical receipts verifying exactly as
 * before. Assurance against a future quantum adversary requires the
 * verifier to pin the ML-DSA public key out of band — the server-side
 * verification path always does; standalone verifiers should pass
 * `--pq-key` (scripts/verify-receipt.mjs) for the same guarantee.
 *
 * Control: PI_PQ_RECEIPTS=0 disables, =required makes a signing failure
 * fail the issuance instead of shipping an unattested receipt, anything
 * else (default) attaches best-effort and logs failures.
 */

import { createHash, randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DATA_DIR } from './paths.mjs';
import { canonicalJson } from './pq-plan.mjs';
import { signHybridMlDsa, verifyHybridMlDsa } from '../pq/src/hybrid.js';
import { mldsaKeyGen } from '../pq/src/mldsa.js';

const KEYS_FILE = join(DATA_DIR, 'pq-receipt-keys.json');
export const PQ_RECEIPT_KIND = 'CG_RECEIPT_PQ';
export const PQ_RECEIPT_ALGORITHM = 'Ed25519+ML-DSA-65';
const NOTE =
  'Pure-JS ML-DSA-65 (FIPS 204, ACVP-validated) AND Ed25519 over the canonical receipt core. Not a FIPS-validated module, not side-channel hardened, not audited. Pin mldsaPublicKeyHex out of band for full quantum assurance.';

let cachedKeys = null;

export function pqReceiptMode(env = process.env) {
  const raw = String(env.PI_PQ_RECEIPTS ?? '').trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'off') return 'off';
  if (raw === 'required') return 'required';
  return 'on';
}

function readKeys() {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(KEYS_FILE, 'utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const { mldsaSeedHex } = parsed;
  if (typeof mldsaSeedHex !== 'string' || !/^[0-9a-f]{64}$/.test(mldsaSeedHex)) return null;
  return parsed;
}

function writeKeysAtomically(keys) {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmpPath = `${KEYS_FILE}.tmp-${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(keys)}\n`, { flag: 'w', mode: 0o600 });
  const fd = openSync(tmpPath, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmpPath, KEYS_FILE);
}

function keys() {
  if (cachedKeys) return cachedKeys;
  // Stable multi-instance option: PI_PQ_RECEIPT_SEED_HEX (64 hex, server-only
  // secret) derives the same ML-DSA key on every instance, so attestations
  // verify pinned everywhere. Without it the key file in DATA_DIR is used
  // (single-instance deployments; serverless instances each mint their own,
  // and verification then falls back to the attested key bound by the
  // classical issuer signature — see verifySeal in index.mjs).
  const envSeed = String(process.env.PI_PQ_RECEIPT_SEED_HEX || '').trim().toLowerCase();
  const stored = /^[0-9a-f]{64}$/.test(envSeed)
    ? { v: 1, mldsaSeedHex: envSeed }
    : readKeys() || (() => {
        const created = { v: 1, mldsaSeedHex: randomBytes(32).toString('hex') };
        writeKeysAtomically(created);
        return created;
      })();
  const mldsa = mldsaKeyGen({ parameterSet: 'ML-DSA-65', seedHex: stored.mldsaSeedHex });
  cachedKeys = {
    mldsaSecretKey: mldsa.secretKey,
    publicKeys: {
      algorithm: PQ_RECEIPT_ALGORITHM,
      mldsaPublicKeyHex: mldsa.publicKey.toString('hex'),
      mldsaParameterSet: mldsa.parameterSet,
    },
  };
  return cachedKeys;
}

/** ML-DSA public keys for this deployment (publish/pin out of band). */
export function pqReceiptPublicKeys() {
  return { ...keys().publicKeys, note: NOTE };
}

/** The canonical core an attestation commits to (signature fields excluded). */
export function receiptPqCore(receipt) {
  return {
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
}

function pqMessage(core) {
  return Buffer.from(canonicalJson({ v: 1, kind: PQ_RECEIPT_KIND, core }), 'utf8');
}

/**
 * Attach-ready attestation for a built receipt. `classicalSigner` is the
 * main issuer signer ({ publicKeyHex, sign(bytes) -> Buffer | hex }).
 */
export function attestReceiptPq({ receipt, classicalSigner } = {}) {
  if (!receipt || typeof receipt !== 'object') throw new TypeError('receipt is required');
  if (!classicalSigner || typeof classicalSigner.sign !== 'function' || !classicalSigner.publicKeyHex) {
    throw new TypeError('classicalSigner { publicKeyHex, sign } is required');
  }
  const state = keys();
  const message = pqMessage(receiptPqCore(receipt));
  const envelope = signHybridMlDsa({
    classicalIssuer: classicalSigner,
    mldsaSecretKey: state.mldsaSecretKey,
    message,
  });
  return {
    v: 1,
    kind: PQ_RECEIPT_KIND,
    algorithm: PQ_RECEIPT_ALGORITHM,
    receiptDigestSha256: createHash('sha256').update(message).digest('hex'),
    signer: {
      ed25519PublicKeyHex: classicalSigner.publicKeyHex,
      mldsaPublicKeyHex: state.publicKeys.mldsaPublicKeyHex,
      mldsaParameterSet: state.publicKeys.mldsaParameterSet,
    },
    envelope,
    note: NOTE,
  };
}

/**
 * Verify an attestation against a receipt core. Fail-closed, never throws.
 * `mldsaPublicKeyHex` is the pinned key; when omitted the attested key is
 * used and `pinned:false` records that weaker assurance honestly.
 */
export function verifyReceiptPq({ attestation, receipt, classicalPublicKeysHex, mldsaPublicKeyHex } = {}) {
  try {
    if (!attestation || typeof attestation !== 'object' || attestation.kind !== PQ_RECEIPT_KIND) {
      return { ok: false, pinned: Boolean(mldsaPublicKeyHex), detail: 'missing or malformed PQ attestation' };
    }
    if (!receipt || typeof receipt !== 'object') {
      return { ok: false, pinned: Boolean(mldsaPublicKeyHex), detail: 'missing receipt' };
    }
    const message = pqMessage(receiptPqCore(receipt));
    const digest = createHash('sha256').update(message).digest('hex');
    if (attestation.receiptDigestSha256 !== digest) {
      return { ok: false, pinned: Boolean(mldsaPublicKeyHex), detail: 'receipt core digest mismatch' };
    }
    const pinned = Boolean(mldsaPublicKeyHex);
    const result = verifyHybridMlDsa({
      envelope: attestation.envelope,
      message,
      classicalPublicKeys: classicalPublicKeysHex,
      mldsaPublicKey: mldsaPublicKeyHex || attestation.signer?.mldsaPublicKeyHex,
    });
    const ok = result.decision === 'PASS';
    return {
      ok,
      pinned,
      detail: ok
        ? pinned
          ? 'hybrid Ed25519+ML-DSA-65 verified against pinned keys'
          : 'hybrid signature valid under attested keys (ML-DSA key not pinned by this verifier)'
        : `hybrid verification failed: ${result.code || 'BLOCK'}`,
      checks: result.checks || [],
    };
  } catch (err) {
    return { ok: false, pinned: Boolean(mldsaPublicKeyHex), detail: `PQ verification errored: ${String(err?.message || err)}` };
  }
}
