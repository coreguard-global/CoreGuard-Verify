// Issuer signing key providers.
//
// The private key does not have to live in this process. The server only needs
// two things from a provider: the public key (to publish and to verify) and a
// function that returns a 64-byte Ed25519 signature for given bytes.
//
//   PI_KMS_PROVIDER=auto     env key, then key file, then an HSM/KMS command, then
//                            the sandbox key persisted under the data directory
//   PI_KMS_PROVIDER=env      PI_ISSUER_KEY or PI_ISSUER_KEY_FILE
//   PI_KMS_PROVIDER=command  PI_KMS_COMMAND (+ PI_KMS_ARGS JSON array) signs bytes
//                            from stdin and prints hex or base64 on stdout
//   PI_KMS_PROVIDER=store    only the sandbox key in the data directory
//
// A command provider keeps the private key entirely outside this process: it can
// wrap an HSM CLI, a cloud KMS CLI or a PKCS#11 helper. The command is executed
// without a shell, with a timeout and a bounded output. Its public key must be
// configured (PI_KMS_PUBLIC_KEY), and every provider is self-checked at boot: a
// signer that does not match its public key stops the process.
//
// Rotation: PI_ISSUER_PUBLIC_KEYS is a comma-separated list of previous public
// keys (raw 32-byte hex, SPKI base64 or PEM). Old receipts keep verifying while
// the current key signs new ones.

import { createHash, createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Ed25519 SubjectPublicKeyInfo header: the raw 32-byte key follows it.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

const PROVIDERS = new Set(['auto', 'env', 'command', 'store']);
const SELF_CHECK_MESSAGE = Buffer.from('coreguard-kms-self-check');

/**
 * Accept a raw 32-byte hex key, an SPKI base64 key or a PEM public key.
 * @returns {{spki: string, hex: string}} spki is base64 DER, hex is the raw 32 bytes
 */
export function normalizePublicKey(input, label = 'public key') {
  const value = String(input || '').trim();
  if (!value) throw new Error(`${label} is empty`);
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    const raw = Buffer.from(value, 'hex');
    return { spki: Buffer.concat([ED25519_SPKI_PREFIX, raw]).toString('base64'), hex: raw.toString('hex') };
  }
  let keyObject;
  try {
    keyObject = value.includes('BEGIN')
      ? createPublicKey({ key: value })
      : createPublicKey({ key: Buffer.from(value, 'base64'), format: 'der', type: 'spki' });
  } catch (err) {
    throw new Error(`${label} is not an Ed25519 public key: ${err.message}`);
  }
  if (keyObject.asymmetricKeyType !== 'ed25519') {
    throw new Error(`${label} must be Ed25519, got ${keyObject.asymmetricKeyType || 'unknown'}`);
  }
  const der = keyObject.export({ format: 'der', type: 'spki' });
  return { spki: der.toString('base64'), hex: der.subarray(der.length - 32).toString('hex') };
}

function configuredPublicKey() {
  const raw = String(process.env.PI_KMS_PUBLIC_KEY || '').trim();
  return raw ? normalizePublicKey(raw, 'PI_KMS_PUBLIC_KEY') : null;
}

/** Fail closed when the signer and the published key disagree. */
function selfCheck(signer) {
  const signature = signer.sign(SELF_CHECK_MESSAGE);
  if (!Buffer.isBuffer(signature) || signature.length !== 64) {
    throw new Error(`${signer.source} signer did not return a 64-byte Ed25519 signature`);
  }
  const publicKeyObject = createPublicKey({ key: Buffer.from(signer.publicKey, 'base64'), format: 'der', type: 'spki' });
  if (!cryptoVerify(null, SELF_CHECK_MESSAGE, publicKeyObject, signature)) {
    throw new Error(`${signer.source} signer does not match its public key`);
  }
  return signer;
}

function envSigner() {
  const inline = String(process.env.PI_ISSUER_KEY || '').trim();
  const file = String(process.env.PI_ISSUER_KEY_FILE || '').trim();
  let material = inline;
  let source = 'env';
  if (!material && file) {
    try {
      material = readFileSync(resolve(file), 'utf8').trim();
      source = 'key-file';
    } catch (err) {
      throw new Error(`PI_ISSUER_KEY_FILE could not be read (${file}): ${err.message}`);
    }
  }
  if (!material) return null;

  let privateKeyObject;
  try {
    privateKeyObject = material.includes('BEGIN')
      ? createPrivateKey({ key: material })
      : createPrivateKey({ key: Buffer.from(material, 'base64'), format: 'der', type: 'pkcs8' });
  } catch (err) {
    throw new Error(`PI_ISSUER_KEY is not a readable PKCS#8 Ed25519 private key: ${err.message}`);
  }
  if (privateKeyObject.asymmetricKeyType !== 'ed25519') {
    throw new Error(`PI_ISSUER_KEY must be Ed25519, got ${privateKeyObject.asymmetricKeyType || 'unknown'}`);
  }
  const publicKeyObject = createPublicKey(privateKeyObject);
  const der = publicKeyObject.export({ format: 'der', type: 'spki' });
  const publicKey = der.toString('base64');
  const configured = configuredPublicKey();
  if (configured && configured.spki !== publicKey) {
    throw new Error('PI_KMS_PUBLIC_KEY does not match the private key in PI_ISSUER_KEY');
  }
  return {
    publicKey,
    publicKeyHex: der.subarray(der.length - 32).toString('hex'),
    sign: (bytes) => cryptoSign(null, Buffer.from(bytes), privateKeyObject),
    source,
    provider: 'env',
  };
}

