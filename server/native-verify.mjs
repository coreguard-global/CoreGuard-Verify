// Native Ed25519 verification for the server.
//
// The PIAR/1 core ships a vendored pure-JS verifier so it also runs in Pi
// Browser, where WebCrypto Ed25519 may be missing. On the server that costs
// ~15-35 ms per verification (see docs/BENCHMARKS.md). node:crypto verifies
// the same signatures natively, with identical decisions and identical signed
// bytes — only the speed changes.
//
// Enable with PI_NATIVE_VERIFY=1. The default stays the pure-JS verifier, so
// behavior is unchanged unless an operator opts in.

import { createPublicKey, verify as cryptoVerify } from 'node:crypto';

// Ed25519 SubjectPublicKeyInfo header: the raw 32-byte key follows it.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const HEX64_RE = /^[0-9a-fA-F]{64}$/;
const HEX128_RE = /^[0-9a-fA-F]{128}$/;

const keyCache = new Map();

function keyObjectFor(publicKeyHex) {
  const normalized = publicKeyHex.toLowerCase();
  let key = keyCache.get(normalized);
  if (!key) {
    key = createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(normalized, 'hex')]),
      format: 'der',
      type: 'spki',
    });
    if (keyCache.size > 64) keyCache.clear();
    keyCache.set(normalized, key);
  }
  return key;
}

/**
 * Same contract as piar1's verifySignatureHex(publicKeyHex, message, signatureHex).
 * Never throws: malformed input is false.
 */
export function nativeVerifySignatureHex(publicKeyHex, message, signatureHex) {
  try {
    if (typeof publicKeyHex !== 'string' || !HEX64_RE.test(publicKeyHex)) return false;
    if (typeof signatureHex !== 'string' || !HEX128_RE.test(signatureHex)) return false;
    const key = keyObjectFor(publicKeyHex);
    const bytes = message instanceof Uint8Array ? Buffer.from(message) : Buffer.from(String(message));
    return cryptoVerify(null, bytes, key, Buffer.from(signatureHex, 'hex'));
  } catch {
    return false;
  }
}

export const USE_NATIVE_VERIFY = String(process.env.PI_NATIVE_VERIFY || '').trim() === '1';

/** The verifier to inject, or undefined for the core's default pure-JS one. */
export function signatureVerifier() {
  return USE_NATIVE_VERIFY ? nativeVerifySignatureHex : undefined;
}
