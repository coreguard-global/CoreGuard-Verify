// CoreGuard Pi Verify — persistence layer.
// Deliberately dependency-free: a single JSON document on disk is enough for a
// testnet prototype and keeps the audit surface small. Every write is atomic-ish
// (tmp file + rename) so a crash cannot leave a half-written ledger.
//
// Receipts do NOT live here: they are immutable evidence and are appended to
// receipts.ndjson by server/evidence.mjs. Only mutable bookkeeping stays in this
// document.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
// PI_DATA_DIR exists so a verification run can exercise a throwaway ledger (the
// operator-only ownership scenario) without touching the real store.
export const DATA_DIR = process.env.PI_DATA_DIR ? resolve(process.env.PI_DATA_DIR) : join(here, '..', '.data');
const DATA_FILE = join(DATA_DIR, 'store.json');

// A valid Pi/Stellar StrKey (G + 55 base32 chars) generated once from the label
// "coreguard-pi-verify:demo-wallet". It is a *demo* receive-only address: the repo
// holds no secret for it and it must never be used to receive real funds. A real
// deployment always sets PI_APP_WALLET to its own wallet.
//
// Using a structurally valid address matters: PIAR/1 binds the exact destination and
// rejects anything that is not a Pi address, so an invalid placeholder would make the
// pre-payment receipt impossible to issue.
export const APP_WALLET =
  process.env.PI_APP_WALLET ||
  'GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD';

let state = null;

function seed() {
  return {
    createdAt: new Date().toISOString(),
    wallet: APP_WALLET,
    // The price book is the authoritative source of truth for amounts.
    // Clients never send an amount; they reference an invoice id.
    invoices: [
      {
        id: 'inv_badge_30d',
        label: 'Verified merchant badge — 30 days',
        memo: 'CoreGuard Badge Shield · 30d',
        amountPi: 1,
        kind: 'badge',
        active: true,
        createdBy: 'coreguard',
      },
      {
        id: 'inv_checkout_50',
        label: 'Verified checkout — Badge Shield',
        memo: 'CoreGuard verified checkout',
        amountPi: 50,
        kind: 'checkout',
        active: true,
        createdBy: 'coreguard',
      },
      {
        id: 'inv_escrow_12',
        label: 'Reserve-before-sign escrow (prototype)',
        memo: 'CoreGuard escrow reservation',
        amountPi: 12,
        kind: 'escrow',
        active: true,
        createdBy: 'coreguard',
      },
      {
        id: 'inv_attest_25',
        label: 'Execution attestation report',
        memo: 'CoreGuard execution attestation',
        amountPi: 25,
        kind: 'attestation',
        active: true,
        createdBy: 'coreguard',
      },
    ],
    intents: [],
    payments: [],
    nonces: {},
    events: [],
  };
}

export function db() {
  if (state) return state;
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  if (existsSync(DATA_FILE)) {
    try {
      state = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
    } catch {
      state = seed();
    }
  } else {
    state = seed();
    save();
  }
  return state;
}

export function save() {
  if (!state) return;
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, DATA_FILE);
}

/**
 * The issuer signing key. Receipts are sealed with Ed25519 so a verifier can check
 * them with the published public key alone — no shared secret, no call back to us.
 *
 * Key location, in order of preference:
 *   1. PI_ISSUER_KEY        — base64 PKCS#8 DER or a PEM document, in the environment
 *   2. PI_ISSUER_KEY_FILE   — path to a PEM or base64 DER file (a mounted secret)
 *   3. store.json           — generated on first boot, fine for a sandbox demo only
 *
 * The source is reported on the returned object so startup can warn when a live
 * deployment is still using the persisted key.
 */
const keyCache = new Map();

function externalIssuerKey() {
  const inline = String(process.env.PI_ISSUER_KEY || '').trim();
  const file = String(process.env.PI_ISSUER_KEY_FILE || '').trim();
  let material = inline;
  if (!material && file) {
    try {
      material = readFileSync(resolve(file), 'utf8').trim();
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
  return {
    publicKey: publicKeyObject.export({ format: 'der', type: 'spki' }).toString('base64'),
    privateKeyObject,
    publicKeyObject,
    source: 'env',
  };
}

export function keypair(name = 'issuer') {
  if (keyCache.has(name)) return keyCache.get(name);

  if (name === 'issuer') {
    const external = externalIssuerKey();
    if (external) {
      keyCache.set(name, external);
      return external;
    }
  }

  const s = db();
  s.keys = s.keys || {};
  if (!s.keys[name]) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    s.keys[name] = {
      private: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      public: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    };
    save();
  }
  const stored = s.keys[name];
  const pair = {
    publicKey: stored.public,
    privateKeyObject: createPrivateKey({ key: Buffer.from(stored.private, 'base64'), format: 'der', type: 'pkcs8' }),
    publicKeyObject: createPublicKey({ key: Buffer.from(stored.public, 'base64'), format: 'der', type: 'spki' }),
    source: 'store',
  };
  keyCache.set(name, pair);
  return pair;
}

/**
 * Stable, persisted signing secrets so receipts survive a restart.
 *
 * A real deployment supplies them from the environment instead:
 *   PI_SESSION_SECRET  — HMAC key for the session cookie
 *   PI_RECEIPT_SECRET  — HMAC key for the internal receipt seal
 * Both must be at least 32 characters; a short key is refused rather than weakened.
 */
const ENV_SECRETS = Object.freeze({
  session: 'PI_SESSION_SECRET',
  receipt: 'PI_RECEIPT_SECRET',
});

const MIN_SECRET_LENGTH = 32;

export function secret(name) {
  const envName = ENV_SECRETS[name];
  const fromEnv = envName ? String(process.env[envName] || '') : '';
  if (fromEnv) {
    if (fromEnv.length < MIN_SECRET_LENGTH) {
      throw new Error(`${envName} must be at least ${MIN_SECRET_LENGTH} characters (got ${fromEnv.length})`);
    }
    return fromEnv;
  }

  const s = db();
  s.secrets = s.secrets || {};
  if (!s.secrets[name]) {
    s.secrets[name] = randomBytes(32).toString('hex');
    save();
  }
  return s.secrets[name];
}

/** Append-only-ish audit trail (bounded). Never contains secrets. */
export function event(type, payload = {}) {
  const s = db();
  s.events.unshift({ at: new Date().toISOString(), type, ...payload });
  if (s.events.length > 400) s.events.length = 400;
}

export function newId(prefix) {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}