function commandSigner() {
  const command = String(process.env.PI_KMS_COMMAND || '').trim();
  if (!command) throw new Error('PI_KMS_PROVIDER=command requires PI_KMS_COMMAND');

  let args = [];
  const rawArgs = String(process.env.PI_KMS_ARGS || '').trim();
  if (rawArgs) {
    try {
      args = JSON.parse(rawArgs);
    } catch (err) {
      throw new Error(`PI_KMS_ARGS must be a JSON array of strings: ${err.message}`);
    }
    if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
      throw new Error('PI_KMS_ARGS must be a JSON array of strings');
    }
  }

  const configured = configuredPublicKey();
  if (!configured) throw new Error('PI_KMS_PROVIDER=command requires PI_KMS_PUBLIC_KEY');

  const timeout = Number(process.env.PI_KMS_TIMEOUT_MS || 5000);
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 60_000) {
    throw new Error('PI_KMS_TIMEOUT_MS must be between 1 and 60000');
  }

  const sign = (bytes) => {
    const result = spawnSync(command, args, {
      input: Buffer.from(bytes),
      timeout,
      maxBuffer: 64 * 1024,
      shell: false,
      env: process.env,
    });
    if (result.error) throw new Error(`KMS command failed: ${result.error.message}`);
    if (result.status !== 0) {
      const stderr = String(result.stderr || '').trim().slice(0, 300);
      throw new Error(`KMS command exited ${result.status}${stderr ? `: ${stderr}` : ''}`);
    }
    const output = String(result.stdout || '').trim();
    const signature = /^[0-9a-fA-F]{128}$/.test(output) ? Buffer.from(output, 'hex') : Buffer.from(output, 'base64');
    if (signature.length !== 64) {
      throw new Error('KMS command must print a 64-byte Ed25519 signature as hex or base64');
    }
    return signature;
  };

  return {
    publicKey: configured.spki,
    publicKeyHex: configured.hex,
    sign,
    source: 'kms-command',
    provider: 'command',
  };
}

function providerName() {
  const value = String(process.env.PI_KMS_PROVIDER || 'auto').trim().toLowerCase();
  if (!PROVIDERS.has(value)) {
    throw new Error(`PI_KMS_PROVIDER must be one of ${[...PROVIDERS].join(', ')} (got ${value})`);
  }
  return value;
}

/**
 * The external signer, or null when the sandbox key in the data directory should
 * be used. Always self-checked before it is returned.
 */
export function externalIssuerSigner() {
  const provider = providerName();
  if (provider === 'store') return null;

  if (provider === 'env') {
    const signer = envSigner();
    if (!signer) throw new Error('PI_KMS_PROVIDER=env requires PI_ISSUER_KEY or PI_ISSUER_KEY_FILE');
    return selfCheck(signer);
  }
  if (provider === 'command') return selfCheck(commandSigner());

  // auto: env/key file first, then a command, then the sandbox store.
  const env = envSigner();
  if (env) return selfCheck(env);
  if (String(process.env.PI_KMS_COMMAND || '').trim()) return selfCheck(commandSigner());
  return null;
}

/**
 * Stable, short id for an issuer key: first 16 hex of SHA-256 over the raw key.
 * `kid` is derived, never assigned, so the same key always gets the same id on
 * every deployment — a receipt can name the key that sealed it without a lookup.
 */
export function keyId(hex) {
  const raw = String(hex || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(raw)) return null;
  return createHash('sha256').update(Buffer.from(raw, 'hex')).digest('hex').slice(0, 16);
}

/**
 * Previous issuer public keys kept for verification during rotation.
 * @returns {Array<{spki: string, hex: string}>}
 */
export function issuerKeyHistory() {
  const raw = String(process.env.PI_ISSUER_PUBLIC_KEYS || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value, index) => normalizePublicKey(value, `PI_ISSUER_PUBLIC_KEYS[${index}]`));
}
