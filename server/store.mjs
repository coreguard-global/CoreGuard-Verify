// CoreGuard Pi Verify — persistence layer.
// Deliberately dependency-free: a single JSON document on disk is enough for a
// testnet prototype and keeps the audit surface small. Every write is atomic-ish
// (tmp file + rename) so a crash cannot leave a half-written ledger.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
// PI_DATA_DIR exists so a verification run can exercise a throwaway ledger (the
// operator-only ownership scenario) without touching the real store.
export const DATA_DIR = process.env.PI_DATA_DIR ? resolve(process.env.PI_DATA_DIR) : join(here, '..', '.data');
const DATA_FILE = join(DATA_DIR, 'store.json');

export const APP_WALLET =
  process.env.PI_APP_WALLET ||
  'GCGUARD7XQK4ZP2M3VJ5T2YHWPNU8LCRCOREGUARDPI2K9M4TA6QXWALLET';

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
    receipts: [],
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
 * The private key lives only in the server data file; production would keep it in
 * a KMS or an env secret instead.
 */
const keyCache = new Map();

export function keypair(name = 'issuer') {
  if (keyCache.has(name)) return keyCache.get(name);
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
  };
  keyCache.set(name, pair);
  return pair;
}

/** Stable, persisted signing secrets so receipts survive a restart. */
export function secret(name) {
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
