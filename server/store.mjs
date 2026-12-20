// CoreGuard Pi Verify — mutable bookkeeping.
//
// The state document lives either in a single JSON file (PI_STORE=json, the
// default) or in SQLite (PI_STORE=sqlite) through server/storage.mjs. Receipts
// never live here: they are immutable evidence handled by server/evidence.mjs.
// The issuer key is provided by server/kms.mjs and falls back to a sandbox key
// in this document only when no external provider is configured.

import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

import { DATA_DIR } from './paths.mjs';
import { loadState, onStateReload, saveState } from './storage.mjs';
import { externalIssuerSigner } from './kms.mjs';
import { audit } from './audit.mjs';

export { DATA_DIR };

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

// Active-active Postgres: a refresh or a conflict folds the freshest document
// into the live state (storage.mjs merges in place and reports it here).
onStateReload((fresh) => {
  // Same normalization as a boot load: the merged document must carry the
  // deployment's configured wallet and tenant defaults too.
  state = normalizeState(fresh);
});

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
    attestations: [],
    nonces: {},
    events: [],
  };
}

export function db() {
  if (state) return state;
  const loaded = loadState();
  if (loaded) {
    state = normalizeState(loaded);
  } else {
    state = normalizeState(seed());
    save();
  }
  return state;
}

/* --------------------------------------------------------------- tenants */

/** Every store has at least one merchant tenant; older ledgers are migrated into it. */
export const DEFAULT_TENANT_ID = 'tnt_default';

export function normalizeState(input) {
  if (!input || typeof input !== 'object') return input;
  if (!Array.isArray(input.tenants) || !input.tenants.length) {
    input.tenants = [
      {
        id: DEFAULT_TENANT_ID,
        slug: 'default',
        name: 'CoreGuard demo store',
        wallet: input.wallet || APP_WALLET,
        ownerUid: null,
        status: 'active',
        createdAt: input.createdAt || new Date().toISOString(),
        migratedFrom: 'single-tenant',
      },
    ];
  }
  // The deployment-configured app wallet is authoritative for the default
  // tenant only. A Postgres state seeded before PI_APP_WALLET was set must
  // not keep receiving into the demo wallet forever; other tenants keep
  // their own wallets untouched.
  const configuredWallet = String(process.env.PI_APP_WALLET || '').trim();
  if (configuredWallet && input.wallet !== configuredWallet) {
    input.wallet = configuredWallet;
    const configuredTenant = input.tenants.find((t) => t.id === DEFAULT_TENANT_ID) || input.tenants[0];
    if (configuredTenant) configuredTenant.wallet = configuredWallet;
  }
  const fallback = input.tenants.find((t) => t.id === DEFAULT_TENANT_ID) || input.tenants[0];
  const tenantOfInvoice = new Map((input.invoices || []).map((i) => [i.id, i.tenantId]));
  for (const invoice of input.invoices || []) if (!invoice.tenantId) invoice.tenantId = fallback.id;
  // Intents and payments point at an invoice, so the tenant is inferred once and
  // stored: a later price-book change must not move an old payment to a new tenant.
  for (const intent of input.intents || []) {
    if (!intent.tenantId) intent.tenantId = tenantOfInvoice.get(intent.invoiceId) || fallback.id;
  }
  if (!Array.isArray(input.attestations)) input.attestations = [];
  // Consumer storefront: pioneers sell unlockable digital content. Items are
  // ordinary invoices plus a secret that only a settled receipt can release.
  if (!Array.isArray(input.storeItems)) input.storeItems = [];
  if (!input.storeUnlocks || typeof input.storeUnlocks !== 'object') input.storeUnlocks = {};
  // Sanad promises + charity campaigns (consumer products built on invoices).
  if (!Array.isArray(input.sanads)) input.sanads = [];
  if (!Array.isArray(input.charities)) input.charities = [];
  if (!Array.isArray(input.plans)) input.plans = [];
  if (!Array.isArray(input.partnerApplications)) input.partnerApplications = [];
  if (!Array.isArray(input.circles)) input.circles = [];
  if (!Array.isArray(input.platformFees)) input.platformFees = [];
  if (!Array.isArray(input.partnerWidgets)) input.partnerWidgets = [];
  if (!Array.isArray(input.settlementProfiles)) input.settlementProfiles = [];
  if (!Array.isArray(input.facilities)) input.facilities = [];
  if (!Array.isArray(input.rebateCredits)) input.rebateCredits = [];
  for (const payment of input.payments || []) {
    if (!payment.tenantId) payment.tenantId = tenantOfInvoice.get(payment.invoiceId) || fallback.id;
  }
  return input;
}

export const tenants = () => db().tenants;
export const tenantById = (id) => db().tenants.find((t) => t.id === id) || null;
export function tenantByAny(value) {
  const key = String(value || '').trim().toLowerCase();
  if (!key) return null;
  return db().tenants.find((t) => t.id.toLowerCase() === key || t.slug.toLowerCase() === key) || null;
}
export const defaultTenant = () => db().tenants.find((t) => t.id === DEFAULT_TENANT_ID) || db().tenants[0];
export const tenantOfInvoice = (invoiceId) => {
  const invoice = db().invoices.find((i) => i.id === invoiceId);
  return invoice ? tenantById(invoice.tenantId) : null;
};
/** The tenant a receipt belongs to: sealed into new subjects, inferred for old ones. */
export function tenantOfReceipt(receipt) {
  const explicit = receipt?.subject?.tenantId;
  if (explicit) return tenantById(explicit);
  return tenantOfInvoice(receipt?.subject?.invoiceId) || defaultTenant();
}

export function save() {
  if (!state) return;
  saveState(state);
}

/**
 * The issuer signing key. Receipts are sealed with Ed25519 so a verifier can check
 * them with the published public key alone — no shared secret, no call back to us.
 *
 * Providers live in server/kms.mjs: an environment key, a mounted key file, or an
 * external HSM/KMS command that never exposes the private key to this process.
 * Only when none is configured does a sandbox deployment keep a generated key in
 * the data directory.
 *
 * Every signer exposes the same shape: { publicKey (SPKI base64), publicKeyHex
 * (raw 32 bytes), sign(bytes) -> 64-byte Buffer, source, provider }.
 */
const keyCache = new Map();

export function keypair(name = 'issuer') {
  if (keyCache.has(name)) return keyCache.get(name);

  if (name === 'issuer') {
    const external = externalIssuerSigner();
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
  const privateKeyObject = createPrivateKey({ key: Buffer.from(stored.private, 'base64'), format: 'der', type: 'pkcs8' });
  const publicKeyObject = createPublicKey({ key: Buffer.from(stored.public, 'base64'), format: 'der', type: 'spki' });
  const der = publicKeyObject.export({ format: 'der', type: 'spki' });
  const pair = {
    publicKey: stored.public,
    publicKeyHex: der.subarray(der.length - 32).toString('hex'),
    sign: (bytes) => sign(null, Buffer.from(bytes), privateKeyObject),
    privateKeyObject,
    publicKeyObject,
    source: 'store',
    provider: 'store',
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

/**
 * Business event for the merchant view (bounded, in the store) plus the durable
 * audit line (append-only NDJSON on disk). Never contains secrets.
 */
export function event(type, payload = {}) {
  const s = db();
  s.events.unshift({ at: new Date().toISOString(), type, ...payload });
  if (s.events.length > 400) s.events.length = 400;
  audit({ type, ...payload });
}

export function newId(prefix) {
  return `${prefix}_${randomBytes(8).toString('hex')}`;
}
