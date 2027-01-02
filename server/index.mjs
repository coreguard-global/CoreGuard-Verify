import { testNotificationCopy, reminderLanguages } from './notification-copy.mjs';
import { canRequestBuyerCase, confirmOutgoing, validRequestKey } from './transfer-evidence.mjs';
import { installmentEvidence } from './installment-evidence.mjs';
// CoreGuard Pi Verify — HTTP server (zero dependencies, Node 20+).
//
// Serves the product UI plus the API used by three audiences:
//   Pioneer  : sign in with Pi, pay an invoice, get a verifiable receipt.
//   Merchant : price book, payments, blocked attempts, badge snippet.
//   Developer: intents / authorize / complete / verify + published SDK.
//
// Nothing here trusts the client for money: amounts come from the server price
// book, approval happens before the wallet is unlocked, and completion requires
// the platform to report the transaction id.

import http from 'node:http';
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  db,
  save,
  secret,
  event,
  newId,
  keypair,
  APP_WALLET,
  DEFAULT_TENANT_ID,
  tenants,
  tenantById,
  tenantByAny,
  defaultTenant,
  tenantOfInvoice,
  tenantOfReceipt,
} from './store.mjs';
import { VERDICT, evaluateAuthorization, verifyExecution } from './policy.mjs';
import { buildReceipt as buildReceiptRaw, verifyReceipt } from './receipts.mjs';
import { canonical, canonicalV1 } from './canonical.mjs';
import { createPiTransport } from './pi.mjs';
import { findForeignLaneReceipt, laneMismatchMessage, lanePublic } from './pi-lane.mjs';
import {
  authorizeCase as authorizeAssuranceCase,
  executeCase as executeAssuranceCase,
  settleCase as settleAssuranceCase,
  verifyAssuranceCase,
  sha256hex as assuranceSha256,
} from './assurance.mjs';
import { buildRepaymentPassport, computeShieldTerms, sumPiAmounts, verifyRepaymentPassport } from './repayment-shield.mjs';
import { evaluateTurn as evaluateCircleTurn, planCircle } from './assured-circle.mjs';
import { quotePartnerSettlement } from './partner-settlement.mjs';
import { applyCollarSettlement, buildCollarReceipt, buildMerchantPayoutPreview, buildSettlementInstruction, computeCgPoints, fundingBadge, maskDestination, normalizeSettlementProfile, partnerProgramView, settledValueUsdFor, termUpliftBps } from './merchant-settlement.mjs';
import { addUsd, applyReserveMovement, assessInstallmentRisk, assessOracleVolatility, clientPriceAllowed, evaluateOrigination, guaranteeCoverForDefault, openBnplValueUsd, openFundedExposureUsd, fundedReserveUsd, priceInstallments, planBnpl, BNPL_DEFAULTS, planMicroHedgeSlices, planSellerGuarantee, resolveReferencePrice, settleInstallment, usdToPiAtPrice } from './pi-bnpl.mjs';
import { attestBnplPlan, pqPlanPublicKeys, verifyBnplPlanAttestation } from './pq-plan.mjs';
import { attestReceiptPq, pqReceiptMode, pqReceiptPublicKeys, verifyReceiptPq } from './pq-receipt.mjs';
import { getPiPriceUsd, getPriceHistorySnapshot } from './pi-price.mjs';
import { createMemoryAssuranceStore, createSqliteAssuranceStore, createPostgresAssuranceStore } from './assurance-store.mjs';
import { createPiPaymentAdapter } from './pi-adapter.mjs';
import { buildEvidenceProof, verifyEvidenceProof } from './proof-backend.mjs';
import { createPaymentIntent } from '../piar1/packages/core/src/intent.js';
import {
  addReceipt,
  allReceipts,
  evidenceFileBytes,
  findReceiptById,
  findReceiptForPayment,
  receiptCounts,
  EVIDENCE_FORMAT,
  DB_FILE,
  RECEIPTS_FILE,
} from './evidence.mjs';
import { acquireDataLock } from './lock.mjs';
import {
  STORE_BACKEND,
  MULTIINSTANCE_ACTIVE_ACTIVE,
  acquireLease,
  databaseBytes,
  flushStorage,
  initStorage,
  instanceId,
  leaseInfo,
  releaseLease,
  renewLease,
  pgQuery,
  rateLimitHit,
  refreshPgState,
} from './storage.mjs';
import { issuerKeyHistory, keyId } from './kms.mjs';
import { readAudit, auditBytes, auditMode, auditStats, flushAudit } from './audit.mjs';
import {
  toStroops,
  createMandate,
  mandateById,
  mandatesForPayer,
  mandatesForTenant,
  checkMandate,
  recordMandateUse,
  releaseMandateUse,
  revokeMandate,
  publicMandate,
} from './mandates.mjs';
import {
  refundsForPayment,
  requestRefund,
  settleRefund,
  refundsForTenant,
  refundablePi,
  openDispute,
  resolveDispute,
  disputeById,
  disputesForTenant,
  tenantKpis,
} from './refunds.mjs';
import {
  addEndpoint,
  webhookSecret,
  emit,
  dispatchDue,
  startDispatcher,
  publicEndpoint,
  publicDelivery,
  endpointsFor,
  WEBHOOK_EVENTS,
} from './webhooks.mjs';
import { toCsv, PAYMENT_COLUMNS, REFUND_COLUMNS } from './csv.mjs';
import { log, LOG_REQUESTS } from './log.mjs';
import {
  PIAR1_ENABLED,
  issueAuthorizationReceipt,
  piar1Info,
  piar1PinnedKeys,
  verifyAuthorizationReceipt,
} from './piar1.mjs';
import { isPiAddress } from '../piar1/packages/core/src/intent.js';
import {
  createChallenge,
  createPaymentRequirements,
  piToStroops,
} from '../x402/packages/core/src/pi-scheme.js';
import { encodePaymentRequired, encodePaymentResponse, decodePaymentSignature } from '../x402/packages/core/src/headers.js';
import { createFacilitator, sandboxSettler } from '../x402/packages/core/src/facilitator.js';
import { signatureVerifier } from './native-verify.mjs';
import { buildDailyAnchor, verifyDailyAnchor } from './anchor.mjs';
import { buildMerchantAttestation, verifyMerchantAttestation } from './attestation.mjs';
import { createAnchorPublisher } from './witness.mjs';
import { OPENAPI_SPEC } from './openapi.mjs';
import { createHorizonVerifier } from './horizon.mjs';
import {
  SUBSCRIPTION_SERVICE,
  SUBSCRIPTION_TIERS,
  planBnplSubscriptionRail,
  subscriptionGateEnabled,
  evaluateEntitlement,
  ensureTrial,
  verifySubscriptionClaim,
} from './subscription.mjs';
import { dispatchPiNotifications, planTrancheNotifications } from './pi-notifications.mjs';
import { productName, installmentSchedule, dueNotifications, notificationKey, notificationUsername } from './installment-reminders.mjs';
import { isSubscriptionActiveOnChain } from './soroban.mjs';
import { verifyLiveSettlement } from './x402-settle.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, '..', 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const pi = createPiTransport(process.env);
const VERSION = '0.1.0';
// Testnet and mainnet are separate deployments of this same code. The lane is
// read once so every response, log line and guard agrees with the transport.
// It is derived from the transport's own network (single source of truth),
// not re-read from env separately: if PI_NETWORK were unset on a deployment
// the transport and the lane could otherwise silently disagree.
const LANE = lanePublic({ ...process.env, PI_NETWORK: pi.network });
const ASSURANCE_PROTOCOL = 'cg-assurance/1';

// Per-issuer receipt HMAC key (schema v2).
//
// The HMAC is a second, internal seal. Instead of one shared secret that would
// cover every key generation, the key is derived from the *published issuer
// key* under a root secret:
//
//   key = HMAC-SHA256(root, "cg-pi-receipt/2:issuer-hmac:" + issuerPublicKeyHex)
//
// Rotating the Ed25519 issuer key therefore rotates the HMAC key with it, one
// key per issuer identity, and the receipt's `seal.kid` names which generation
// sealed it. The root secret is never published; the derivation string is
// public so an operator can reproduce the policy.
const receiptKeyFor = (publicKeyHex) =>
  createHmac('sha256', secret('receipt')).update(`cg-pi-receipt/2:issuer-hmac:${publicKeyHex}`).digest('hex');
const receiptKey = () => receiptKeyFor(keypair('issuer').publicKeyHex);
const now = () => Date.now();

// x402/2 Pi payment leg. Off by default: it is additive to the existing flow.
// Settlement is sandbox-only in this server (the sandbox settler moves no
// funds); a live settlement needs the Pi Platform transfer path, so it is
// refused with 501 instead of pretended.
const X402_ENABLED = String(process.env.PI_X402 || '').trim() === '1';
let x402Facilitator = null;
function getX402Facilitator() {
  if (!x402Facilitator) {
    x402Facilitator = createFacilitator({
      issuerPublicKeys: X402_ENABLED ? piar1PinnedKeys() : [],
      settler: sandboxSettler(),
      nowSeconds: () => Math.floor(Date.now() / 1000),
      signatureVerifier: signatureVerifier(),
    });
  }
  return x402Facilitator;
}

// App-to-user (A2U) payouts. Off by default: they move app funds, so they need
// an explicit operator policy — store-owner session, a per-payment cap and a
// per-day cap. The transport calls already exist in both modes.
const A2U_ENABLED = String(process.env.PI_A2U_ENABLED || '').trim() === '1';
const a2uNumber = (name, fallback) => {
  const value = Number(process.env[name] || fallback);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const A2U_MAX_PER_PAYMENT = a2uNumber('PI_A2U_MAX_PER_PAYMENT', 10);
const A2U_MAX_PER_DAY = a2uNumber('PI_A2U_MAX_PER_DAY', 100);

// Horizon read-back: independent ledger confirmation after the Platform says
// a payment completed. Off by default; when on, a mismatch downgrades the
// execution receipt to UNKNOWN (never a false ALLOW).
const HORIZON_VERIFY_ENABLED = String(process.env.PI_HORIZON_VERIFY || '').trim() === '1';
const horizonVerifier = createHorizonVerifier({ baseUrl: process.env.PI_HORIZON_BASE || undefined });

// External anchor witness: when configured, today\'s anchor can be published
// to an independent second copy. Publishing is owner-only and never blocks
// the payment flow.
const ANCHOR_WITNESS_URL = String(process.env.PI_ANCHOR_WITNESS_URL || '').replace(/\/+$/, '');
const anchorPublisher = createAnchorPublisher();

// Origins explicitly trusted beyond this server's own Host. A deployment behind a
// proxy whose public host differs can name it here (comma separated). Same-origin is
// always derived from the Host header, so the common case needs no configuration.
const ALLOWED_ORIGINS = new Set(
  String(process.env.PI_ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
);

/* ----------------------------------------------------------------- metrics */

// Small, bounded, in-process counters. This is an operations surface, not a billing
// record; the evidence receipts are the record.
const metrics = {
  startedAt: Date.now(),
  http: new Map(), // `${method} ${statusClass}` -> count
  durationMs: 0,
  requests: 0,
};

function recordHttp(method, status, ms) {
  metrics.requests += 1;
  metrics.durationMs += ms;
  const key = `${method} ${Math.floor(status / 100)}xx`;
  metrics.http.set(key, (metrics.http.get(key) || 0) + 1);
}

// Every receipt is sealed twice: Ed25519 (checkable with the published public key)
// and HMAC (fast internal check). Call sites stay unchanged.
const PQ_RECEIPT_MODE = pqReceiptMode();
const buildReceipt = (opts) => {
  const receipt = buildReceiptRaw({ key: receiptKey(), signer: keypair('issuer'), ...opts });
  // Name the key that sealed it: derived from the published key, so a verifier can
  // pick the right key during a rotation without asking this server.
  const kid = keyId(keypair('issuer').publicKeyHex);
  if (kid && receipt.seal) receipt.seal.kid = kid;
  // Hybrid post-quantum attestation (Ed25519 issuer + ML-DSA-65): attached
  // after sealing, outside the chain preimage, so historical receipts and
  // older verifiers are unaffected. `required` mode fails issuance closed
  // rather than shipping an unattested receipt; default mode logs and
  // continues with the classical seal alone.
  if (PQ_RECEIPT_MODE !== 'off') {
    try {
      receipt.pqAttestation = attestReceiptPq({ receipt, classicalSigner: keypair('issuer') });
    } catch (err) {
      if (PQ_RECEIPT_MODE === 'required') throw err;
      log('warn', 'receipt.pq_attestation_failed', { message: String(err?.message || err) });
    }
  }
  return receipt;
};
const verifySeal = (receipt) => {
  const current = keypair('issuer');
  const history = issuerKeyHistory();
  const out = verifyReceipt(receipt, {
    hmacKey: receiptKey(),
    hmacKeyLegacy: secret('receipt'),
    issuerPublicKeys: [current.publicKey, ...history.map((key) => key.spki)],
  });
  // Hybrid PQ attestation, when present, is fail-closed and verified
  // against this deployment's pinned ML-DSA key. Absent stays absent:
  // historical receipts keep verifying on the classical seals alone.
  if (receipt?.pqAttestation) {
    // Pin this instance's ML-DSA key when the attestation names it; a
    // receipt sealed by another instance (ephemeral DATA_DIR keys) falls
    // back to its attested key — still bound by the classical issuer
    // signature inside the hybrid envelope, which verifyReceiptPq checks
    // against the pinned classical keys above.
    const attestedPqHex = receipt.pqAttestation.signer?.mldsaPublicKeyHex;
    const ourPqHex = pqReceiptPublicKeys().mldsaPublicKeyHex;
    const pq = verifyReceiptPq({
      attestation: receipt.pqAttestation,
      receipt,
      classicalPublicKeysHex: [current.publicKeyHex, ...history.map((key) => key.hex)],
      mldsaPublicKeyHex: attestedPqHex === ourPqHex ? ourPqHex : undefined,
    });
    out.checks.push({ id: 'pq', label: 'Post-quantum hybrid attestation', pass: pq.ok, detail: pq.detail });
    if (!pq.ok) out.status = 'TAMPERED';
  }
  return out;
};

// PiNet: the app is reachable outside Pi Browser until the SDK is needed. The only
// thing we must serve for the Pi Developer Portal is the domain ownership file.
// Source of truth: PI_VALIDATION_KEY when set, otherwise the static file shipped
// in public/validation-key.txt. Keeping both reads in one place prevents the
// published status from disagreeing with the file actually served.
function readBundledValidationKey() {
  try {
    return readFileSync(path.join(PUBLIC_DIR, 'validation-key.txt'), 'utf8').trim();
  } catch {
    return '';
  }
}

const PINET = {
  subdomain: String(process.env.PI_PINET_SUBDOMAIN || '').trim(),
  appDomain: String(process.env.PI_APP_DOMAIN || '').trim(),
  validationKey: String(process.env.PI_VALIDATION_KEY || '').trim() || readBundledValidationKey(),
};

/* ------------------------------------------------------------------ session */

const SESSION_COOKIE = 'cg_sid';
const SESSION_TTL = 1000 * 60 * 60 * 8;

const signSession = (raw) => createHmac('sha256', secret('session')).update(raw).digest('base64url');

function issueSession(user) {
  const payload = { u: user.uid, n: user.username, m: pi.mode, exp: now() + SESSION_TTL };
  const raw = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${raw}.${signSession(raw)}`;
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function readSession(req) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const [raw, sig] = token.split('.');
  if (!raw || !sig) return null;
  const expected = signSession(raw);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (payload.exp < now() || payload.m !== pi.mode) return null;
    return { uid: payload.u, username: payload.n, exp: payload.exp };
  } catch {
    return null;
  }
}

/**
 * Silent sliding renewal: an active session is quietly re-issued with a
 * fresh TTL on authenticated requests (throttled to once per 30 minutes
 * per token), so a Pioneer using the app stays signed in indefinitely
 * while active — logout happens only on explicit sign-out (or 8h of
 * total inactivity). The cookie attributes mirror the login issuance.
 */
function maybeRenewSession(req, res, session) {
  if (!session?.uid) return;
  const remaining = (session.exp || 0) - now();
  if (remaining > SESSION_TTL - 30 * 60 * 1000) return; // recently issued
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const overHttps = forwarded === 'https' || req.socket.encrypted;
  const sameSite = overHttps ? 'SameSite=None; Secure;' : 'SameSite=Strict;';
  const fresh = issueSession({ uid: session.uid, username: session.username });
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(fresh)}; Path=/; HttpOnly; ${sameSite} Max-Age=${SESSION_TTL / 1000}`);
}

/* -------------------------------------------------------------- CSRF guard */

// A browser sends `Origin` on every cross-origin POST/fetch and `Sec-Fetch-Site` on
// modern engines. A command-line client (the verification suite, the SDK) sends
// neither. So: when a browser tells us where the request came from, it must be this
// origin; when it says it is cross-site, refuse; when it says nothing, allow.
//
// This closes cookie-authenticated CSRF without a token round-trip and without
// breaking non-browser clients. The session cookie's SameSite policy is the second layer.
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function allowedOrigins(req) {
  const host = String(req.headers.host || '').trim();
  const out = new Set(ALLOWED_ORIGINS);
  if (host) {
    out.add(`http://${host}`);
    out.add(`https://${host}`);
  }
  return out;
}

/** @returns {{code:string, detail:string}|null} */
function csrfViolation(req) {
  if (!MUTATING_METHODS.has(req.method)) return null;

  const origin = String(req.headers.origin || '');
  const originAllowed = !origin || allowedOrigins(req).has(origin);
  if (origin && !originAllowed) {
    return { code: 'CSRF_ORIGIN', detail: `origin ${origin} is not this application` };
  }

  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  // same-origin and none (address bar, extensions) are always fine. same-site is
  // a sibling subdomain: acceptable only when that exact origin was allowlisted.
  if (site === 'cross-site' || (site === 'same-site' && !originAllowed)) {
    return { code: 'CSRF_SITE', detail: `Sec-Fetch-Site: ${site}` };
  }

  return null;
}

/* -------------------------------------------------------- merchant identity */

// A store has exactly one owner. Ownership is explicit: a deployment names it
// with PI_MERCHANT_UID, or an operator runs `node scripts/set-merchant.mjs <uid>`
// on the server. The first-come claim below is a sandbox-demo convenience only —
// on a live store it would hand the ledger and the price book to whichever
// stranger signs in first, so live mode never accepts a claim. The payment ledger
// and every price-book write are the owner's; the price book, the invoices list
// and the badge stay readable by anyone (PiNet visitors included).
const MERCHANT_UID = String(process.env.PI_MERCHANT_UID || '').trim();
const CLAIM_DEMO =
  pi.mode === 'sandbox' && String(process.env.PI_MERCHANT_CLAIM || '').trim().toLowerCase() !== 'off';
const OWNER_SETUP =
  'set PI_MERCHANT_UID for the deployment, or run `node scripts/set-merchant.mjs <uid> [username]` on the server and restart';

function merchantOwner() {
  const claimed = db().merchant;
  if (MERCHANT_UID) {
    // The handle comes from the ledger only when that record is the pinned uid: a
    // claim made before the pin must not rename the owner.
    const username = claimed?.uid === MERCHANT_UID ? claimed.username : null;
    return { uid: MERCHANT_UID, username: username || 'configured merchant', source: 'env' };
  }
  if (!claimed || !claimed.uid) return null;
  return { uid: claimed.uid, username: claimed.username || 'merchant', source: claimed.source || 'claim' };
}

const isStoreOwner = (session) => {
  const owner = merchantOwner();
  return !!session && !!owner && session.uid === owner.uid;
};

// The refusal distinguishes "this store has no owner yet" from "you are not the
// owner", because those need different actions. Neither answer reveals a uid.
const ownerOnly = (res, session) => {
  if (!session) return json(res, 401, { error: 'Pi session required — only the store owner can do this' });
  const owner = merchantOwner();
  if (!owner) {
    return json(res, 403, {
      error: 'this store has no owner configured, so no account can write to it yet',
      code: 'OWNER_NOT_CONFIGURED',
      setup: CLAIM_DEMO ? 'this sandbox demo store can be claimed by a signed-in visitor' : OWNER_SETUP,
    });
  }
  return json(res, 403, { error: 'this store belongs to another merchant account', owner: owner.username });
};

/* --------------------------------------------------------------- tenants */
//
// A tenant is one merchant: its own price book, its own receiving wallet, its own
// payments and audit lines. The legacy single-tenant store is the default tenant,
// so an old ledger keeps working while a second merchant gets a clean namespace.
const requestedTenant = (req, ctx) => {
  const url = new URL(req.url, 'http://localhost');
  const raw = (ctx?.body && ctx.body.tenant) || req.headers['x-tenant'] || url.searchParams.get('tenant');
  return raw ? tenantByAny(raw) : null;
};

const tenantOwner = (session, tenant) => !!session && !!tenant && (tenant.ownerUid === session.uid || isStoreOwner(session));

/** Read path: the requested tenant, otherwise the store default. */
const tenantForRead = (req, ctx) => requestedTenant(req, ctx) || defaultTenant();

/** Write path: the caller must own the tenant it is writing to. */
const tenantGate = (req, res, ctx) => {
  const tenant = requestedTenant(req, ctx) || defaultTenant();
  if (!tenant) {
    json(res, 404, { error: 'tenant not found' });
    return null;
  }
  if (!tenantOwner(ctx.session, tenant)) {
    ownerOnly(res, ctx.session);
    return null;
  }
  return tenant;
};

const publicTenant = (tenant) => ({
  id: tenant.id,
  slug: tenant.slug,
  name: tenant.name,
  status: tenant.status || 'active',
  owner: tenant.ownerUid ? 'assigned' : 'unassigned',
});

/* --------------------------------------------------------------- accounting */

const openInvoices = () => db().invoices.filter((i) => i.active !== false);
const settledInvoiceIds = () => db().payments.filter((p) => p.status === 'PAID').map((p) => p.invoiceId);

const remainingFacilityPi = (facility) =>
  Math.round((facility?.tranches || []).filter((t) => t.status !== 'paid').reduce((sum, t) => sum + Number(t.amountPi || 0), 0) * 100) / 100;

/* Invoices that must never take money (again): settled ones, installments
   already covered by a pay-all, and a pay-all whose total no longer equals
   what remains. Derived from the records, so it also covers older plans. */
function closedInvoiceIds() {
  const closed = new Set(settledInvoiceIds());
  const facilities = new Map((db().facilities || []).map((f) => [f.id, f]));
  for (const facility of facilities.values()) {
    for (const t of facility.tranches || []) if (t.status === 'paid') closed.add(t.invoiceId);
  }
  for (const invoice of db().invoices) {
    if (invoice.kind !== 'bnpl-early-payoff') continue;
    const facility = facilities.get(invoice.facilityId);
    const pending = (facility?.tranches || []).filter(t => t.status !== 'paid').map(t => t.seq);
    if (!pending.length || (invoice.tranchesCovered
      ? JSON.stringify(invoice.tranchesCovered) !== JSON.stringify(pending)
      : Number(invoice.amountPi) !== remainingFacilityPi(facility))) closed.add(invoice.id);
  }
  return [...closed];
}

function payoffMatchesPending(intent, invoice) {
  if (invoice?.kind !== 'bnpl-early-payoff' || !intent?.payoffLines) return true;
  const f = (db().facilities || []).find(f => f.id === invoice.facilityId);
  const pending = (f?.tranches || []).filter(t => t.status !== 'paid').map(t => t.seq);
  return JSON.stringify(pending) === JSON.stringify(intent.payoffLines.map(t => t.seq));
}

function originationGate(newValueUsd = '0', oracle = null) {
  const reserveUsd = String(db().bnplReserveUsd || '0');
  return evaluateOrigination({ reserveUsd,
    fundedUsd: fundedReserveUsd({ reserveUsd, facilities: db().facilities || [] }),
    openValueUsd: openBnplValueUsd(db().facilities || []), newValueUsd,
    oracle: oracle || assessOracleVolatility({ samplesUsd: getPriceHistorySnapshot() }),
  });
}

async function paymentPrice(facility) {
  if (pi.mode === 'live') {
    const live = await getPiPriceUsd();
    return { priceUsd: live.priceUsd, priceSource: live.source, priceFetchedAt: new Date(live.fetchedAt).toISOString() };
  }
  return { priceUsd: process.env.PI_BNPL_REFERENCE_PRICE_USD
    ? resolveReferencePrice(undefined, process.env.PI_BNPL_REFERENCE_PRICE_USD)
    : facility.bnplPlan.referencePriceUsd,
    priceSource: process.env.PI_BNPL_REFERENCE_PRICE_USD ? 'SERVER_ENV' : 'REFERENCE',
    priceFetchedAt: new Date().toISOString() };
}

async function priceFacilityLines(facility, tranches) {
  const fix = facility.bnplPlan ? await paymentPrice(facility) : null;
  const priced = priceInstallments({ facility, tranches, priceNowUsd: fix?.priceUsd,
    reserveBalanceUsd: fundedReserveUsd({ reserveUsd: String(db().bnplReserveUsd || '0'), facilities: db().facilities || [] }) });
  priced.lines = priced.lines.map(line => ({ ...line, collar: line.collar ? { ...line.collar,
    priceSource: fix.priceSource, priceFetchedAt: fix.priceFetchedAt, pricedAt: new Date().toISOString() } : null }));
  return priced;
}

const quoteFeeBps = (termResolution, tranches) =>
  termResolution?.effectiveProfile?.model === 'PLATFORM_FUNDED' ? BNPL_DEFAULTS.feeBps + termUpliftBps(tranches) : BNPL_DEFAULTS.feeBps;
const seenPaymentIds = () => db().payments.map((p) => p.id);

function makeIntent({ invoice, uid, username }) {
  const intent = {
    id: newId('int'),
    invoiceId: invoice.id,
    invoiceLabel: invoice.label,
    uid,
    username,
    amountPi: invoice.amountPi, // server-side value, never client supplied
    ...(invoice.collar ? { collar: structuredClone(invoice.collar) } : {}),
    ...(invoice.payoffLines ? { payoffLines: structuredClone(invoice.payoffLines) } : {}),
    // The payee is the tenant's own wallet: a receipt can never bind another
    // merchant's address, and PIAR/1 refuses a wallet that is not a Pi address.
    payee: (tenantById(invoice.tenantId) || defaultTenant())?.wallet || db().wallet,
    tenantId: invoice.tenantId || DEFAULT_TENANT_ID,
    nonce: randomBytes(12).toString('hex'),
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(now() + 10 * 60 * 1000).toISOString(),
    network: pi.network,
    mode: pi.mode,
  };
  db().intents.unshift(intent);
  if (db().intents.length > 400) db().intents.length = 400;
  save();
  event('intent.created', { intentId: intent.id, invoiceId: invoice.id, amountPi: intent.amountPi, tenantId: intent.tenantId });
  return intent;
}

function subjectFor({ intent, invoice, paymentId, receiptId }) {
  return {
    receiptId,
    intentId: intent.id,
    invoiceId: invoice?.id || intent.invoiceId,
    invoiceLabel: invoice?.label || intent.invoiceLabel,
    paymentId,
    uid: intent.uid,
    username: intent.username,
    amountPi: intent.amountPi,
    payee: intent.payee,
    tenantId: intent.tenantId || DEFAULT_TENANT_ID,
    network: intent.network || pi.network,
    mode: intent.mode || pi.mode,
  };
}

function storeReceipt(receipt, meta = {}) {
  const record = { ...receipt, ...meta };
  // Name the key that sealed this receipt. The id is derived from the published
  // key, so a verifier can pick the right key during a rotation without a lookup.
  // It sits beside `seal` (not inside the hashed subject/steps), so adding it
  // cannot change the chain head of a receipt that already exists.
  const issuerKid = keyId(keypair('issuer').publicKeyHex);
  if (issuerKid && record.seal && !record.seal.kid) record.seal = { ...record.seal, kid: issuerKid };
  // Append-only: no cap, no rewrite, no silent loss. See server/evidence.mjs.
  addReceipt(record);
  event('receipt.issued', {
    receiptId: receipt.receiptId,
    verdict: receipt.verdict,
    reason: receipt.reason,
    tenantId: receipt.subject?.tenantId || DEFAULT_TENANT_ID,
  });
  return record;
}

function upsertPayment(payment) {
  const list = db().payments;
  const idx = list.findIndex((p) => p.id === payment.id);
  if (idx >= 0) list[idx] = { ...list[idx], ...payment, updatedAt: new Date().toISOString() };
  else list.unshift({ ...payment, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  save();
  return db().payments.find((p) => p.id === payment.id);
}

/** The receipt already sealed for a payment, if any. */
function receiptFor(paymentId, kind) {
  return findReceiptForPayment(paymentId, kind);
}

/**
 * Retry-safe answer: repeat the decision that was already made instead of judging
 * the same payment twice. A second judgement would see the first attempt in the
 * ledger and refuse a payment that is in fact authorised or already settled.
 */
function replay(record, kind) {
  const receipt = receiptFor(record.id, kind) || null;
  return {
    decision: {
      verdict: receipt?.verdict || record.verdict || record.status,
      reason: receipt?.reason || 'replayed from the recorded decision',
      checks: receipt?.checks || [],
    },
    receipt,
    piar1: record.piar1 || null,
    steps: receipt?.steps || [],
    observed: null,
    idempotent: true,
  };
}

/* ---------------------------------------------------------- payment pipelines */

/* Per-key async mutex: serializes the check-then-act windows that network
   awaits would otherwise open (double-settle on one invoice, double-approve
   on one intent, tranche repricing races). In-process by design — the store
   lease still provides cross-instance single-writer safety. */
const keyLocks = new Map();

/** Idempotency-Key header (bounded): same key + same caller + same route
 *  replays the first result instead of creating/settling twice. */
function idemKeyOf(req) {
  const key = String(req.headers['idempotency-key'] || '').trim();
  return key && key.length <= 200 ? key : null;
}

async function withKeyLock(key, fn) {
  const prev = keyLocks.get(key) || Promise.resolve();
  let release;
  const cur = new Promise((r) => {
    release = r;
  });
  const chained = prev.then(() => cur);
  keyLocks.set(key, chained);
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (keyLocks.get(key) === chained) keyLocks.delete(key);
  }
}

/* Cross-instance freshness for the payment pipeline. Serverless instances
   cache their own state snapshot; an intent created on instance A was
   404-invisible on instance B until the Pi approval window expired (live
   logs, 2026-12-15). Refresh (TTL-deduped, single-flight) before looking
   anything up in authorize/complete/resume/cancel and the sweeper. */
let lastStateRefreshAt = 0;
let stateRefreshInFlight = null;
async function ensureFreshState(minIntervalMs = 1000) {
  const t = Date.now();
  if (stateRefreshInFlight) return stateRefreshInFlight;
  if (t - lastStateRefreshAt < minIntervalMs) return false;
  lastStateRefreshAt = t;
  stateRefreshInFlight = (async () => {
    try {
      return await refreshPgState();
    } catch {
      return false;
    } finally {
      stateRefreshInFlight = null;
    }
  })();
  return stateRefreshInFlight;
}

/* The Pi wallet waits a bounded time for the server approval. One slow or
   dropped call to the Platform must not burn that window, and an approval the
   Platform already recorded (a duplicated call, a retry after a lost answer)
   is an approval — not a failure. Order: approve → on error read the payment
   back → approved there means approved → otherwise one more attempt for a
   transport-level failure only. A real refusal (4xx) is never retried. */
async function approveOnPlatform(paymentId) {
  try {
    return await pi.approve(paymentId);
  } catch (first) {
    const recorded = async () => {
      try {
        const seen = await pi.getPayment(paymentId);
        return seen?.status === 'approved' || seen?.status === 'completed';
      } catch {
        return false;
      }
    };
    if (await recorded()) return { reconciled: true };
    const transient = !first?.status || first.status >= 500 || first.status === 429;
    if (!transient) throw first;
    try {
      return await pi.approve(paymentId);
    } catch (second) {
      if (await recorded()) return { reconciled: true };
      throw second;
    }
  }
}

/* --------------------------------------------------- seller guarantee */
/* Platform funding pool + seller guarantee (PLATFORM_FUNDED rail).
   The pool is Pi-denominated value accounting (micro-USD): seeded from
   origination discount-fee reserve contributions and mall financing
   contributions. At origination the merchant is paid hybridInstantPct
   (default 80%) immediately; the holdback releases per settled tranche.
   The guarantee is bounded by the published waterfall — residual beyond
   it is reported, never promised. */
function fundingPool() {
  const s = db();
  if (!s.fundingPool || typeof s.fundingPool !== 'object') s.fundingPool = { balanceUsd: '0', capUsd: '0', entries: [] };
  if (!Array.isArray(s.fundingPool.entries)) s.fundingPool.entries = [];
  return s.fundingPool;
}
function poolMicro(v) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(v ?? '').trim());
  if (!m) throw new TypeError('pool amount must be a non-negative decimal with at most 6 fractional digits');
  return BigInt(m[1]) * 1000000n + BigInt((m[2] || '').padEnd(6, '0'));
}
function poolFromMicro(v) {
  const whole = v / 1000000n;
  const frac = (v % 1000000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}
function recordPoolMovement(kind, amountUsd, ref) {
  const pool = fundingPool();
  const delta = poolMicro(amountUsd);
  const next = kind === 'CREDIT' ? poolMicro(pool.balanceUsd || '0') + delta : poolMicro(pool.balanceUsd || '0') - delta;
  pool.balanceUsd = poolFromMicro(next < 0n ? 0n : next);
  pool.entries.unshift({ id: newId('pool'), kind, amountUsd: String(amountUsd), balanceAfterUsd: pool.balanceUsd, ref: ref || null, at: new Date().toISOString() });
  if (pool.entries.length > 200) pool.entries.length = 200;
  return pool.balanceUsd;
}

async function authorizePaymentInner({ intent, invoice, paymentId, session }) {
  // Pi's SDK can fire onReadyForServerApproval twice, and a mobile network can
  // duplicate the POST. The first answer is the answer: replaying it costs one
  // read and cannot double-approve a wallet.
  const prior = db().payments.find((p) => p.id === paymentId && p.intentId === intent.id);
  if (prior && prior.status !== VERDICT.UNKNOWN) return replay(prior, 'authorization');

  const decision = evaluateAuthorization({
    intent,
    invoice,
    paymentId,
    uid: session?.uid,
    // The merchant that receives this payment is the intent's payee (its tenant's
    // wallet), not whichever wallet the process was configured with.
    appWallet: intent.payee || db().wallet,
    usedNonces: db().nonces,
    settledInvoiceIds: payoffMatchesPending(intent, invoice) ? closedInvoiceIds() : [...closedInvoiceIds(), invoice.id],
    // A retry of the same payment is not a duplicate payment id.
    seenPaymentIds: prior ? seenPaymentIds().filter((id) => id !== paymentId) : seenPaymentIds(),
    now: now(),
  });

  const steps = [
    {
      kind: 'intent',
      at: intent.issuedAt,
      payload: { intentId: intent.id, invoiceId: intent.invoiceId, amountPi: intent.amountPi, payee: intent.payee, nonce: intent.nonce },
    },
    {
      kind: 'authorization',
      at: new Date().toISOString(),
      payload: { verdict: decision.verdict, code: decision.code, checks: decision.checks.map((c) => ({ id: c.id, pass: c.pass })) },
    },
  ];

  let status = decision.verdict;
  let approvalAttempted = false;
  let piar1 = null;
  const finalChecks = [...decision.checks];

  if (decision.verdict === VERDICT.ALLOW) {
    // PIAR/1, when enabled, is issued from the exact server-side intent before the
    // wallet is unlocked. If it cannot be issued, the payment is not approved: the
    // pre-payment authorization is part of the promise, not an optional extra.
    if (PIAR1_ENABLED) {
      const issued = issueAuthorizationReceipt({
        paymentId,
        amountPi: intent.amountPi,
        destination: intent.payee,
        memo: invoice?.id || intent.invoiceId,
      });
      if (!issued.ok) {
        status = VERDICT.UNKNOWN;
        // The verdict flipped, so the response must say why. Leaving the policy's
        // "authorization and evidence match" reason here would tell a client that
        // a payment it never approved went through.
        decision.reason = `${issued.code}: ${issued.error} — nothing is authorised`;
        finalChecks.push({
          id: 'piar1_issue',
          label: 'PIAR/1 pre-payment authorization issued',
          pass: false,
          detail: `${issued.code}: ${issued.error}`,
        });
        steps.push({
          kind: 'piar1_error',
          at: new Date().toISOString(),
          payload: { code: issued.code, error: issued.error, rule: 'no approval without a pre-payment receipt' },
        });
      } else {
        piar1 = {
          receipt: issued.receipt,
          intent: issued.intent,
          policy: issued.policy,
          network: issued.network,
          issuerPublicKey: issued.issuerPublicKey,
          binding: issued.bindingKind,
          policyEnforcement: issued.policyEnforcement,
          executionProof: 'NOT_INCLUDED',
        };
        steps.push({
          kind: 'piar1',
          at: new Date().toISOString(),
          payload: {
            receiptDigest: issued.receipt.digest,
            network: issued.network,
            binding: issued.bindingKind,
            policyEnforcement: issued.policyEnforcement,
            executionProof: 'NOT_INCLUDED',
          },
        });
      }
    }

    if (!PIAR1_ENABLED || piar1) {
      approvalAttempted = true;
      if (pi.mode === 'sandbox') {
        pi.simulatePayment({ paymentId, amount: intent.amountPi, payee: intent.payee, invoiceId: invoice.id });
      }
      try {
        await approveOnPlatform(paymentId);
        status = 'APPROVED';
        db().nonces[intent.nonce] = intent.id;
        steps.push({
          kind: 'approval',
          at: new Date().toISOString(),
          payload: { paymentId, approvedBy: 'server', keyLocation: 'server-env', transport: pi.mode },
        });
      } catch (err) {
        status = VERDICT.UNKNOWN;
        // The policy said yes but the platform never confirmed. An UNKNOWN receipt
        // must carry a failing check, otherwise its own verdict is incoherent.
        finalChecks.push({
          id: 'approval',
          label: 'Platform accepted the approval',
          pass: false,
          detail: 'approval transport failed — nothing is authorised',
        });
        steps.push({ kind: 'approval_error', at: new Date().toISOString(), payload: { message: String(err.message || err) } });
      }
    }
  } else {
    // Refused before the wallet was ever unlocked: no funds can move.
    steps.push({
      kind: 'refusal',
      at: new Date().toISOString(),
      payload: { blocking: decision.blocking || 'policy', reason: decision.reason, fundsMoved: false },
    });
  }

  // If the platform refused the approval, the receipt must not claim ALLOW. The same
  // is true when PIAR/1 could not be issued: no pre-payment receipt, no approval.
  const finalVerdict = status === VERDICT.UNKNOWN ? VERDICT.UNKNOWN : decision.verdict;

  upsertPayment({
    id: paymentId,
    intentId: intent.id,
    invoiceId: invoice.id,
    uid: intent.uid,
    amountPi: intent.amountPi,
    payee: intent.payee,
    tenantId: intent.tenantId || DEFAULT_TENANT_ID,
    status,
    verdict: finalVerdict,
    piar1,
  });

  const receipt = buildReceipt({
    subject: subjectFor({ intent, invoice, paymentId, receiptId: newId('rcpt') }),
    steps,
    checks: finalChecks,
    verdict: finalVerdict,
    reason:
      finalVerdict === VERDICT.ALLOW
        ? decision.reason
        : finalVerdict === VERDICT.UNKNOWN
          ? approvalAttempted
            ? 'approval could not be confirmed by the platform — nothing is authorised'
            : 'PIAR/1 pre-payment authorization could not be issued — nothing is authorised'
          : decision.reason,
    network: pi.network,
    mode: pi.mode,
    key: receiptKey(),
  });
  storeReceipt(receipt, { kind: 'authorization', status });
  emitSafely(intent.tenantId || DEFAULT_TENANT_ID, finalVerdict === VERDICT.ALLOW ? 'payment.authorized' : 'payment.blocked', {
    paymentId,
    invoiceId: invoice?.id || intent.invoiceId,
    amountPi: intent.amountPi,
    receiptId: receipt.receiptId,
    verdict: finalVerdict,
  });
  return { decision: { ...decision, verdict: finalVerdict, checks: finalChecks }, receipt, piar1, steps };
}

async function authorizePayment(args) {
  return withKeyLock(`intent:${args.intent?.id || args.paymentId}`, () => authorizePaymentInner(args));
}

async function completePaymentInner({ intent, invoice, paymentId, session }) {
  const baseSteps = [
    { kind: 'intent', at: intent.issuedAt, payload: { intentId: intent.id, amountPi: intent.amountPi, payee: intent.payee } },
    {
      kind: 'authorization',
      at: new Date().toISOString(),
      payload: { verdict: VERDICT.ALLOW, code: 'OK', paymentId, sessionUid: session?.uid || intent.uid },
    },
  ];

  const prior = db().payments.find((p) => p.id === paymentId);

  // A payment this server refused at authorization must never be settled later by
  // a stray completion call. The refusal is final: no funds were authorised, so
  // there is no execution to verify.
  const refused = db().payments.find(
    (p) => p.id === paymentId && (p.verdict === VERDICT.BLOCK || p.status === VERDICT.BLOCK)
  );
  if (refused) {
    const reason = 'this payment was refused at authorization — completion is not available';
    const receipt = buildReceipt({
      subject: subjectFor({ intent, invoice, paymentId, receiptId: newId('rcpt') }),
      steps: [
        ...baseSteps,
        { kind: 'refusal', at: new Date().toISOString(), payload: { blocking: 'authorization', reason, completed: false, fundsOutcome: 'none' } },
      ],
      checks: [{ id: 'authorization', label: 'Authorization was granted before completion', pass: false, detail: reason }],
      verdict: VERDICT.BLOCK,
      reason,
      network: pi.network,
      mode: pi.mode,
      key: receiptKey(),
    });
    storeReceipt(receipt, { kind: 'execution', status: VERDICT.BLOCK });
    return { decision: { verdict: VERDICT.BLOCK, checks: receipt.checks, reason }, receipt, observed: null };
  }

  // Completion may never be the first call for a payment: without a server-side
  // authorization record we cannot claim the amount was ever agreed to.
  if (!prior || (prior.intentId && prior.intentId !== intent.id)) {
    const reason = !prior
      ? 'no authorization on record for this payment — completion must follow an approval'
      : 'payment was authorized under a different intent';
    const receipt = buildReceipt({
      subject: subjectFor({ intent, invoice, paymentId, receiptId: newId('rcpt') }),
      steps: [
        ...baseSteps,
        { kind: 'refusal', at: new Date().toISOString(), payload: { blocking: 'authorization', reason, completed: false, fundsOutcome: 'held' } },
      ],
      checks: [{ id: 'authorization', label: 'Payment was authorized by this server', pass: false, detail: reason }],
      verdict: VERDICT.BLOCK,
      reason,
      network: pi.network,
      mode: pi.mode,
      key: receiptKey(),
    });
    storeReceipt(receipt, { kind: 'execution', status: VERDICT.BLOCK });
    return { decision: { verdict: VERDICT.BLOCK, checks: receipt.checks, reason }, receipt, observed: null };
  }

  // Already settled: return the sealed receipt. Re-calling the platform would fail
  // on an already-completed payment and downgrade a paid order to UNKNOWN — the
  // exact bug a retried completion used to expose.
  if (prior.status === 'PAID') return replay(prior, 'execution');

  // Two intents can both be authorized before either settles. Re-check at
  // completion so the same invoice is never paid twice.
  const otherSettled = db().payments.find((p) => p.invoiceId === invoice.id && p.id !== paymentId && p.status === 'PAID');
  if (otherSettled || !payoffMatchesPending(intent, invoice) || (((invoice.kind === 'facility-tranche' || invoice.kind === 'direct-deal-tranche') || invoice.kind === 'bnpl-early-payoff') && closedInvoiceIds().includes(invoice.id))) {
    const reason = 'invoice already settled or its total is out of date — payment reconciliation required';
    const receipt = buildReceipt({
      subject: subjectFor({ intent, invoice, paymentId, receiptId: newId('rcpt') }),
      steps: [
        ...baseSteps,
        { kind: 'refusal', at: new Date().toISOString(), payload: { blocking: 'duplicate', reason, completed: false, fundsOutcome: 'held' } },
      ],
      checks: [{ id: 'duplicate', label: 'Invoice not already settled', pass: false, detail: invoice.id }],
      verdict: VERDICT.BLOCK,
      reason,
      network: pi.network,
      mode: pi.mode,
      key: receiptKey(),
    });
    upsertPayment({
      id: paymentId,
      intentId: intent.id,
      invoiceId: invoice.id,
      uid: intent.uid,
      amountPi: intent.amountPi,
      tenantId: intent.tenantId || DEFAULT_TENANT_ID,
      status: VERDICT.BLOCK,
      verdict: VERDICT.BLOCK,
    });
    storeReceipt(receipt, { kind: 'execution', status: VERDICT.BLOCK });
    return { decision: { verdict: VERDICT.BLOCK, checks: receipt.checks, reason }, receipt, observed: null };
  }

  let observed = null;
  let transportError = null;
  try {
    observed = await pi.getPayment(paymentId);
  } catch (err) {
    transportError = err;
  }

  if (transportError) {
    baseSteps.push({
      kind: 'verification_unavailable',
      at: new Date().toISOString(),
      payload: { message: String(transportError.message || transportError), rule: 'UNKNOWN != success' },
    });
    const receipt = buildReceipt({
      subject: subjectFor({ intent, invoice, paymentId, receiptId: newId('rcpt') }),
      steps: baseSteps,
      checks: [{ id: 'transport', label: 'Platform reachable for verification', pass: false, detail: 'transport error' }],
      verdict: VERDICT.UNKNOWN,
      reason: 'verification service unavailable — settlement is not confirmed',
      network: pi.network,
      mode: pi.mode,
      key: receiptKey(),
    });
    upsertPayment({
      id: paymentId,
      intentId: intent.id,
      invoiceId: invoice.id,
      uid: intent.uid,
      amountPi: intent.amountPi,
      tenantId: intent.tenantId || DEFAULT_TENANT_ID,
      status: VERDICT.UNKNOWN,
      verdict: VERDICT.UNKNOWN,
    });
    storeReceipt(receipt, { kind: 'execution', status: VERDICT.UNKNOWN });
    return { decision: { verdict: VERDICT.UNKNOWN, checks: receipt.checks, reason: receipt.reason }, receipt, observed: null };
  }

  // The payee a tenant receives at is the tenant's wallet, not whichever wallet
  // the process happens to start with.
  const decision = verifyExecution({ intent, invoice, observed, appWallet: intent.payee || db().wallet });
  baseSteps.push({
    kind: 'execution',
    at: new Date().toISOString(),
    payload: {
      verdict: decision.verdict,
      observed: { amountPi: observed.amount ?? null, payee: observed.payee ?? null, txid: observed.txid ?? null, verified: !!observed.verified, status: observed.status ?? null },
    },
  });

  let effectiveDecision = decision;
  if (HORIZON_VERIFY_ENABLED && observed?.txid) {
    const horizon = await horizonVerifier
      .verifyPayment({ txid: observed.txid, payee: intent.payee, amountPi: intent.amountPi })
      .catch((err) => ({ ok: false, code: 'HORIZON_UNAVAILABLE', detail: String(err?.message || err), record: null }));
    const horizonCheck = {
      id: 'horizon_execution',
      label: 'Horizon confirms the payment',
      pass: horizon.ok,
      detail: horizon.ok ? `${horizon.record.amount} to ${horizon.record.to}` : `${horizon.code}: ${horizon.detail}`,
    };
    baseSteps.push({
      kind: 'horizon_readback',
      at: new Date().toISOString(),
      payload: { ok: horizon.ok, code: horizon.code, txid: observed.txid, matchedTo: horizon.record?.to ?? null, matchedAmount: horizon.record?.amount ?? null },
    });
    effectiveDecision = horizon.ok
      ? { ...decision, checks: [...decision.checks, horizonCheck] }
      : {
          ...decision,
          verdict: VERDICT.UNKNOWN,
          reason: 'Horizon did not confirm the payment — settlement is not confirmed',
          checks: [...decision.checks, horizonCheck],
        };
  }

  let status = effectiveDecision.verdict;
  if (effectiveDecision.verdict === VERDICT.ALLOW) {
    try {
      await pi.complete(paymentId, observed.txid);
      status = 'PAID';
      baseSteps.push({
        kind: 'settlement',
        at: new Date().toISOString(),
        payload: { paymentId, txid: observed.txid, completedBy: 'server', transport: pi.mode },
      });
    } catch (err) {
      status = VERDICT.UNKNOWN;
      baseSteps.push({ kind: 'completion_error', at: new Date().toISOString(), payload: { message: String(err.message || err) } });
    }
  } else {
    baseSteps.push({
      kind: 'refusal',
      at: new Date().toISOString(),
      payload: { blocking: decision.blocking || (effectiveDecision.verdict === VERDICT.UNKNOWN ? 'horizon_readback' : 'policy'), reason: decision.reason, completed: false, fundsOutcome: 'held' },
    });
  }

  // Installment settlement: seal the collar calculation into the receipt
  // before it is built — the exchange rate used, the collar bounds and the
  // reserve movement actually applied — so the receipt proves how the
  // settled amount was computed, not only that the payment matched it.
  let collarReserveMove = null;
  let collarReserveBeforeUsd = null;
  if (status === 'PAID' && (invoice?.kind === 'facility-tranche' || invoice?.kind === 'direct-deal-tranche') && (intent.collar || invoice.collar)) {
    const collarFacility = (db().facilities || []).find((f) => f.id === invoice.facilityId);
    const collarTranche = collarFacility?.tranches?.find((t) => t.invoiceId === invoice.id);
    if (collarFacility && collarTranche && collarTranche.status !== 'paid') {
      collarReserveBeforeUsd = String(db().bnplReserveUsd || '0');
      collarReserveMove = applyReserveMovement({
        reserveUsd: collarReserveBeforeUsd,
        drawUsd: (intent.collar || invoice.collar).reserveDrawUsd,
        creditUsd: (intent.collar || invoice.collar).reserveCreditUsd,
      });
      const planTranche = (collarFacility.bnplPlan?.tranches || []).find((t) => t.seq === collarTranche.seq);
      baseSteps.push({
        kind: 'collar',
        at: new Date().toISOString(),
        payload: buildCollarReceipt({
          collar: (intent.collar || invoice.collar),
          trancheValueUsd: planTranche?.valueUsd ?? null,
          appliedTopUpUsd: collarReserveMove.drawAppliedUsd,
          reserveBeforeUsd: collarReserveBeforeUsd,
          reserveAfterUsd: collarReserveMove.reserveUsd,
          instructionId: collarFacility.settlementInstruction?.instructionId || null,
          seq: collarTranche.seq,
        }),
      });
    }
  }
  const payoffMovements = [];
  if (status === 'PAID' && invoice.kind === 'bnpl-early-payoff') {
    let reserve = String(db().bnplReserveUsd || '0');
    const facility = (db().facilities || []).find(f => f.id === invoice.facilityId);
    for (const line of intent.payoffLines || []) {
      const tranche = facility?.tranches?.find(t => t.seq === line.seq);
      if (!tranche || tranche.status === 'paid' || !line.collar) continue;
      const before = reserve;
      const move = applyReserveMovement({ reserveUsd: reserve, drawUsd: line.collar.reserveDrawUsd, creditUsd: line.collar.reserveCreditUsd });
      reserve = move.reserveUsd;
      payoffMovements.push({ line, move, before });
      baseSteps.push({ kind: 'collar', at: new Date().toISOString(), payload: buildCollarReceipt({
        collar: line.collar, trancheValueUsd: facility.bnplPlan.tranches.find(t => t.seq === line.seq)?.valueUsd,
        appliedTopUpUsd: move.drawAppliedUsd, reserveBeforeUsd: before, reserveAfterUsd: reserve,
        instructionId: facility.settlementInstruction?.instructionId || null, seq: line.seq }) });
    }
  }
  const receipt = buildReceipt({
    subject: subjectFor({ intent, invoice, paymentId, receiptId: newId('rcpt') }),
    steps: baseSteps,
    checks: effectiveDecision.checks,
    verdict: status === 'PAID' ? VERDICT.ALLOW : effectiveDecision.verdict === VERDICT.ALLOW ? VERDICT.UNKNOWN : effectiveDecision.verdict,
    reason: status === 'PAID' ? 'payment executed exactly as authorized' : effectiveDecision.reason,
    network: pi.network,
    mode: pi.mode,
    key: receiptKey(),
  });
  upsertPayment({
    id: paymentId,
    intentId: intent.id,
    invoiceId: invoice.id,
    uid: intent.uid,
    amountPi: intent.amountPi,
    txid: observed.txid || null,
    tenantId: intent.tenantId || DEFAULT_TENANT_ID,
    status,
    verdict: receipt.verdict,
  });
  storeReceipt(receipt, { kind: 'execution', status });
  // Sanad repayment: a settled payment against an installment invoice marks
  // that installment paid; paying the last one closes the promise. The
  // receipt is the proof; nothing else marks anything paid.
  if (status === 'PAID' && receipt.verdict === VERDICT.ALLOW) {
    const paidAt = new Date().toISOString();
    const sanad = (db().sanads || []).find(
      (s) =>
        s.status === 'open' &&
        ((s.installments || []).some((i) => i.invoiceId === invoice.id) || s.repayInvoiceId === invoice.id),
    );
    if (sanad) {
      let touched = false;
      for (const inst of sanad.installments || []) {
        if (inst.invoiceId === invoice.id && inst.status !== 'paid') {
          inst.status = 'paid';
          inst.paidAt = paidAt;
          inst.receiptId = receipt.receiptId;
          touched = true;
          // Early-settlement rebate: paying before the due date earns a
          // credit against future platform fees (recorded, never cash out).
          if (Date.parse(paidAt) < Date.parse(inst.dueDate)) {
            accrueRebateCredit(intent.username, Math.round(inst.amountPi * 0.1 * 100) / 100, 'early-repay', `early:${receipt.receiptId}`);
          }
        }
      }
      if (!sanad.installments?.length && sanad.repayInvoiceId === invoice.id) touched = true;
      const allPaid = (sanad.installments || []).length
        ? sanad.installments.every((i) => i.status === 'paid')
        : touched;
      if (allPaid) {
        sanad.status = 'repaid';
        sanad.repaidAt = paidAt;
        sanad.repaidReceiptId = receipt.receiptId;
        event('sanad.repaid', { sanadId: sanad.id, receiptId: receipt.receiptId, actor: intent.username });
        // Guarantor reward: a staked guarantor whose borrower repaid on time
        // earns a fee credit — guaranteeing pays, it is not only risk.
        const v = sanadView(sanad);
        if (sanad.guarantorUsername && sanad.guarantorStakeStatus === 'paid' && v.onTime) {
          accrueRebateCredit(
            sanad.guarantorUsername,
            Math.round(Number(sanad.guarantorStakePi || 0) * 0.05 * 100) / 100,
            'guarantor-reward',
            `guarantor-reward:${sanad.id}`,
          );
        }
      } else if (touched) {
        event('sanad.installment_paid', { sanadId: sanad.id, receiptId: receipt.receiptId, actor: intent.username });
      }
      if (touched) save();
    }
    // Plan deposit settlement marks the buyer bond paid.
    if (invoice.kind === 'plan-deposit') {
      const bonded = (db().plans || []).find((p) => p.depositInvoiceId === invoice.id);
      if (bonded && bonded.depositStatus === 'pending') {
        bonded.depositStatus = 'paid';
        bonded.depositReceiptId = receipt.receiptId;
        save();
        event('plan.deposit_paid', { planId: bonded.id, receiptId: receipt.receiptId, actor: intent.username });
      }
    }
    // Store installment plans: the same settled receipt marks its installment.
    const plan = (db().plans || []).find(
      (p) => p.status === 'active' && (p.installments || []).some((i) => i.invoiceId === invoice.id),
    );
    if (plan) {
      let planTouched = false;
      for (const inst of plan.installments) {
        if (inst.invoiceId === invoice.id && inst.status !== 'paid') {
          inst.status = 'paid';
          inst.paidAt = paidAt;
          inst.receiptId = receipt.receiptId;
          planTouched = true;
          if (inst.dueDate && Date.parse(paidAt) < Date.parse(inst.dueDate)) {
            accrueRebateCredit(intent.username, Math.round(inst.amountPi * 0.1 * 100) / 100, 'early-plan', `early:${receipt.receiptId}`);
          }
        }
      }
      if (plan.installments.every((i) => i.status === 'paid')) {
        plan.status = 'complete';
        plan.completedAt = paidAt;
        event('plan.completed', { planId: plan.id, receiptId: receipt.receiptId, actor: intent.username });
      } else if (planTouched) {
        event('plan.installment_paid', { planId: plan.id, receiptId: receipt.receiptId, actor: intent.username });
      }
      if (planTouched) save();
    }
    // Guarantor stake settlement arms the guarantor role.
    if (invoice.kind === 'guarantor-stake') {
      const secured = (db().sanads || []).find((s) => s.guarantorStakeInvoiceId === invoice.id);
      if (secured && secured.guarantorStakeStatus === 'pending') {
        secured.guarantorStakeStatus = 'paid';
        save();
        event('sanad.stake_paid', { sanadId: secured.id, receiptId: receipt.receiptId, actor: intent.username });
      }
    }
    // Collateral deposit settlement unlocks acceptance of its sanad.
    if (invoice.kind === 'sanad-collateral') {
      const secured = (db().sanads || []).find((s) => s.collateralInvoiceId === invoice.id);
      if (secured && secured.collateralStatus !== 'paid') {
        secured.collateralStatus = 'paid';
        secured.collateralReceiptId = receipt.receiptId;
        save();
        event('sanad.collateral_paid', { sanadId: secured.id, receiptId: receipt.receiptId, actor: intent.username });
      }
    }
    // Savings circle: a settled contribution marks its slot; a fully paid
    // round completes for its designated recipient.
    const circle = (db().circles || []).find((c) =>
      (c.rounds || []).some((r) => (r.contributions || []).some((x) => x.invoiceId === invoice.id && x.status !== 'paid')),
    );
    if (circle) {
      let circleTouched = false;
      for (const round of circle.rounds || []) {
        for (const contrib of round.contributions || []) {
          if (contrib.invoiceId === invoice.id && contrib.status !== 'paid') {
            contrib.status = 'paid';
            contrib.paidAt = paidAt;
            contrib.receiptId = receipt.receiptId;
            circleTouched = true;
            if ((round.contributions || []).every((x) => x.status === 'paid')) {
              round.status = 'complete';
              round.completedAt = paidAt;
              event('circle.round_complete', { circleId: circle.id, seq: round.seq, recipient: round.recipientUsername, actor: intent.username });
              if (circle.rounds.every((r) => r.status === 'complete')) {
                circle.status = 'complete';
                event('circle.complete', { circleId: circle.id, actor: intent.username });
              }
            }
          }
        }
      }
      if (circleTouched) save();
    }
    // Facility tranches: settlement unlocks the next tranche's invoice.
    if ((invoice.kind === 'facility-tranche' || invoice.kind === 'direct-deal-tranche')) {
      const facility = (db().facilities || []).find((f) => f.id === invoice.facilityId);
      const tranche = facility?.tranches?.find((t) => t.invoiceId === invoice.id);
      if (facility && tranche && tranche.status !== 'paid') {
        tranche.status = 'paid';
        tranche.paidAt = paidAt;
        tranche.receiptId = receipt.receiptId;
        // Apply the collar's reserve movement exactly once, at settlement,
        // and post the seller top-up onto the merchant's settlement
        // instruction (not only into the event log).
        if ((intent.collar || invoice.collar)) {
          const reserveBeforeUsd = collarReserveBeforeUsd ?? String(db().bnplReserveUsd || '0');
          const moved = collarReserveMove || applyReserveMovement({
            reserveUsd: reserveBeforeUsd,
            drawUsd: (intent.collar || invoice.collar).reserveDrawUsd,
            creditUsd: (intent.collar || invoice.collar).reserveCreditUsd,
          });
          db().bnplReserveUsd = moved.reserveUsd;
          let collarEntry = null;
          if (facility.settlementInstruction) {
            const planTranche = (facility.bnplPlan?.tranches || []).find((t) => t.seq === tranche.seq);
            const ledger = applyCollarSettlement({
              instruction: facility.settlementInstruction,
              tranche: { seq: tranche.seq, receiptId: receipt.receiptId, valueUsd: planTranche?.valueUsd ?? null },
              collar: (intent.collar || invoice.collar),
              appliedTopUpUsd: moved.drawAppliedUsd,
              reserveBeforeUsd,
              reserveAfterUsd: moved.reserveUsd,
              at: paidAt,
            });
            collarEntry = ledger.entries.find((entry) => entry.seq === tranche.seq) || null;
            event('bnpl.collar_applied', {
              facilityId: facility.id,
              invoiceId: invoice.id,
              instructionId: facility.settlementInstruction.instructionId,
              seq: tranche.seq,
              sellerPayoutUsd: collarEntry?.sellerPayoutUsd ?? null,
              reserveTopUpUsd: collarEntry?.reserveTopUpUsd ?? null,
              reserveCreditUsd: collarEntry?.reserveCreditUsd ?? null,
              residualUsd: collarEntry?.residualUsd ?? null,
              actor: intent.username,
            });
          }
          event('bnpl.reserve_moved', {
            facilityId: facility.id,
            invoiceId: invoice.id,
            instructionId: facility.settlementInstruction?.instructionId || null,
            drawUsd: moved.drawAppliedUsd,
            residualUsd: moved.residualUsd,
            creditUsd: (intent.collar || invoice.collar).reserveCreditUsd,
            actor: intent.username,
          });
        }
        // Seller-guarantee holdback release: each settled tranche frees
        // its pro-rata share of the holdback to the merchant (pool
        // CREDIT from the customer's Pi payment). Merchant-funded
        // plans skip this — tranches already pay the merchant directly.
        // Capped at the total holdback; released only while guaranteed.
        if (facility.sellerGuarantee?.guaranteed && facility.sellerGuarantee.holdbackUsd !== '0') {
          const planTrancheNow = (facility.bnplPlan?.tranches || []).find((t) => t.seq === tranche.seq);
          const totalValue = facility.bnplValueUsd || planTrancheNow?.valueUsd;
          if (planTrancheNow && totalValue && Number(totalValue) > 0) {
            const shareRaw = (Number(facility.sellerGuarantee.holdbackUsd) * Number(planTrancheNow.valueUsd)) / Number(totalValue);
            const already = Number(facility.sellerGuarantee.holdbackReleasedUsd || 0);
            const capLeft = Math.max(0, Number(facility.sellerGuarantee.holdbackUsd) - already);
            const share = String(Math.min(capLeft, Math.round(shareRaw * 1e6) / 1e6));
            if (Number(share) > 0) {
              recordPoolMovement('CREDIT', share, { facilityId: facility.id, seq: tranche.seq, kind: 'holdback-release' });
              facility.sellerGuarantee.holdbackReleasedUsd = addUsd(String(already), share);
              event('bnpl.holdback_released', { facilityId: facility.id, seq: tranche.seq, releasedUsd: share, totalReleasedUsd: facility.sellerGuarantee.holdbackReleasedUsd });
            }
          }
        }
        // Passive platform revenue on BNPL settlement: the engine fee
        // (merchant-funded) / merchant discount (platform-funded)
        // accrues per settled tranche from the SELLER. Founding
        // partners (slots 1-5) are exempt forever — accruePlatformFee
        // enforces that centrally. Direct deals accrue once at accept
        // (kind 'direct-deal'); tranche accrual here is deduped by
        // receipt, so no double charge.
        {
          const sellerUsername = facility.settlementInstruction?.tenantKey
            ? (db().settlementProfiles || []).find((p) => p.tenantKey === facility.settlementInstruction.tenantKey)?.ownerUsername
            : null;
          const instruction = facility.settlementInstruction;
          if (sellerUsername && instruction && !facility.directDealId) {
            const feeUsd = instruction.fees?.kind === 'ENGINE_FEE' ? instruction.fees.engineFeeUsd : instruction.fees?.merchantDiscountFeeUsd;
            if (feeUsd && feeUsd !== '0' && facility.bnplReferencePriceUsd) {
              const trancheShareUsd = (Number(feeUsd) * Number(tranche.amountPi || 0)) / Math.max(1e-9, Number(facility.totalPi || 1));
              const flatPi = Number(usdToPiAtPrice({ valueUsd: String(Math.round(trancheShareUsd * 1e6) / 1e6), priceUsd: facility.bnplReferencePriceUsd }));
              if (flatPi > 0) {
                accruePlatformFee({ kind: 'bnpl-tranche', receiptId: receipt.receiptId, fromUsername: sellerUsername, grossPi: tranche.amountPi, flatPi });
              }
            }
          }
        }
        // Early settlement is rewarded, never penalized (same terms,
        // plus the standard early-repay fee credit).
        if (tranche.dueDate && Date.parse(paidAt) < Date.parse(tranche.dueDate)) {
          accrueRebateCredit(intent.username, Math.round(tranche.amountPi * 0.1 * 100) / 100, 'early-facility', `early:${receipt.receiptId}`);
        }
        if (facility.tranches.every((t) => t.status === 'paid')) {
          facility.status = 'complete';
          facility.completedAt = paidAt;
          event('facility.completed', { facilityId: facility.id, receiptId: receipt.receiptId, actor: intent.username });
        } else {
          event('facility.tranche_paid', { facilityId: facility.id, seq: tranche.seq, receiptId: receipt.receiptId, actor: intent.username });
        }
        save();
      }
    }
    // Early payoff: one consolidated no-penalty settlement marks every
    // remaining tranche of the facility paid at once.
    if (invoice.kind === 'bnpl-early-payoff') {
      const facility = (db().facilities || []).find((f) => f.id === invoice.facilityId);
      if (facility) {
        let payoffTouched = false;
        for (const { line, move, before } of payoffMovements) {
          db().bnplReserveUsd = move.reserveUsd;
          if (facility.settlementInstruction) applyCollarSettlement({ instruction: facility.settlementInstruction,
            tranche: { seq: line.seq, receiptId: receipt.receiptId, valueUsd: facility.bnplPlan.tranches.find(t => t.seq === line.seq)?.valueUsd },
            collar: line.collar, appliedTopUpUsd: move.drawAppliedUsd, reserveBeforeUsd: before, reserveAfterUsd: move.reserveUsd, at: paidAt });
        }
        for (const t of facility.tranches || []) {
          if (t.status !== 'paid') {
            const line = (intent.payoffLines || []).find(line => line.seq === t.seq);
            if (line) { t.amountPi = line.amountPi; t.collar = line.collar; }
            t.status = 'paid';
            t.paidAt = paidAt;
            t.receiptId = receipt.receiptId;
            payoffTouched = true;
          }
        }
        if (payoffTouched) {
          facility.status = 'complete';
          facility.completedAt = paidAt;
          event('facility.early_payoff', { facilityId: facility.id, receiptId: receipt.receiptId, actor: intent.username });
          save();
        }
      }
    }
    // Platform service fees accrue on settlement (never on charity — donations stay fee-free).
    if (invoice.kind === 'storefront') {
      const item = (db().storeItems || []).find((i) => i.invoiceId === invoice.id);
      if (item) {
        accruePlatformFee({ kind: 'store-commission', invoiceId: invoice.id, receiptId: receipt.receiptId, fromUsername: item.username, grossPi: invoice.amountPi });
        save();
      }
    } else if (invoice.kind === 'plan-installment') {
      const plan = (db().plans || []).find((p) => (p.installments || []).some((i) => i.invoiceId === invoice.id));
      if (plan) {
        accruePlatformFee({ kind: 'plan-commission', invoiceId: invoice.id, receiptId: receipt.receiptId, fromUsername: plan.sellerUsername, grossPi: invoice.amountPi });
        save();
      }
    } else if (invoice.kind === 'platform-fee') {
      let feeTouched = false;
      for (const feeId of invoice.platformFeeIds || []) {
        const fee = (db().platformFees || []).find((f) => f.id === feeId);
        if (fee && fee.status !== 'settled') {
          fee.status = 'settled';
          fee.settledReceiptId = receipt.receiptId;
          feeTouched = true;
        }
      }
      if (feeTouched) {
        save();
        event('platform.fees_settled', { invoiceId: invoice.id, receiptId: receipt.receiptId, actor: intent.username });
      }
    }
  }
  // Notify subscribed endpoints after the evidence is stored, never before.
  emitSafely(intent.tenantId || DEFAULT_TENANT_ID, receipt.verdict === VERDICT.ALLOW ? 'payment.settled' : 'payment.blocked', {
    paymentId,
    invoiceId: invoice?.id || intent.invoiceId,
    amountPi: intent.amountPi,
    receiptId: receipt.receiptId,
    verdict: receipt.verdict,
  });
  return { decision: { ...effectiveDecision, verdict: receipt.verdict }, receipt, observed };
}

async function completePayment(args) {
  return withKeyLock(`invoice:${args.invoice?.id || args.intent?.invoiceId || args.paymentId}`, () =>
    completePaymentInner(args)
  );
}

/* ------------------------------------------------- stuck-payment sweeper
   Self-healing for authorizations whose completion never arrived (app
   killed, network lost, Pi dialog dismissed after approval). Each sweep
   re-runs the normal completion path — which re-verifies against the
   platform before settling anything — for payments stuck beyond
   PI_PAYMENT_STUCK_MS, throttled per record and capped at 5 attempts.
   Sandbox deployments stay off unless PI_PAYMENT_SWEEP_MS is set. */
const PAYMENT_SWEEP_MS = (() => {
  const raw = process.env.PI_PAYMENT_SWEEP_MS;
  if (raw !== undefined && String(raw).trim() !== '') return Number(raw);
  return pi.mode === 'live' ? 60000 : 0;
})();
const PAYMENT_STUCK_MS = Number(process.env.PI_PAYMENT_STUCK_MS || 300000);

async function sweepStuckPayments() {
  await ensureFreshState(0);
  const now = Date.now();
  const candidates = (db().payments || []).filter((p) => {
    if (!['APPROVED', VERDICT.UNKNOWN].includes(p.status)) return false;
    const updated = Date.parse(p.updatedAt || p.createdAt || '');
    if (!Number.isFinite(updated) || now - updated < PAYMENT_STUCK_MS) return false;
    if (p.lastSweepAt && now - Date.parse(p.lastSweepAt) < PAYMENT_SWEEP_MS) return false;
    return true;
  });
  for (const rec of candidates) {
    const attempts = (rec.sweepAttempts || 0) + 1;
    if ((rec.sweepAttempts || 0) >= 5) {
      if (!rec.stuckLogged) {
        upsertPayment({ id: rec.id, stuckLogged: true });
        log('error', 'payment.stuck_final', { paymentId: rec.id, attempts: rec.sweepAttempts, invoiceId: rec.invoiceId });
      }
      continue;
    }
    upsertPayment({ id: rec.id, sweepAttempts: attempts, lastSweepAt: new Date().toISOString() });
    const intent = (db().intents || []).find((i) => i.id === rec.intentId);
    const invoice = (db().invoices || []).find((i) => i.id === rec.invoiceId);
    if (!intent || !invoice) {
      log('warn', 'payment.sweep_no_intent', { paymentId: rec.id, intentId: rec.intentId || null });
      continue;
    }
    try {
      const result = await completePayment({ intent, invoice, paymentId: rec.id, session: { uid: rec.uid } });
      log('info', 'payment.sweep_attempted', { paymentId: rec.id, verdict: result.decision?.verdict || null, attempts });
    } catch (err) {
      log('warn', 'payment.sweep_error', { paymentId: rec.id, message: String(err?.message || err) });
    }
  }
}

/* ------------------------------------------------------------- attack lab */

const ATTACKS = [
  {
    id: 'amount_tamper',
    title: 'Amount rewritten in flight',
    tag: '50 Pi → 100 Pi',
    expected: VERDICT.BLOCK,
    naive: 'A checkout that trusts the wallet callback marks the order PAID for whatever amount came back.',
    explain: 'The server published 50 Pi. The executed amount is compared against that published price, not against anything the browser sent.',
    stage: 'execution',
  },
  {
    id: 'payee_tamper',
    title: 'Payee swapped to an attacker wallet',
    tag: 'funds rerouted',
    expected: VERDICT.BLOCK,
    naive: 'Most stores only check "was there a payment id?" and never compare the destination wallet.',
    explain: 'The receipt proves the destination did not match the app wallet, so completion is refused and the evidence is kept.',
    stage: 'execution',
  },
  {
    id: 'duplicate',
    title: 'Duplicate payment for a settled invoice',
    tag: 'double charge',
    expected: VERDICT.BLOCK,
    naive: 'Retrying a slow request is normal in mobile networks; without a settled-invoice ledger the buyer pays twice.',
    explain: 'The invoice is already settled in the ledger, so a second approval is refused before any wallet opens.',
    stage: 'authorization',
  },
  {
    id: 'replay',
    title: 'Replayed authorization',
    tag: 'stolen intent',
    expected: VERDICT.BLOCK,
    naive: 'A captured intent stays valid forever in a stateless checkout.',
    explain: 'Each intent carries a single-use nonce; reuse is refused and recorded.',
    stage: 'authorization',
  },
  {
    id: 'uncertain',
    title: 'Platform still reports pending',
    tag: 'uncertain result',
    expected: VERDICT.UNKNOWN,
    naive: 'Apps in a hurry print "Payment complete" when the callback fires.',
    explain: 'Pending is not paid. The receipt records UNKNOWN and the order stays open.',
    stage: 'execution',
  },
  {
    id: 'missing_evidence',
    title: 'No transaction id in the result',
    tag: 'incomplete evidence',
    expected: VERDICT.UNKNOWN,
    naive: 'No txid, but the user did press approve, so it is probably fine — it is not fine.',
    explain: 'Without a transaction id there is nothing to prove; settlement is refused.',
    stage: 'execution',
  },
  {
    id: 'verifier_down',
    title: 'Verification service unreachable',
    tag: 'transport failure',
    expected: VERDICT.UNKNOWN,
    naive: 'An exception in the verify call is swallowed and the order ships.',
    explain: 'A failing verifier fails closed. The receipt says UNKNOWN, never ALLOW.',
    stage: 'execution',
  },
];

async function runAttack(id) {
  const attack = ATTACKS.find((a) => a.id === id);
  if (!attack) return null;
  // Pinned to the default tenant: its own invoice, its own wallet, its own
  // evidence. A second merchant's price book is never an attack-lab input.
  const labTenant = defaultTenant();
  const labTenantId = labTenant?.id || DEFAULT_TENANT_ID;
  const labWallet = labTenant?.wallet || db().wallet;
  const labInvoices = openInvoices().filter((i) => i.tenantId === labTenantId);
  const invoice = labInvoices.find((i) => i.id === 'inv_checkout_50') || labInvoices[0];
  if (!invoice) throw new Error('the attack lab needs one open invoice in the default tenant');
  const uid = 'uid_attack_lab';
  const intent = {
    id: newId('int'),
    invoiceId: invoice.id,
    invoiceLabel: invoice.label,
    uid,
    username: 'attack_lab',
    amountPi: invoice.amountPi,
    payee: labWallet,
    nonce: randomBytes(12).toString('hex'),
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(now() + 10 * 60 * 1000).toISOString(),
    network: pi.network,
    mode: 'sandbox',
  };
  const paymentId = newId('pi_pay');
  const clean = { amount: invoice.amountPi, payee: labWallet, txid: 'sbx' + randomBytes(8).toString('hex'), verified: true, status: 'approved', invoiceId: invoice.id };
  const attackerWallet = 'GATTACKER' + randomBytes(20).toString('hex').toUpperCase();

  let decision;
  const steps = [
    {
      kind: 'intent',
      at: intent.issuedAt,
      payload: { intentId: intent.id, invoiceId: invoice.id, amountPi: intent.amountPi, payee: intent.payee, nonce: intent.nonce, lane: 'sandbox' },
    },
  ];

  if (attack.stage === 'authorization') {
    decision = evaluateAuthorization({
      intent,
      invoice,
      paymentId,
      uid,
      appWallet: labWallet,
      usedNonces: attack.id === 'replay' ? { [intent.nonce]: 'prior_intent' } : {},
      settledInvoiceIds: attack.id === 'duplicate' ? [invoice.id] : [],
      seenPaymentIds: [],
      now: now(),
    });
    steps.push({
      kind: 'authorization',
      at: new Date().toISOString(),
      payload: { verdict: decision.verdict, blocking: decision.blocking || 'policy', checks: decision.checks.map((c) => ({ id: c.id, pass: c.pass })) },
    });
    steps.push({
      kind: 'refusal',
      at: new Date().toISOString(),
      payload: { reason: decision.reason, fundsMoved: false, walletOpened: false },
    });
  } else {
    const authz = evaluateAuthorization({
      intent,
      invoice,
      paymentId,
      uid,
      appWallet: labWallet,
      usedNonces: {},
      settledInvoiceIds: [],
      seenPaymentIds: [],
      now: now(),
    });
    steps.push({
      kind: 'authorization',
      at: new Date().toISOString(),
      payload: { verdict: authz.verdict, checks: authz.checks.map((c) => ({ id: c.id, pass: c.pass })) },
    });
    steps.push({
      kind: 'approval',
      at: new Date().toISOString(),
      payload: { paymentId, approvedBy: 'server', transport: 'sandbox' },
    });

    let observed = { ...clean };
    if (attack.id === 'amount_tamper') observed.amount = invoice.amountPi * 2;
    if (attack.id === 'payee_tamper') observed.payee = attackerWallet;
    if (attack.id === 'uncertain') Object.assign(observed, { txid: null, verified: false, status: 'pending' });
    if (attack.id === 'missing_evidence') Object.assign(observed, { txid: null, verified: false });

    if (attack.id === 'verifier_down') {
      steps.push({
        kind: 'verification_unavailable',
        at: new Date().toISOString(),
        payload: { message: 'verification transport error (injected)', rule: 'UNKNOWN != success' },
      });
      decision = {
        verdict: VERDICT.UNKNOWN,
        reason: 'verification service unavailable — settlement is not confirmed',
        checks: [{ id: 'transport', label: 'Platform reachable for verification', pass: false, detail: 'transport error' }],
      };
    } else {
      decision = verifyExecution({ intent, invoice, observed, appWallet: labWallet });
      steps.push({
        kind: 'execution',
        at: new Date().toISOString(),
        payload: {
          verdict: decision.verdict,
          observed: { amountPi: observed.amount ?? null, payee: observed.payee, txid: observed.txid, verified: !!observed.verified, status: observed.status },
        },
      });
      steps.push({
        kind: 'refusal',
        at: new Date().toISOString(),
        payload: { reason: decision.reason, completed: false, fundsOutcome: 'held', walletOpened: true },
      });
    }
  }

  const receipt = buildReceipt({
    subject: {
      receiptId: newId('rcpt'),
      intentId: intent.id,
      invoiceId: invoice.id,
      invoiceLabel: invoice.label,
      paymentId,
      tenantId: labTenantId,
      uid,
      username: 'attack_lab',
      amountPi: invoice.amountPi,
      payee: labWallet,
      network: pi.network,
      mode: 'sandbox',
    },
    steps,
    checks: decision.checks,
    verdict: decision.verdict,
    reason: decision.reason,
    network: pi.network,
    mode: 'sandbox',
    key: receiptKey(),
  });
  storeReceipt(receipt, { kind: 'attack', attack: attack.id, status: decision.verdict });

  return {
    id: attack.id,
    title: attack.title,
    tag: attack.tag,
    expected: attack.expected,
    naive: attack.naive,
    explain: attack.explain,
    stage: attack.stage,
    verdict: decision.verdict,
    reason: decision.reason,
    checks: decision.checks,
    receipt,
    lane: 'sandbox',
    fundsMoved: false,
  };
}

/* ------------------------------------------------------------- rate limits */

// A coarse fixed-window guard, not a DDoS defence: it bounds how many ledger and
// receipt writes one caller can cause before anything else runs. Two keys are
// checked — the session uid (one account cannot flood through many connections)
// and the client IP (many anonymous calls cannot either). A refused request is
// answered before its body is read and before any handler runs, so it writes
// nothing: no receipt, no intent, no event.
const RATE_WINDOW_MS = 60_000;
// X-Forwarded-For is only trustworthy when a proxy in front of this process sets
// it; otherwise anyone can mint a fresh IP per request.
const TRUST_PROXY = String(process.env.PI_TRUST_PROXY || '').trim() === '1';

// Webhook retry clock. A delivery that failed is retried by the server itself, on
// the backoff recorded in webhooks.mjs, without anyone calling /test. 0 disables
// the loop (useful for a single-shot worker or a test that wants the manual path).
const WEBHOOK_DISPATCH_MS = (() => {
  const raw = process.env.PI_WEBHOOK_DISPATCH_MS;
  if (raw === undefined || raw === '') return 1_500;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : 1_500;
})();
let webhookDispatcher = null;

const RATE_DEFAULTS = {
  attack: { ip: 40, session: 15 }, // POST /api/attack/:id — one receipt per call
  money: { ip: 120, session: 30 }, // intents, authorize, complete, resume
  write: { ip: 40, session: 20 }, // publishing or retiring a price, claiming a store
  session: { ip: 30, session: 0 }, // POST /api/session — a verified identity costs a platform call
  read: { ip: 1200, session: 0 }, // everything else
};

function readRateOverrides(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    console.warn('RATE: PI_RATE_LIMITS is not valid JSON — the default budgets are in force');
    return {};
  }
}

const RATE_OVERRIDES = readRateOverrides(process.env.PI_RATE_LIMITS);
const RATE_LIMITS = Object.fromEntries(
  Object.entries(RATE_DEFAULTS).map(([kind, def]) => {
    const override = RATE_OVERRIDES[kind] || {};
    const pick = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : fallback);
    return [kind, { ip: pick(override.ip, def.ip), session: pick(override.session, def.session) }];
  })
);

// Shared (Postgres-backed) rate limiting: every instance counts against the
// same buckets, so the budget is fleet-wide. Needs PI_STORE=postgres.
const RATE_SHARED_REQUESTED = String(process.env.PI_RATE_SHARED || '').trim() === '1';
const RATE_SHARED = RATE_SHARED_REQUESTED && STORE_BACKEND === 'postgres';
if (RATE_SHARED_REQUESTED && !RATE_SHARED) {
  console.warn('RATE: PI_RATE_SHARED needs PI_STORE=postgres — using the in-memory limiter');
}

const rateBuckets = new Map();
let rateSweepAt = 0;

const rateKey = (kind, scope, id) => `${kind}|${scope}|${id}`;

function rateHit(key, limit, at) {
  if (!limit) return null;
  let bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= at) {
    bucket = { count: 0, resetAt: at + RATE_WINDOW_MS };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= limit) return null;
  return Math.max(1, Math.ceil((bucket.resetAt - at) / 1000));
}

function sweepRate(at) {
  if (at < rateSweepAt) return;
  rateSweepAt = at + 5000;
  for (const [key, bucket] of rateBuckets) if (bucket.resetAt <= at) rateBuckets.delete(key);
  // A hard cap keeps an IP-spoofing flood from growing memory without bound.
  while (rateBuckets.size > 20000) rateBuckets.delete(rateBuckets.keys().next().value);
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const first = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (first) return first;
  }
  return req.socket.remoteAddress || 'unknown';
}

function rateKind(method, pathname) {
  if (pathname.startsWith('/api/attack/')) return 'attack';
  if (pathname === '/api/session') return method === 'GET' ? 'read' : 'session';
  if (pathname === '/api/intents' || pathname.startsWith('/api/payments/')) return 'money';
  if (pathname.startsWith('/api/x402/')) return method === 'GET' ? 'read' : 'money';
  // Assurance authorize/execute/settle move money like /api/payments/* do;
  // reads and proof verification stay in the read bucket, proof building
  // (a signature operation) is a write.
  if (pathname === '/api/proof/build') return method === 'GET' ? 'read' : 'write';
  if (pathname === '/api/partners/widget/register') return method === 'GET' ? 'read' : 'write';
  if (pathname.startsWith('/api/assurance')) {
    if (method === 'GET' || pathname === '/api/assurance/verify') return 'read';
    return 'money';
  }
  if (pathname === '/api/merchant/claim') return 'write';
  if (pathname === '/api/invoices' || pathname.startsWith('/api/invoices/')) return method === 'GET' ? 'read' : 'write';
  return 'read';
}

/** Answers 429 (and writes nothing) when a bucket is exhausted. Returns true when handled. */
async function limitRequest(req, res, session, pathname) {
  const at = now();
  if (!RATE_SHARED) sweepRate(at);
  const kind = rateKind(req.method, pathname);
  const limits = RATE_LIMITS[kind];
  let ipRetry;
  let sessionRetry;
  if (RATE_SHARED) {
    try {
      ipRetry = await rateLimitHit(rateKey(kind, 'ip', clientIp(req)), limits.ip, RATE_WINDOW_MS, at);
      sessionRetry = session ? await rateLimitHit(rateKey(kind, 'uid', session.uid), limits.session, RATE_WINDOW_MS, at) : null;
    } catch (err) {
      log('error', 'ratelimit.unavailable', { message: String(err?.message || err) });
      json(res, 503, { error: 'rate limiter unavailable', code: 'RATE_LIMIT_UNAVAILABLE' });
      return true;
    }
  } else {
    ipRetry = rateHit(rateKey(kind, 'ip', clientIp(req)), limits.ip, at);
    sessionRetry = session ? rateHit(rateKey(kind, 'uid', session.uid), limits.session, at) : null;
  }
  const retryAfter = Math.max(ipRetry || 0, sessionRetry || 0);
  if (!retryAfter) return false;
  json(
    res,
    429,
    {
      error: 'too many requests — this endpoint is rate limited',
      code: 'RATE_LIMITED',
      scope: sessionRetry ? 'session' : 'ip',
      bucket: kind,
      retryAfter,
    },
    { 'Retry-After': String(retryAfter) }
  );
  return true;
}

/* ------------------------------------------------------------------ helpers */

function json(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  const send = () => {
    if (res.writableEnded) return;
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    });
    res.end(payload);
  };

  // Postgres writes are queued: never return a success before they commit.
  if (STORE_BACKEND !== 'postgres') {
    send();
    return;
  }
  if (res._cgQueued) return;
  res._cgQueued = true;
  flushStorage().then(send, (err) => {
    if (err?.code === 'STATE_CONFLICT') {
      // Active-active optimistic concurrency: another instance wrote first.
      // Fail this one request loudly; the in-memory state was already reloaded.
      log('warn', 'storage.conflict', { message: String(err?.message || err) });
      if (!res.writableEnded) {
        res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: 'state conflict — retry the request', code: 'STATE_CONFLICT' }));
      }
      return;
    }
    log('error', 'storage.flush_failed', { message: String(err?.message || err) });
    if (!res.writableEnded) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'storage unavailable', code: 'STORAGE_UNAVAILABLE' }));
    }
    // Memory and the database may have diverged: stop instead of serving lies.
    setTimeout(() => process.exit(1), 20);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let rejected = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (rejected) return;
      size += chunk.length;
      if (size > 512 * 1024) {
        rejected = true;
        chunks.length = 0;
        reject(Object.assign(new Error('payload too large'), { status: 413 }));
        // Drain instead of destroying the socket: the caller still has to send
        // its 413, and a reset would look like a network failure to the client.
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (rejected) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function maskUid(uid) {
  if (!uid) return 'anon';
  return String(uid).length <= 12 ? String(uid) : `${String(uid).slice(0, 8)}…${String(uid).slice(-4)}`;
}

/* ------------------------------------------------------------------- routes */

const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const regex = new RegExp(
    '^' +
      pattern.replace(/:[A-Za-z0-9_]+/g, (m) => {
        keys.push(m.slice(1));
        return '([^/]+)';
      }) +
      '$'
  );
  routes.push({ method, regex, keys, handler });
};

const publicConfig = () => ({
  name: 'CoreGuard Pi Verify',
  version: VERSION,
  mode: pi.mode,
  network: pi.network,
  lane: LANE.current,
  lanes: { ...LANE },
  laneGuard: LANE.guard,
  wallet: db().wallet,
  // Pi OAuth client_id is public by design (no secret) — enables the
  // Pi.signIn() flow in Pi Browser and ordinary browsers alike.
  oauthClientId: process.env.PI_OAUTH_CLIENT_ID || null,
  // Pi Ads (exclusive network): enabled per-deployment via env; the
  // frontend hides every ad surface unless this is true.
  adsEnabled: process.env.PI_ADS_ENABLED === '1',
  // ML-DSA-65 public key for receipt PQ attestations (public by design):
  // verifiers pin this to check receipt.pqAttestation out of band.
  pqReceiptPublicKeyHex: PQ_RECEIPT_MODE === 'off' ? null : pqReceiptPublicKeys().mldsaPublicKeyHex,
  sdkVersions: { client: '2.0', platform: 'v2' },
  capabilities: {
    piAuth: pi.mode === 'live' ? 'LIVE' : 'SANDBOX',
    piPayments: pi.mode === 'live' ? 'LIVE' : 'SANDBOX',
    receipts: 'BUILT',
    replayProtection: 'BUILT',
    retrySafety: 'BUILT',
    attackLab: 'BUILT',
    piNetHosting: 'BUILT',
    piNetSubdomain: PINET.subdomain ? 'DECLARED' : 'PLAN_ONLY',
    mainnet: LANE.current === 'mainnet' && pi.mode === 'live' ? 'LIVE' : 'PLAN_ONLY',
    piar1: PIAR1_ENABLED ? 'ENABLED' : 'DISABLED',
    x402: X402_ENABLED ? 'ENABLED' : 'DISABLED',
    a2uPayouts: A2U_ENABLED ? 'ENABLED' : 'DISABLED',
    horizonReadback: HORIZON_VERIFY_ENABLED ? 'ENABLED' : 'DISABLED',
  },
  piar1: piar1Info(),
  x402: {
    enabled: X402_ENABLED,
    version: 2,
    schemes: ['exact', 'upto'],
    settlement: pi.mode === 'sandbox' ? 'SANDBOX_ONLY' : 'PLATFORM_TXID_VERIFIED',
  },
  a2u: {
    enabled: A2U_ENABLED,
    maxPerPayment: A2U_MAX_PER_PAYMENT,
    maxPerDay: A2U_MAX_PER_DAY,
    operator: 'store owner only',
  },
  anchorWitness: { configured: !!ANCHOR_WITNESS_URL },
  rateLimits: { windowSeconds: RATE_WINDOW_MS / 1000, trustProxy: TRUST_PROXY, shared: RATE_SHARED, buckets: RATE_LIMITS },
  storage: {
    backend: STORE_BACKEND,
    evidenceFormat: EVIDENCE_FORMAT,
    lease: STORE_BACKEND === 'json' ? 'pid-lock' : MULTIINSTANCE_ACTIVE_ACTIVE ? 'optimistic-concurrency' : 'leadership-lease',
    multiInstance: STORE_BACKEND === 'json' ? 'SINGLE_PROCESS' : MULTIINSTANCE_ACTIVE_ACTIVE ? 'ACTIVE_ACTIVE_OPTIMISTIC' : 'ACTIVE_PASSIVE',
  },
  pinet: {
    subdomain: PINET.subdomain || null,
    appDomain: PINET.appDomain || null,
    url: PINET.subdomain ? `https://${PINET.subdomain}.pinet.com` : null,
    validationKeyConfigured: !!PINET.validationKey,
    hosting: PINET.validationKey ? 'READY' : 'NEEDS_VALIDATION_KEY',
    registration: PINET.subdomain ? 'DECLARED_IN_PORTAL' : 'PENDING_DEVELOPER_PORTAL',
    rule: 'Non-Pioneers may browse; Pi SDK actions are only available inside Pi Browser.',
  },
});

route('GET', '/api/pinet', async (req, res) =>
  json(res, 200, {
    ...publicConfig().pinet,
    validationKeyUrl: '/validation-key.txt',
    ecosystemListingRequired: true,
    steps: [
      'Register the app in the Developer Portal inside Pi Browser (testnet first).',
      'Complete Checklist → Validate Domain Ownership: serve the key at /validation-key.txt.',
      'Register a PiNet subdomain on the app checklist (subdomain of the verified domain).',
      'List the app in the Ecosystem so the PiNet URL is eligible.',
    ],
  })
);

route('GET', '/api/health', async (req, res) => {
  const lease = leaseInfo();
  json(res, 200, {
    ok: true,
    mode: pi.mode,
    network: pi.network,
    lane: LANE.current,
    uptime: process.uptime(),
    version: VERSION,
    storage: {
      backend: STORE_BACKEND,
      lease: lease ? { owner: lease.owner, expiresInMs: Math.max(0, lease.expiresAt - Date.now()) } : null,
    },
    evidence: { format: EVIDENCE_FORMAT, receipts: allReceipts().length },
    // How the audit trail reaches the disk, so an operator can see whether the
    // payment path is fsyncing per event or batching (see server/audit.mjs).
    audit: { ...auditMode(), stats: auditStats() },
    piar1: PIAR1_ENABLED ? 'ENABLED' : 'DISABLED',
  });
});

// The public half of the issuer key. With it, a receipt can be checked offline by
// anyone — no account, no call back to this server, no shared secret. During a
// rotation the previous keys stay listed so old receipts keep verifying.
route('GET', '/api/issuer-key', async (req, res) => {
  const current = keypair('issuer');
  const history = issuerKeyHistory();
  json(res, 200, {
    alg: 'ed25519',
    publicKey: current.publicKey,
    publicKeyHex: current.publicKeyHex,
    format: 'base64 SPKI (DER)',
    provider: current.provider || current.source,
    history: history.map((key) => ({ kid: keyId(key.hex), publicKey: key.spki, publicKeyHex: key.hex })),
    kid: keyId(current.publicKeyHex),
    fingerprint: createHmac('sha256', 'coreguard-issuer').update(current.publicKey).digest('hex').slice(0, 32),
    usage: 'verify(null, utf8(`cg-pi-receipt/2|${chainHead}|${verdict}`), publicKey, seal.value)',
    receiptSchema: 'cg-pi-receipt/2',
    hmac: {
      scheme: 'per-issuer-key',
      derivation: 'HMAC-SHA256(root, "cg-pi-receipt/2:issuer-hmac:" + issuerPublicKeyHex)',
      published: false,
    },
    keys: issuerKeyHistory().map((key) => ({ kid: keyId(key.hex), publicKeyHex: key.hex, retiredAt: key.retiredAt || null })),
    rotation: 'set PI_ISSUER_PUBLIC_KEYS to the previous public keys when rotating',
  });
});

route('GET', '/api/config', async (req, res) => json(res, 200, publicConfig()));

route('GET', '/api/openapi.json', async (req, res) => json(res, 200, OPENAPI_SPEC));

// PIAR/1 is the portable authorization layer in `piar1/`. These endpoints are
// additive: the existing receipt API above is untouched. The verify endpoint is
// pure — it never touches the store, the network or the Pi platform.
route('GET', '/api/piar1', async (req, res) => json(res, 200, piar1Info()));

route('POST', '/api/piar1/verify', async (req, res, ctx) => {
  const body = ctx.body || {};
  if (!PIAR1_ENABLED) {
    return json(res, 503, {
      error: 'PIAR/1 is disabled on this deployment',
      code: 'PIAR1_DISABLED',
      hint: 'set PI_PIAR1=1 to enable pre-payment authorization receipts',
    });
  }
  const receipt = body.receipt;
  const intent = body.intent || receipt?.binding?.intent || null;
  if (!receipt || typeof receipt !== 'object' || !intent || typeof intent !== 'object') {
    return json(res, 400, {
      error: 'receipt and the exact intent it binds are required',
      code: 'MALFORMED_INPUT',
      rule: 'a receipt is not verifiable without the intent it was issued for',
    });
  }
  const result = verifyAuthorizationReceipt({
    receipt,
    intent,
    expectedPolicy: body.expectedPolicy,
  });
  json(res, 200, {
    ...result,
    schema: 'PIAR/1',
    executionProof: 'NOT_INCLUDED',
    note: 'PASS proves authorization for this exact intent, never that the payment executed.',
  });
});

// x402/2 Pi payment leg. Additive and off by default. The payment payload is a
// PIAR/1 authorization, so a facilitator can verify it offline; settlement in
// this server is sandbox-only and labelled, never a mainnet transfer.
route('GET', '/api/x402', async (req, res) =>
  json(res, 200, {
    enabled: X402_ENABLED,
    version: 2,
    network: pi.network,
    asset: 'PI',
    schemes: ['exact', 'upto'],
    settlement: pi.mode === 'sandbox' ? 'SANDBOX_ONLY' : 'PLATFORM_TXID_VERIFIED',
    payer: 'null until settlement (a Pi payer is known only to the Pi Platform)',
    scope: 'per invoice',
    payTo: 'the wallet of the invoice\'s tenant, resolved per challenge — never one global address',
    note: 'A settlement response is not on-chain evidence. executionProof: NOT_INCLUDED.',
  })
);

route('GET', '/api/x402/requirements/:invoiceId', async (req, res, ctx) => {
  if (!X402_ENABLED) return json(res, 503, { error: 'x402 is disabled on this deployment', code: 'X402_DISABLED', hint: 'set PI_X402=1' });
  const url = new URL(req.url, 'http://localhost');
  const asked = String(req.headers['x-tenant'] || url.searchParams.get('tenant') || '').trim();
  const tenant = asked ? tenantByAny(asked) : defaultTenant();
  if (!tenant) return json(res, 404, { error: 'tenant not found' });
  const invoice = openInvoices().find((i) => i.id === ctx.params.invoiceId && i.tenantId === tenant.id);
  if (!invoice) return json(res, 404, { error: 'invoice not found or retired' });
  const requirements = createPaymentRequirements({
    scheme: 'exact',
    network: pi.network,
    // The amount is the server-side price, never client supplied.
    amount: piToStroops(String(invoice.amountPi)),
    // The payee is the invoice's own tenant wallet: paying tenant B's invoice must
    // never route funds to whichever wallet happens to be the store default.
    payTo: (tenantById(invoice.tenantId) || tenant).wallet || db().wallet,
    maxTimeoutSeconds: 300,
  });
  const challenge = createChallenge({
    resource: {
      url: `http://${req.headers.host || 'localhost'}/api/x402/requirements/${encodeURIComponent(invoice.id)}`,
      description: invoice.label,
      mimeType: 'application/json',
    },
    accepts: [requirements],
  });
  json(res, 402, challenge, { 'PAYMENT-REQUIRED': encodePaymentRequired(challenge) });
});

route('POST', '/api/x402/verify', async (req, res, ctx) => {
  if (!X402_ENABLED) return json(res, 503, { error: 'x402 is disabled on this deployment', code: 'X402_DISABLED' });
  const body = ctx.body || {};
  if (!body.paymentPayload || !body.paymentRequirements) {
    return json(res, 400, { error: 'paymentPayload and paymentRequirements are required', code: 'MALFORMED_INPUT' });
  }
  const result = getX402Facilitator().verify({ paymentPayload: body.paymentPayload, paymentRequirements: body.paymentRequirements });
  json(res, 200, { ...result, executionProof: 'NOT_INCLUDED' });
});

/* x402 live settlement: one ledger transaction settles exactly one request. */
function x402UsedTxids() {
  const state = db();
  if (!state.x402UsedTxids || typeof state.x402UsedTxids !== 'object') state.x402UsedTxids = {};
  return state.x402UsedTxids;
}

route('POST', '/api/x402/settle', async (req, res, ctx) => {
  if (!X402_ENABLED) return json(res, 503, { error: 'x402 is disabled on this deployment', code: 'X402_DISABLED' });
  if (pi.mode !== 'sandbox') {
    const body = ctx.body || {};
    if (!body.paymentPayload || !body.paymentRequirements) {
      return json(res, 400, { error: 'paymentPayload and paymentRequirements are required', code: 'MALFORMED_INPUT' });
    }
    if (typeof body.txid !== 'string' || !body.txid) {
      return json(res, 400, {
        error: 'txid required: pay through Pi Browser, then settle with the transaction id',
        code: 'X402_TXID_REQUIRED',
      });
    }
    const checked = getX402Facilitator().verify({ paymentPayload: body.paymentPayload, paymentRequirements: body.paymentRequirements });
    if (!checked.isValid) {
      return json(res, 402, { success: false, errorReason: checked.invalidReason, payer: null, transaction: '', network: checked.network ?? null });
    }
    const live = await verifyLiveSettlement({ txid: body.txid, requirements: body.paymentRequirements, horizonVerifier });
    if (!live.ok) {
      return json(res, 402, { success: false, errorReason: live.code, payer: null, transaction: '', network: checked.network ?? body.paymentRequirements?.network ?? null });
    }
    const txKey = body.txid.toLowerCase();
    const used = x402UsedTxids();
    if (used[txKey]) {
      return json(res, 409, { success: false, errorReason: 'duplicate_settlement', payer: null, transaction: '', network: checked.network ?? null });
    }
    used[txKey] = { at: new Date().toISOString(), resource: String(body.paymentRequirements?.resource || '').slice(0, 300) };
    const settlement = {
      success: true,
      errorReason: null,
      payer: live.payer,
      transaction: txKey,
      network: checked.network ?? body.paymentRequirements?.network ?? null,
      settlementMode: 'PLATFORM_TX_VERIFIED',
      executionProof: 'HORIZON_TX',
    };
    event('x402.live_settled', { transaction: settlement.transaction, network: settlement.network });
    return json(res, 200, settlement, { 'PAYMENT-RESPONSE': encodePaymentResponse(settlement) });
  }
  const body = ctx.body || {};
  if (!body.paymentPayload || !body.paymentRequirements) {
    return json(res, 400, { error: 'paymentPayload and paymentRequirements are required', code: 'MALFORMED_INPUT' });
  }
  const settlement = await getX402Facilitator().settle({ paymentPayload: body.paymentPayload, paymentRequirements: body.paymentRequirements });
  if (settlement.success) {
    const paidTenant = tenants().find((t) => t.wallet === body.paymentRequirements?.payTo) || defaultTenant();
    event('x402.settled', {
      tenantId: paidTenant?.id || DEFAULT_TENANT_ID,
      transaction: settlement.transaction,
      network: settlement.network,
    });
  }
  json(res, settlement.success ? 200 : 402, settlement, {
    'PAYMENT-RESPONSE': encodePaymentResponse(settlement),
  });
});

// Batch settlement: validate everything first (one invalid item refuses the
// batch and settles nothing), then settle sequentially. Sandbox-only here,
// same honesty rule as the single settle route.
route('POST', '/api/x402/settle-batch', async (req, res, ctx) => {
  if (!X402_ENABLED) return json(res, 503, { error: 'x402 is disabled on this deployment', code: 'X402_DISABLED' });
  if (pi.mode !== 'sandbox') {
    const items = ctx.body?.items;
    if (!Array.isArray(items) || items.length === 0) {
      return json(res, 400, { error: 'items must be a non-empty array', code: 'MALFORMED_INPUT' });
    }
    const results = [];
    const seenTxids = new Set();
    let allOk = true;
    for (const item of items) {
      const network = item?.paymentRequirements?.network ?? null;
      if (!item?.paymentPayload || !item?.paymentRequirements || typeof item.txid !== 'string' || !item.txid) {
        allOk = false;
        results.push({ success: false, errorReason: 'MALFORMED_INPUT', payer: null, transaction: '', network });
        continue;
      }
      const txidKey = item.txid.toLowerCase();
      if (seenTxids.has(txidKey) || x402UsedTxids()[txidKey]) {
        allOk = false;
        results.push({ success: false, errorReason: 'duplicate_settlement', payer: null, transaction: '', network });
        continue;
      }
      seenTxids.add(txidKey);
      const checked = getX402Facilitator().verify({ paymentPayload: item.paymentPayload, paymentRequirements: item.paymentRequirements });
      if (!checked.isValid) {
        allOk = false;
        results.push({ success: false, errorReason: checked.invalidReason, payer: null, transaction: '', network: checked.network ?? network });
        continue;
      }
      const live = await verifyLiveSettlement({ txid: item.txid, requirements: item.paymentRequirements, horizonVerifier });
      if (!live.ok) {
        allOk = false;
        results.push({ success: false, errorReason: live.code, payer: null, transaction: '', network: checked.network ?? network });
        continue;
      }
      results.push({ success: true, errorReason: null, payer: live.payer, transaction: txidKey, network: checked.network ?? network });
    }
    const batchLive = {
      success: allOk,
      errorReason: allOk ? null : (results.find((r) => !r.success)?.errorReason ?? 'settlement_failed'),
      settledCount: allOk ? results.length : 0,
      results,
    };
    if (allOk) {
      const used = x402UsedTxids();
      for (const r of results) used[r.transaction] = { at: new Date().toISOString(), batch: true };
      event('x402.batch_live_settled', { count: results.length });
    }
    return json(res, allOk ? 200 : 402, batchLive, { 'PAYMENT-RESPONSE': encodePaymentResponse(batchLive) });
  }
  const items = ctx.body?.items;
  if (!Array.isArray(items) || items.length === 0) {
    return json(res, 400, { error: 'items must be a non-empty array', code: 'MALFORMED_INPUT' });
  }
  const batch = await getX402Facilitator().settleBatch({ items });
  if (batch.success) {
    event('x402.batch_settled', { count: batch.settledCount });
  }
  json(res, batch.success ? 200 : 402, batch, {
    'PAYMENT-RESPONSE': encodePaymentResponse(batch),
  });
});

route('POST', '/api/session', async (req, res, ctx) => {
  const body = ctx.body || {};
  let user;
  try {
    if (pi.mode === 'live') {
      if (!body.accessToken) return json(res, 400, { error: 'accessToken required' });
      user = await pi.verifyUser(body.accessToken);
    } else {
      user = await pi.verifyUser(body.accessToken || 'sandbox.pioneer');
    }
  } catch (err) {
    return json(res, 401, { error: 'Pi identity could not be verified', detail: String(err.message || err) });
  }
  event('session.verified', { uid: user.uid });
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const overHttps = forwarded === 'https' || req.socket.encrypted;
  // Pi Browser embeds apps in its own shell/iframe context: a SameSite=Strict
  // cookie is dropped there, so sign-in appears to work and the first payment
  // then fails with "Pi session required". Over HTTPS the cookie must be
  // SameSite=None; Secure to survive the embedded context. The CSRF origin
  // guard above remains the explicit cross-site defense, and cookie writes
  // still require this origin. Plain-HTTP local dev keeps Strict.
  const sameSite = overHttps ? 'SameSite=None; Secure;' : 'SameSite=Strict;';
  const cookie = `${SESSION_COOKIE}=${encodeURIComponent(issueSession(user))}; Path=/; HttpOnly; ${sameSite} Max-Age=${SESSION_TTL / 1000}`;
  json(res, 200, { user, mode: pi.mode, network: pi.network }, { 'Set-Cookie': cookie });
});

route('DELETE', '/api/session', async (req, res) => {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const overHttps = forwarded === 'https' || req.socket.encrypted;
  const sameSite = overHttps ? 'SameSite=None; Secure;' : 'SameSite=Strict;';
  return json(res, 200, { ok: true }, { 'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; ${sameSite} Max-Age=0` });
});

route('GET', '/api/me', async (req, res, ctx) =>
  json(res, 200, { user: ctx.session || null, mode: pi.mode, network: pi.network, wallet: db().wallet })
);

route('GET', '/api/invoices', async (req, res, ctx) => {
  // Public to read. `?tenant=` (or X-Tenant) narrows the price book to one
  // merchant; no tenant means the whole store, which is what the demo shows.
  const tenant = requestedTenant(req, ctx);
  const list = tenant ? openInvoices().filter((i) => i.tenantId === tenant.id) : openInvoices();
  json(res, 200, {
    tenant: tenant ? publicTenant(tenant) : null,
    // `settled` lets the checkout retire a paid invoice instead of walking the
    // Pioneer into a duplicate-payment BLOCK.
    invoices: list.map((i) => ({
      id: i.id,
      label: i.label,
      memo: i.memo,
      amountPi: i.amountPi,
      kind: i.kind,
      tenantId: i.tenantId,
      settled: settledInvoiceIds().includes(i.id),
    })),
  });
});

route('POST', '/api/invoices', async (req, res, ctx) => {
  // A price book entry is a claim about what this store charges. Only its owner
  // may write one; reading stays public so PiNet visitors can browse. ownerOnly
  // answers 401 anonymous and 403 for a signed-in non-owner.
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const body = ctx.body || {};
  const amount = Number(body.amountPi);
  const label = String(body.label || '').trim();
  if (!label || !Number.isFinite(amount) || amount <= 0 || amount > 10000) {
    return json(res, 400, { error: 'label and a positive amountPi (<= 10000) are required' });
  }
  if (Math.round(amount * 100) / 100 <= 0) {
    return json(res, 400, { error: 'amountPi must be at least 0.01 Pi', code: 'AMOUNT_TOO_SMALL' });
  }
  const invoice = {
    id: newId('inv'),
    label: label.slice(0, 120),
    memo: String(body.memo || label).slice(0, 120),
    amountPi: Math.round(amount * 100) / 100,
    kind: 'custom',
    active: true,
    tenantId: tenant.id,
    createdBy: ctx.session.uid,
    createdAt: new Date().toISOString(),
  };
  db().invoices.unshift(invoice);
  save();
  event('invoice.created', {
    invoiceId: invoice.id,
    amountPi: invoice.amountPi,
    tenantId: tenant.id,
    actor: ctx.session.username,
  });
  json(res, 201, { invoice });
});

/* --------------------------------------------------------- platform service fees
   CoreGuard earns service fees in Pi — never interest on loans it does not
   make. Store and plan sales accrue a commission on settlement; sanad
   issuance accrues a small flat fee on acceptance. Accruals are ledger
   entries; they become cash only when the debtor pays the settlement
   invoice the operator issues from them (see /api/platform/settle).
   Charity donations are deliberately fee-free. */

const PLATFORM_FEE_PERCENT = () => {
  const v = Number(process.env.PI_PLATFORM_FEE_PERCENT ?? 5);
  return Number.isFinite(v) ? Math.min(20, Math.max(0, v)) : 5;
};
const SANAD_ISSUE_FEE_PI = () => {
  const v = Number(process.env.PI_SANAD_ISSUE_FEE_PI ?? 0.1);
  return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : 0.1;
};

/** Early-settlement and guarantor-reward credits: recorded Pi amounts that
 *  offset future platform fees at settlement time. Never cash out. */
function accrueRebateCredit(username, amountPi, source, dedupeKey) {
  if (!(amountPi > 0) || !username) return null;
  db().rebateCredits ??= [];
  if (db().rebateCredits.some((c) => c.dedupeKey === dedupeKey)) return null;
  const credit = {
    id: newId('rebate'),
    username,
    amountPi: Math.round(amountPi * 100) / 100,
    appliedPi: 0,
    source,
    dedupeKey,
    usedByFeeInvoiceId: null,
    createdAt: new Date().toISOString(),
  };
  db().rebateCredits.unshift(credit);
  return credit;
}

/** Founding partners (slots 1..5) pay zero platform fees — forever. */
function isFoundingUsername(username) {
  const key = String(username || '').toLowerCase().replace(/^sandbox_/, '');
  return (db().settlementProfiles || []).some(
    (p) => p.partnerTier === 'FOUNDING' && String(p.ownerUsername || '').toLowerCase().replace(/^sandbox_/, '') === key,
  );
}

function accruePlatformFee({ kind, invoiceId = null, receiptId = null, dedupeKey, fromUsername, grossPi, flatPi = null }) {
  if (isFoundingUsername(fromUsername)) return null;
  db().platformFees ??= [];
  const key = dedupeKey || (receiptId ? `receipt:${receiptId}` : null);
  if (!key || db().platformFees.some((f) => f.dedupeKey === key)) return null;
  const percent = PLATFORM_FEE_PERCENT();
  const feePi = flatPi !== null ? Math.round(flatPi * 100) / 100 : Math.round(Number(grossPi || 0) * (percent / 100) * 100) / 100;
  if (!(feePi > 0)) return null;
  const fee = {
    id: newId('fee'),
    kind,
    dedupeKey: key,
    invoiceId,
    receiptId,
    fromUsername: fromUsername || 'unknown',
    grossPi: Math.round(Number(grossPi || 0) * 100) / 100,
    feePi,
    feePercent: flatPi !== null ? 0 : percent,
    status: 'accrued',
    feeInvoiceId: null,
    settledReceiptId: null,
    createdAt: new Date().toISOString(),
  };
  db().platformFees.unshift(fee);
  return fee;
}

route('GET', '/api/platform/revenue', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  if (!tenantOwner(ctx.session, defaultTenant())) {
    return json(res, 403, { error: 'platform revenue is visible to the store owner only', code: 'PLATFORM_REVENUE_FORBIDDEN' });
  }
  const fees = db().platformFees || [];
  const byKind = {};
  let accruedPi = 0;
  let settledPi = 0;
  for (const f of fees) {
    byKind[f.kind] ??= { accruedPi: 0, settledPi: 0, count: 0 };
    byKind[f.kind].count += 1;
    if (f.status === 'settled') {
      byKind[f.kind].settledPi += f.feePi;
      settledPi += f.feePi;
    } else {
      byKind[f.kind].accruedPi += f.feePi;
      accruedPi += f.feePi;
    }
  }
  for (const k of Object.keys(byKind)) {
    byKind[k].accruedPi = Math.round(byKind[k].accruedPi * 100) / 100;
    byKind[k].settledPi = Math.round(byKind[k].settledPi * 100) / 100;
  }
  json(res, 200, {
    rebateCreditsOutstandingPi: Math.round(
      (db().rebateCredits || []).reduce((sum, c) => sum + (c.amountPi - (c.appliedPi || 0)), 0) * 100,
    ) / 100,
    feePercent: PLATFORM_FEE_PERCENT(),
    sanadIssueFeePi: SANAD_ISSUE_FEE_PI(),
    reservePercent: Number.isFinite(Number(process.env.PI_PLATFORM_RESERVE_PERCENT ?? 10)) ? Number(process.env.PI_PLATFORM_RESERVE_PERCENT ?? 10) : 10,
    reservePi: Math.round(settledPi * (Number(process.env.PI_PLATFORM_RESERVE_PERCENT ?? 10) / 100) * 100) / 100,
    accruedPi: Math.round(accruedPi * 100) / 100,
    settledPi: Math.round(settledPi * 100) / 100,
    byKind,
    fees: fees.slice(0, 50),
  });
});

route('POST', '/api/platform/settle', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  if (!tenantOwner(ctx.session, defaultTenant())) {
    return json(res, 403, { error: 'only the store owner can settle platform fees', code: 'PLATFORM_REVENUE_FORBIDDEN' });
  }
  const username = String((ctx.body || {}).username || '').trim();
  if (!username) return json(res, 400, { error: 'username whose fees to settle is required' });
  const due = (db().platformFees || []).filter((f) => sameUsername(f.fromUsername, username) && f.status === 'accrued');
  if (!due.length) return json(res, 409, { error: 'no accrued platform fees for this Pioneer' });
  const grossPi = Math.round(due.reduce((sum, f) => sum + f.feePi, 0) * 100) / 100;
  // Rebate credits (early settlement, guarantor rewards) offset the invoice.
  const credits = (db().rebateCredits || []).filter(
    (c) => sameUsername(c.username, username) && c.appliedPi < c.amountPi,
  );
  let discountPi = 0;
  for (const c of credits) discountPi = Math.round((discountPi + (c.amountPi - (c.appliedPi || 0))) * 100) / 100;
  const totalPi = Math.max(0, Math.round((grossPi - discountPi) * 100) / 100);
  if (totalPi <= 0) {
    let remaining = discountPi;
    for (const c of credits) {
      const take = Math.min(c.amountPi - (c.appliedPi || 0), remaining);
      c.appliedPi = Math.round(((c.appliedPi || 0) + take) * 100) / 100;
      if (c.appliedPi >= c.amountPi) c.usedByFeeInvoiceId = 'rebate-settlement';
      remaining = Math.round((remaining - take) * 100) / 100;
      if (remaining <= 0) break;
    }
    for (const f of due) {
      f.status = 'settled';
      f.settledVia = 'rebate-credit';
    }
    save();
    event('platform.fees_settled_by_credit', { username, grossPi, discountPi, actor: ctx.session.username });
    return json(res, 200, { settledViaCredit: true, totalPi: 0, grossPi, discountPi, count: due.length });
  }
  // Consume rebate credits against this invoice up to the discount.
  {
    let remaining = discountPi;
    const invoiceId = newId('inv');
    for (const c of credits) {
      const take = Math.min(c.amountPi - (c.appliedPi || 0), remaining);
      if (take <= 0) continue;
      c.appliedPi = Math.round(((c.appliedPi || 0) + take) * 100) / 100;
      if (c.appliedPi >= c.amountPi) c.usedByFeeInvoiceId = invoiceId;
      remaining = Math.round((remaining - take) * 100) / 100;
      if (remaining <= 0) break;
    }
    var settlementInvoiceId = invoiceId;
  }
  const invoice = {
    id: settlementInvoiceId,
    label: `CoreGuard platform fees — ${username}`,
    memo: `Settlement of ${due.length} accrued service fee(s)`.slice(0, 120),
    amountPi: totalPi,
    kind: 'platform-fee',
    active: true,
    tenantId: defaultTenant().id,
    createdBy: ctx.session.uid,
    platformFeeIds: due.map((f) => f.id),
    createdAt: new Date().toISOString(),
  };
  db().invoices.unshift(invoice);
  for (const f of due) {
    f.status = 'invoiced';
    f.feeInvoiceId = invoice.id;
  }
  save();
  event('platform.settlement_invoiced', { username, totalPi, count: due.length, actor: ctx.session.username });
  json(res, 201, { invoiceId: invoice.id, totalPi, count: due.length, payPath: `/app?invoice=${invoice.id}` });
});

/** Rewarded ads: verify with Pi's mediator server-side; only a
 *  'granted' status earns the (small, fixed) rebate credit. The client
 *  result alone never credits anything (official advanced-usage rule). */
const REWARDED_AD_REWARD_PI = 0.01;
route('POST', '/api/ads/reward', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const adId = String((ctx.body || {}).adId || '').trim();
  if (!adId) return json(res, 400, { error: 'adId is required' });
  try {
    const status = await pi.rewardedAdStatus(adId);
    const granted = status?.mediator_ack_status === 'granted';
    let rewardPi = '0';
    if (granted) {
      rewardPi = String(REWARDED_AD_REWARD_PI);
      accrueRebateCredit(ctx.session.username, REWARDED_AD_REWARD_PI, 'rewarded-ad', `ad:${adId}`);
    }
    json(res, 200, { granted, mediatorAckStatus: status?.mediator_ack_status ?? null, rewardPi });
  } catch (err) {
    json(res, err.status && err.status < 500 ? err.status : 502, { error: 'ad status could not be verified', detail: String(err.message || err) });
  }
});

/** Rewarded-ad verification: the client shows the ad, the server asks Pi's
 *  mediator whether it truly paid out. Never trust the client's word. */
route('POST', '/api/ads/verify', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const adId = String((ctx.body || {}).adId || '').trim();
  if (!adId) return json(res, 400, { error: 'adId is required' });
  try {
    const status = await pi.rewardedAdStatus(adId);
    json(res, 200, {
      adId,
      mediatorAckStatus: status?.mediator_ack_status ?? null,
      granted: status?.mediator_ack_status === 'granted',
      grantedAt: status?.mediator_granted_at ?? null,
    });
  } catch (err) {
    json(res, err.status && err.status < 500 ? err.status : 502, { error: 'ad status could not be verified', detail: String(err.message || err) });
  }
});

/** In-app notifications (owner-operated): server-only by Pi's design. */
route('POST', '/api/notifications', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  if (!tenantOwner(ctx.session, defaultTenant())) {
    return json(res, 403, { error: 'notifications are sent by the store owner only', code: 'PLATFORM_REVENUE_FORBIDDEN' });
  }
  try {
    const result = await pi.sendInAppNotifications((ctx.body || {}).notifications);
    json(res, 200, result);
  } catch (err) {
    json(res, err.status && err.status < 500 ? err.status : 502, { error: 'notifications could not be sent', detail: String(err.message || err) });
  }
});

/* ------------------------------------------------------------ consumer store
   A pioneer lists a digital item (a note, a file link, a code) for a price.
   Buying it is an ordinary invoice payment through the same fail-closed
   flow; the sealed ALLOW receipt addressed to the buyer is the only key
   that releases the content. The seller sees sales, never the buyer's secret
   unlocks of other people's items. Testnet prototype: secrets are stored
   server-side with the ledger — a production deployment must encrypt them
   at rest and settle payouts to sellers explicitly. */

function publicStoreItem(item) {
  const { secret, ...rest } = item;
  return { ...rest, sellerFeePercent: isFoundingUsername(item.username) ? 0 : PLATFORM_FEE_PERCENT() };
}

/**
 * A settled payment: an execution receipt with ALLOW whose payment finished.
 * An authorization receipt is ALLOW too, but no Pi has moved yet, so it never
 * counts as a sale, a trust signal, a fund deposit or an unlock key.
 */
function isSettledReceipt(r) {
  return !!r && r.verdict === VERDICT.ALLOW && r.kind === 'execution' && r.status === 'PAID';
}

function storeSales(invoiceId) {
  // One sale per settled payment: authorization and execution receipts both
  // name the invoice, so count distinct payment ids, not receipt records.
  const paymentIds = new Set();
  let volumePi = 0;
  for (const r of allReceipts()) {
    if (!isSettledReceipt(r) || r.subject?.invoiceId !== invoiceId) continue;
    const pid = r.subject?.paymentId || r.receiptId;
    if (paymentIds.has(pid)) continue;
    paymentIds.add(pid);
    volumePi += Number(r.subject?.amountPi || 0);
  }
  return { sales: paymentIds.size, volumePi: Math.round(volumePi * 100) / 100 };
}

route('POST', '/api/store/items', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const title = String(body.title || '').trim();
  const amount = Number(body.amountPi);
  const kind = String(body.kind || 'text').trim().toLowerCase();
  const secret = String(body.secret || '').trim();
  if (!title || !Number.isFinite(amount) || amount <= 0 || amount > 10000) {
    return json(res, 400, { error: 'title and a positive amountPi (<= 10000) are required' });
  }
  if (Math.round(amount * 100) / 100 <= 0) {
    return json(res, 400, { error: 'amountPi must be at least 0.01 Pi', code: 'AMOUNT_TOO_SMALL' });
  }
  if (!['text', 'link'].includes(kind)) return json(res, 400, { error: "kind must be 'text' or 'link'" });
  if (!secret || secret.length > 4000) return json(res, 400, { error: 'secret (unlockable content) is required, max 4000 chars' });
  if (kind === 'link' && !/^https?:\/\//i.test(secret)) {
    return json(res, 400, { error: 'link items need an http(s) URL as their secret' });
  }
  const tenant = defaultTenant();
  const invoice = {
    id: newId('inv'),
    label: title.slice(0, 120),
    memo: String(body.description || title).slice(0, 120),
    amountPi: Math.round(amount * 100) / 100,
    kind: 'storefront',
    active: true,
    tenantId: tenant.id,
    createdBy: ctx.session.uid,
    createdAt: new Date().toISOString(),
  };
  const item = {
    id: newId('store'),
    invoiceId: invoice.id,
    uid: ctx.session.uid,
    username: ctx.session.username,
    title: title.slice(0, 120),
    description: String(body.description || '').slice(0, 300),
    amountPi: invoice.amountPi,
    kind,
    secret,
    active: true,
    createdAt: new Date().toISOString(),
  };
  db().invoices.unshift(invoice);
  db().storeItems.unshift(item);
  save();
  event('store.item_created', { itemId: item.id, invoiceId: invoice.id, amountPi: invoice.amountPi, actor: ctx.session.username });
  json(res, 201, { item: publicStoreItem(item), invoiceId: invoice.id, buyPath: `/app?invoice=${invoice.id}` });
});

route('GET', '/api/store/items', async (req, res) => {
  const items = (db().storeItems || [])
    .filter((i) => i.active !== false)
    .map((i) => ({ ...publicStoreItem(i), ...storeSales(i.invoiceId) }));
  json(res, 200, { items });
});

route('GET', '/api/store/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const items = (db().storeItems || [])
    .filter((i) => i.uid === ctx.session.uid)
    .map((i) => ({ ...i, ...storeSales(i.invoiceId) }));
  json(res, 200, { items });
});

route('GET', '/api/store/by-invoice/:invoiceId', async (req, res, ctx) => {
  const item = (db().storeItems || []).find((i) => i.invoiceId === ctx.params.invoiceId && i.active !== false);
  if (!item) return json(res, 404, { isStoreItem: false });
  json(res, 200, { isStoreItem: true, item: { ...publicStoreItem(item), ...storeSales(item.invoiceId) } });
});

route('GET', '/api/store/items/:id', async (req, res, ctx) => {
  const item = (db().storeItems || []).find((i) => i.id === ctx.params.id && i.active !== false);
  if (!item) return json(res, 404, { error: 'item not found' });
  json(res, 200, { item: { ...publicStoreItem(item), ...storeSales(item.invoiceId) } });
});

route('POST', '/api/store/unlock', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const receipt = body.receiptId ? findReceiptById(String(body.receiptId)) : null;
  if (!receipt) return json(res, 404, { error: 'receipt not found' });
  // The receipt itself is the key: it must be a settled ALLOW receipt whose
  // buyer is this session. A BLOCK/UNKNOWN receipt unlocks nothing, ever.
  if (!isSettledReceipt(receipt)) return json(res, 403, { error: 'only a settled (ALLOW) receipt unlocks content' });
  if (receipt.subject?.uid !== ctx.session.uid) return json(res, 403, { error: 'this receipt belongs to another Pioneer' });
  let item = (db().storeItems || []).find((i) => i.invoiceId === receipt.subject?.invoiceId && i.active !== false);
  if (!item) {
    // Installment plans: a settled installment receipt for the buyer's own
    // plan also unlocks (digital goods arrive with the first installment;
    // later installments settle the remaining debt, recorded either way).
    const plan = (db().plans || []).find(
      (p) =>
        p.buyerUid === ctx.session.uid &&
        (p.installments || []).some((i) => i.invoiceId === receipt.subject?.invoiceId),
    );
    if (plan) item = (db().storeItems || []).find((i) => i.id === plan.itemId && i.active !== false);
  }
  if (!item) return json(res, 404, { isStoreItem: false, error: 'this receipt is not for a store item' });
  const prior = db().storeUnlocks[receipt.receiptId];
  if (prior && prior.uid !== ctx.session.uid) return json(res, 403, { error: 'this receipt was already used by another Pioneer' });
  if (!prior) {
    db().storeUnlocks[receipt.receiptId] = { uid: ctx.session.uid, itemId: item.id, at: new Date().toISOString() };
    save();
    event('store.unlocked', { itemId: item.id, receiptId: receipt.receiptId, actor: ctx.session.username });
  }
  json(res, 200, { isStoreItem: true, title: item.title, kind: item.kind, secret: item.secret });
});

/* ------------------------------------------- store installment plans (Phase 1)
   A buyer purchases a store item across 2..12 installments. Each installment
   is its own payable invoice; settled receipts mark installments paid, the
   first settled installment unlocks the content (see /unlock), and the plan
   completes when the last one settles. The seller carries the credit risk in
   this phase — CoreGuard documents and records, it does not fund purchases. */

/** Merchant holdback: 15% of the plan total is released only after the
 *  final installment settles — the seller is paid in full only when the
 *  plan completes, which keeps sellers selective about whom they finance. */
const PLAN_HOLDBACK_PERCENT = 15;

function planView(p) {
  const item = (db().storeItems || []).find((i) => i.id === p.itemId);
  const holdbackPi = Math.round(Number(p.totalPi || 0) * (PLAN_HOLDBACK_PERCENT / 100) * 100) / 100;
  return {
    ...p,
    itemTitle: p.itemTitle || item?.title || 'item',
    paidCount: (p.installments || []).filter((i) => i.status === 'paid').length,
    installmentCount: (p.installments || []).length,
    holdbackPercent: PLAN_HOLDBACK_PERCENT,
    holdbackPi,
    sellerDueNowPi: Math.round((Number(p.totalPi || 0) - holdbackPi) * 100) / 100,
    holdbackReleased: p.status === 'complete',
  };
}

route('POST', '/api/store/items/:id/buy-plan', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const item = (db().storeItems || []).find((i) => i.id === ctx.params.id && i.active !== false);
  if (!item) return json(res, 404, { error: 'item not found' });
  if (item.uid === ctx.session.uid) return json(res, 400, { error: 'you cannot buy your own item in installments' });
  // Credit freeze generalizes: an overdue accepted promise blocks new plans.
  if (computeProfile(ctx.session.username).sanads.overdueNow > 0) {
    return json(res, 403, { error: 'installment plans are frozen while an accepted promise is overdue', code: 'CREDIT_FROZEN' });
  }
  if (!pilotGateForSeller(item.username)) {
    return json(res, 403, { error: 'installment plans are in closed pilot — this seller is not enrolled yet', code: 'PILOT_NOT_ENROLLED' });
  }
  const rawCount = Number((ctx.body || {}).installments ?? 0);
  const count = Number.isFinite(rawCount) ? Math.round(rawCount) : 0;
  if (count < 2 || count > 12) return json(res, 400, { error: 'installments must be between 2 and 12' });
  const tenant = defaultTenant();
  const rawInterval = Number((ctx.body || {}).intervalDays ?? 30);
  const intervalDays = [7, 30].includes(rawInterval) ? rawInterval : 30;
  const parts = splitAmount(Number(item.amountPi), count);
  const installments = parts.map((part, idx) => {
    const invoice = {
      id: newId('inv'),
      label: `${item.title.slice(0, 80)} — installment ${idx + 1}/${count}`,
      memo: `Installment ${idx + 1}/${count} for ${item.title}`.slice(0, 120),
      amountPi: part,
      kind: 'plan-installment',
      active: true,
      tenantId: tenant.id,
      createdBy: ctx.session.uid,
      createdAt: new Date().toISOString(),
    };
    db().invoices.unshift(invoice);
    return {
      seq: idx + 1,
      amountPi: part,
      dueDate: new Date(Date.now() + (idx + 1) * intervalDays * 86400000).toISOString(),
      invoiceId: invoice.id,
      status: 'pending',
      paidAt: null,
      receiptId: null,
    };
  });
  // Large plans carry a buyer bond too: 20% deposit invoice above 100 Pi,
  // recorded on the plan; typically settled alongside the first installment.
  const depositPi = Number(item.amountPi) > 100 ? Math.round(Number(item.amountPi) * 0.2 * 100) / 100 : 0;
  let depositInvoice = null;
  if (depositPi > 0) {
    depositInvoice = {
      id: newId('inv'),
      label: `${item.title.slice(0, 80)} — plan deposit (20%)`,
      memo: `Deposit for installment plan — ${item.title}`.slice(0, 120),
      amountPi: depositPi,
      kind: 'plan-deposit',
      active: true,
      tenantId: tenant.id,
      createdBy: ctx.session.uid,
      createdAt: new Date().toISOString(),
    };
    db().invoices.unshift(depositInvoice);
  }
  const plan = {
    id: newId('plan'),
    itemId: item.id,
    itemTitle: productName(item.title),
    sellerUid: item.uid,
    sellerUsername: item.username,
    buyerUid: ctx.session.uid,
    buyerUsername: ctx.session.username,
    totalPi: Number(item.amountPi),
    installments,
    depositPi,
    depositInvoiceId: depositInvoice?.id || null,
    depositStatus: depositPi > 0 ? 'pending' : 'none',
    status: 'active',
    createdAt: new Date().toISOString(),
    completedAt: null,
  };
  db().plans.unshift(plan);
  save();
  event('plan.created', { planId: plan.id, itemId: item.id, count, actor: ctx.session.username });
  json(res, 201, { plan: planView(plan), firstPayPath: `/app?invoice=${installments[0].invoiceId}` });
});

route('GET', '/api/store/plans/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const plans = (db().plans || [])
    .filter((p) => p.buyerUid === ctx.session.uid || p.sellerUid === ctx.session.uid)
    .map(planView);
  json(res, 200, { plans });
});

/* ------------------------------------------------------- partner intake (Phase 2 readiness)
   Regulated financing (study, vehicle, merchant credit) is never offered
   directly: it requires licensed partners, capital and reserves. This
   intake records verified interest from merchants, finance partners and
   charities so pilots can be scoped honestly when those conditions exist. */

/** Enabled countries for regulated features (PI_ENABLED_COUNTRIES=EG,NG,...).
 *  Unset = everywhere allowed (testnet/documentation mode). A set list is a
 *  hard gate: activation and sanads for other countries are refused with a
 *  plain-language reason — each country opens only with its own counsel and
 *  licensed partner (see docs/FINANCING-LAUNCH-GATES.md). */
function enabledCountries() {
  const raw = String(process.env.PI_ENABLED_COUNTRIES || '').trim();
  if (!raw) return null;
  return new Set(raw.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean));
}
function countryAllowed(code) {
  const enabled = enabledCountries();
  return !enabled || enabled.has(String(code || '').toUpperCase());
}

route('POST', '/api/partners/apply', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const company = String(body.company || '').trim();
  const type = String(body.type || '').trim().toLowerCase();
  const contactEmail = String(body.contactEmail || '').trim();
  const message = String(body.message || '').trim();
  const countryCode = String(body.countryCode || '').trim().toUpperCase();
  const beneficialOwner = String(body.beneficialOwner || '').trim();
  const sanctionsAttestation = body.sanctionsAttestation === true;
  if (company.length < 2 || company.length > 120) return json(res, 400, { error: 'company name is required' });
  if (!['merchant', 'finance', 'charity', 'creator'].includes(type)) {
    return json(res, 400, { error: 'type must be merchant, finance, charity or creator' });
  }
  if (contactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contactEmail)) {
    return json(res, 400, { error: 'contactEmail looks invalid' });
  }
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    return json(res, 400, { error: 'countryCode (ISO 3166-1 alpha-2) is required — partners are onboarded per country' });
  }
  if (!sanctionsAttestation) {
    return json(res, 400, { error: 'sanctions attestation is required: confirm neither the company nor its owners are sanctioned parties' });
  }
  if ((type === 'merchant' || type === 'finance') && beneficialOwner.length < 2) {
    return json(res, 400, { error: 'beneficialOwner (legal name of the controlling person) is required for merchant/finance partners' });
  }
  if (message.length < 10 || message.length > 1000) {
    return json(res, 400, { error: 'a short message (10-1000 chars) describing the partnership is required' });
  }
  const application = {
    id: newId('partner'),
    uid: ctx.session.uid,
    username: ctx.session.username,
    company: company.slice(0, 120),
    type,
    contactEmail: contactEmail.slice(0, 120),
    countryCode,
    beneficialOwner: beneficialOwner.slice(0, 120) || null,
    sanctionsAttestation: true,
    sanctionAttestedAt: new Date().toISOString(),
    // Verification tier by completeness: enhanced needs a named beneficial
    // owner AND a contact channel; finance partners cannot activate below it.
    kycTier: beneficialOwner.length >= 2 && contactEmail ? 'enhanced' : 'standard',
    message: message.slice(0, 1000),
    status: 'received',
    countryEnabled: countryAllowed(countryCode),
    createdAt: new Date().toISOString(),
  };
  db().partnerApplications.unshift(application);
  save();
  event('partner.applied', { applicationId: application.id, type, actor: ctx.session.username });
  json(res, 201, {
    application: {
      id: application.id,
      status: application.status,
      type: application.type,
      countryCode: application.countryCode,
      countryEnabled: application.countryEnabled,
      kycTier: application.kycTier,
    },
  });
});

/* ---------------------------------------------- financing readiness (Phases 2-3)
   Closed pilot + licensed-partner readiness. Nothing here disburses funds:
   eligibility is indicative (from settled-receipt evidence only), facilities
   are documented tranche schedules whose settlement CoreGuard records, and
   platform-funded credit remains gated on a licensed partner with capital
   and reserves (see docs/FINANCING-RISK.md and docs/FINANCING-LAUNCH-GATES.md). */

const FACILITY_PURPOSES = ['loan', 'study', 'vehicle', 'purchase'];

function facilityTermsFor(profile, purpose, amountPi) {
  const levelCap = profile.level === 'trusted' ? 10000 : profile.level === 'settled' ? 2000 : 300;
  const indicativeLimitPi = Math.min(levelCap, profile.limits.exposurePi);
  const highValue = purpose === 'study' || purpose === 'vehicle';
  const frozen = profile.sanads.overdueNow > 0;
  const reasons = [];
  if (frozen) reasons.push('an accepted promise is currently overdue — new facilities freeze until it settles');
  if (amountPi > indicativeLimitPi) reasons.push(`amount exceeds the indicative limit for the ${profile.level} level (${indicativeLimitPi} Pi)`);
  return {
    eligible: reasons.length === 0,
    reasons,
    indicativeLimitPi,
    level: profile.level,
    frozen,
    collateralPi: amountPi > 100 || highValue ? Math.round(amountPi * 0.2 * 100) / 100 : 0,
    guarantorRequired: amountPi > 500 || highValue,
    disclosures: [
      'Indicative only — not a credit approval and no funds are disbursed by CoreGuard.',
      'Any financing is provided by a licensed partner, never by this platform directly.',
      'All amounts are denominated in Pi; no fiat value is promised.',
    ],
  };
}

function facilityView(f) {
  return {
    ...f,
    // The borrower sees the frozen instruction with the merchant payout
    // destination masked — full destinations stay server-side records.
    ...(f.settlementInstruction ? { settlementInstruction: { ...f.settlementInstruction, payoutDestination: maskDestination(f.settlementInstruction.payoutDestination) } } : {}),
    paidCount: (f.tranches || []).filter((t) => t.status === 'paid').length,
    trancheCount: (f.tranches || []).length,
  };
}

function findSettlementProfileWithSource({ merchantId, mallId } = {}) {
  const profiles = db().settlementProfiles || [];
  const mid = merchantId ? String(merchantId).trim() : null;
  const mal = mallId ? String(mallId).trim() : null;
  if (mid && mid !== '__default__') {
    const exact = mal
      ? profiles.find((p) => p.tenantKey === `${mal}/${mid}`)
      : profiles.find((p) => p.merchantId === mid);
    if (exact) return { profile: exact, source: 'tenant' };
  }
  if (mal) {
    const mallDefault = profiles.find((p) => p.tenantKey === `${mal}/__default__`);
    if (mallDefault) return { profile: mallDefault, source: 'mall-default' };
  }
  return null;
}

function findSettlementProfile(query) {
  return findSettlementProfileWithSource(query)?.profile || null;
}

/**
 * The profile that governs one plan: the tenant's own registration when
 * present, otherwise the mall-wide default — but always stamped with
 * the actual tenant's identity, so instructions, points and fees stay
 * attributed to the tenant that earned them.
 */
function effectiveSettlementProfile(found, { merchantId, mallId } = {}) {
  if (!found) return null;
  const { profile, source } = found;
  const requested = merchantId ? String(merchantId).trim() : null;
  if (source === 'mall-default' && requested && requested !== '__default__') {
    const mal = mallId ? String(mallId).trim() : profile.mallId;
    return { ...profile, merchantId: requested, tenantKey: mal ? `${mal}/${requested}` : requested };
  }
  return profile;
}

/**
 * Term-limit resolution for one checkout: the tenant's own
 * maxTermMonths governs, capped by the mall-wide ceiling when the
 * mall registered a default profile (the mall's limit always wins —
 * tenants cannot exceed it). No profile -> no profile limit (legacy
 * facility clamp still applies server-side).
 */
function resolveSettlementForTerm({ merchantId, mallId } = {}) {
  const profiles = db().settlementProfiles || [];
  const mal = mallId ? String(mallId).trim() : null;
  const found = findSettlementProfileWithSource({ merchantId, mallId });
  if (!found) return { found: null, effectiveProfile: null, maxTermMonths: null, source: null };
  const mallDefault = mal ? profiles.find((p) => p.tenantKey === `${mal}/__default__`) : null;
  let maxTermMonths;
  if (found.source === 'mall-default') {
    maxTermMonths = found.profile.maxTermMonths ?? 36;
  } else {
    maxTermMonths = Math.min(found.profile.maxTermMonths ?? 12, mallDefault?.maxTermMonths ?? 36);
  }
  return {
    found,
    effectiveProfile: effectiveSettlementProfile(found, { merchantId, mallId }),
    maxTermMonths,
    source: found.source,
  };
}

route('POST', '/api/finance/eligibility', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const purpose = FACILITY_PURPOSES.includes(String(body.purpose || 'loan')) ? String(body.purpose || 'loan') : 'loan';
  const amountPi = Number(body.amountPi);
  if (!Number.isFinite(amountPi) || amountPi <= 0) return json(res, 400, { error: 'a positive amountPi is required' });
  const profile = computeProfile(ctx.session.username);
  json(res, 200, { purpose, amountPi, ...facilityTermsFor(profile, purpose, amountPi) });
});

route('POST', '/api/finance/facilities', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const facilityIdemKey = idemKeyOf(req);
  if (facilityIdemKey) {
    const priorFacility = (db().facilities || []).find(
      (f) => f.idemKey === facilityIdemKey && f.borrowerUid === ctx.session.uid
    );
    if (priorFacility) return json(res, 200, { facility: priorFacility, idempotent: true });
  }
  const purpose = FACILITY_PURPOSES.includes(String(body.purpose || 'loan')) ? String(body.purpose || 'loan') : 'loan';
  const amountPi = Number(body.amountPi);
  if (!Number.isFinite(amountPi) || amountPi <= 0 || amountPi > 10000) {
    return json(res, 400, { error: 'a positive amountPi (<= 10000) is required' });
  }
  let bnplPlan = null;
  let bnplContribution = null;
  const rawCount = Number(body.tranches ?? 3);
  const rawInterval = Number(body.intervalDays ?? 30);
  const intervalDays = [7, 30].includes(rawInterval) ? rawInterval : 30;
  // Term limits: a governed tenant/mall profile caps the plan term
  // (hard system max 36 months; mall ceiling overrides tenant choice).
  // Violations are refused explicitly — never silently clamped.
  const termResolution = (body.merchantId || body.mallId) ? resolveSettlementForTerm({ merchantId: body.merchantId, mallId: body.mallId }) : null;
  if (termResolution?.maxTermMonths != null && Number.isFinite(rawCount)) {
    const requestedTermMonths = (rawCount * intervalDays) / 30;
    if (requestedTermMonths > termResolution.maxTermMonths) {
      return json(res, 422, {
        error: `requested term ${Math.round(requestedTermMonths * 100) / 100} months exceeds the settlement profile maximum of ${termResolution.maxTermMonths} months`,
        code: 'TERM_EXCEEDS_PROFILE_MAX',
        maxTermMonths: termResolution.maxTermMonths,
        profileSource: termResolution.source,
      });
    }
  }
  const maxTranchesByProfile = termResolution?.maxTermMonths != null ? Math.max(2, Math.floor((termResolution.maxTermMonths * 30) / intervalDays)) : 12;
  const trancheCount = Number.isFinite(rawCount) ? Math.min(maxTranchesByProfile, Math.max(2, Math.round(rawCount))) : 3;
  // A BNPL facility is bound to a server quote. The sealed quote carries the
  // value, the reference price and the tranche schedule; the client cannot
  // invent a cheaper value or a friendlier price. Sandbox deployments may
  // recompute the plan from the declared value, live ones may not.
  if (body.bnplValueUsd != null || body.quote) {
    try {
      if (body.quote && body.pq) {
        const verdict = verifyBnplPlanAttestation({ attestation: body.pq, plan: body.quote });
        if (verdict.decision !== 'PASS') {
          return json(res, 422, { error: 'the BNPL quote seal does not verify', code: 'QUOTE_INVALID', checks: verdict.checks });
        }
        bnplPlan = body.quote;
        if (!bnplPlan.expiresAt || Date.parse(bnplPlan.expiresAt) <= Date.now()
          || !bnplPlan.priceFetchedAt || Date.now() - Date.parse(bnplPlan.priceFetchedAt) >= 30000
          || !Number.isFinite(Date.parse(bnplPlan.expiresAt)) || !Number.isFinite(Date.parse(bnplPlan.priceFetchedAt))) {
          return json(res, 422, { error: 'This price quote expired. Request a fresh quote before accepting.', code: 'QUOTE_EXPIRED' });
        }
      } else if (!clientPriceAllowed(pi.mode)) {
        return json(res, 422, { error: 'a sealed BNPL quote is required in live mode', code: 'QUOTE_REQUIRED' });
      } else {
        const ref = resolveReferencePrice(body.referencePriceUsd, process.env.PI_BNPL_REFERENCE_PRICE_USD);
        bnplPlan = planBnpl({ amountUsd: body.bnplValueUsd, tranches: trancheCount, referencePriceUsd: ref });
      }
      if (body.bnplValueUsd != null && Number(bnplPlan.valueUsd) !== Number(body.bnplValueUsd)) {
        throw new TypeError('quote value does not match bnplValueUsd');
      }
      if (body.quote && body.pq) {
        // A sealed quote opens a plan only for the Pioneer it was issued to,
        // and only on the terms the system applies today.
        if (body.pq.subject?.uid !== String(ctx.session.uid)) {
          return json(res, 422, { error: 'this quote was issued to another Pioneer', code: 'QUOTE_INVALID' });
        }
        if (
          bnplPlan.bandPct !== BNPL_DEFAULTS.bandPct ||
          bnplPlan.reserveSharePctOfFee !== BNPL_DEFAULTS.reserveSharePctOfFee ||
          bnplPlan.feeBps !== quoteFeeBps(termResolution, trancheCount)
        ) {
          return json(res, 422, { error: 'this quote does not carry the current plan terms; request a new quote', code: 'QUOTE_TERMS_INVALID' });
        }
      }
      if (!Array.isArray(bnplPlan.tranches) || bnplPlan.tranches.length !== trancheCount) {
        throw new TypeError(`quote has ${bnplPlan.tranches?.length ?? 0} tranches, facility has ${trancheCount}`);
      }
      const expectedPi = usdToPiAtPrice({ valueUsd: bnplPlan.valueUsd, priceUsd: bnplPlan.referencePriceUsd });
      if (Math.abs(Number(expectedPi) - amountPi) > 0.011) {
        throw new TypeError(`amountPi ${amountPi} does not match the quote (${expectedPi} Pi)`);
      }
      bnplContribution = bnplPlan.totals.reserveContributionUsd;
    } catch (err) {
      return json(res, 422, { error: err.message, code: 'INVALID_BNPL_VALUE' });
    }
  }
  // Origination breaker (reserve ratio + oracle volatility): a paused
  // book refuses new BNPL exposure explicitly instead of widening the tail.
  if (bnplPlan) {
    const gate = originationGate(bnplPlan.valueUsd);
    if (!gate.acceptsNewOriginations) {
      return json(res, 422, { error: 'New plans are paused: the collected reserve cannot cover this plan and the open installments.', code: 'ORIGINATION_PAUSED', origination: gate });
    }
  }

  const profile = computeProfile(ctx.session.username);
  const terms = facilityTermsFor(profile, purpose, amountPi);
  if (!terms.eligible) {
    return json(res, 403, { error: 'not eligible for a facility at this time', code: 'NOT_ELIGIBLE', eligibility: terms });
  }
  const tenant = defaultTenant();
  const parts = bnplPlan ? priceInstallments({ facility: { bnplPlan }, tranches: bnplPlan.tranches,
    priceNowUsd: bnplPlan.referencePriceUsd }).lines.map(t => t.amountPi)
    : splitAmount(Math.round(amountPi * 100) / 100, trancheCount);
  const facilityId = newId('facility');
  const tranches = parts.map((part, i) => {
    const invoice = {
      id: newId('inv'),
      label: `${purpose} facility tranche ${i + 1}/${trancheCount} — ${ctx.session.username}`,
      memo: `Facility ${facilityId} tranche ${i + 1}`.slice(0, 120),
      amountPi: part,
      kind: 'facility-tranche',
      active: true,
      tenantId: tenant.id,
      createdBy: ctx.session.uid,
      facilityId,
      createdAt: new Date().toISOString(),
    };
    db().invoices.unshift(invoice);
    return {
      seq: i + 1,
      amountPi: part,
      dueDate: new Date(Date.now() + (i + 1) * intervalDays * 86400000).toISOString(),
      invoiceId: invoice.id,
      status: 'pending',
      paidAt: null,
      receiptId: null,
    };
  });
  const facility = {
    id: facilityId,
    itemTitle: productName(body.itemTitle || body.item || body.subscriptionServiceName),
    borrowerUid: ctx.session.uid,
    borrowerUsername: ctx.session.username,
    idemKey: idemKeyOf(req) || undefined,
    payerWallet: ctx.session.walletAddress || ctx.session.wallet_address || null,
    purpose,
    totalPi: bnplPlan ? Number(sumPiAmounts(parts.map(String))) : Math.round(amountPi * 100) / 100,
    tranches,
    status: 'active',
    collateralPi: terms.collateralPi,
    guarantorRequired: terms.guarantorRequired,
    createdAt: new Date().toISOString(),
    completedAt: null,
  };
  // Interim subscription rail envelope: the buyer's pre-approved
  // allowance bound + per-tranche pull schedule (moves no funds here).
  facility.subscriptionRail = planBnplSubscriptionRail({
    facilityId,
    tranches,
    intervalDays,
    serviceId: body.subscriptionServiceId != null ? Number(body.subscriptionServiceId) : null,
    serviceName: body.subscriptionServiceName || null,
  });
  if (body.merchantId) facility.merchantId = String(body.merchantId).trim().slice(0, 80);
  if (body.mallId) facility.mallId = String(body.mallId).trim().slice(0, 80);
  if (bnplContribution != null && bnplPlan) {
    facility.bnplValueUsd = bnplPlan.valueUsd;
    facility.bnplReferencePriceUsd = bnplPlan.referencePriceUsd;
    facility.bnplPlan = bnplPlan;
    facility.bnplTranches = bnplPlan.tranches;
    // Micro-hedge lots: a small slice of each tranche value earmarked to
    // the Volatility Reserve (Pi-only accounting, no asset conversion).
    const microHedgeBps = Number.isFinite(Number(process.env.PI_BNPL_MICRO_HEDGE_BPS))
      ? Math.max(0, Math.min(1000, Math.trunc(Number(process.env.PI_BNPL_MICRO_HEDGE_BPS))))
      : 150;
    facility.bnplMicroHedge = planMicroHedgeSlices({
      trancheValuesUsd: (bnplPlan.tranches || []).map((t) => t.valueUsd),
      hedgeBps: microHedgeBps,
    });
    // Dual-rail settlement switch: a registered tenant profile freezes a
    // signed payout instruction into this facility at origination. The
    // profile never changes customer collar terms — it only routes the
    // merchant leg and itemizes platform/reserve economics.
    const settlementProfile = termResolution?.effectiveProfile || null;
    if (settlementProfile) {
      const settledMerchantFundedUsd = settledValueUsdFor(db().facilities || [], { merchantId: settlementProfile.merchantId, model: 'MERCHANT_FUNDED' });
      const planTermMonths = (trancheCount * intervalDays) / 30;
      const preview = buildMerchantPayoutPreview({ profile: settlementProfile, valueUsd: bnplPlan.valueUsd, settledMerchantFundedUsd, termMonths: planTermMonths });
      facility.settlementModel = settlementProfile.model;
      facility.merchantId = settlementProfile.merchantId;
      facility.mallId = settlementProfile.mallId || facility.mallId || null;
      facility.settlementInstruction = buildSettlementInstruction({ profile: settlementProfile, facilityId, valueUsd: bnplPlan.valueUsd, settledMerchantFundedUsd, termMonths: planTermMonths });
      // Reserve credit follows the preview's own itemization on both
      // rails (platform-funded: share of the term-adjusted discount fee;
      // merchant-funded: only an opted-in reserve-cover premium).
      // PLATFORM_FUNDED contributions ALSO seed the funding pool — the
      // pool is what makes the 80% instant payout real, and it must be
      // refilled by the same economics that fund the reserve.
      if (preview.fees.reserveContributionUsd !== '0') {
        db().bnplReserveUsd = addUsd(String(db().bnplReserveUsd || '0'), preview.fees.reserveContributionUsd);
        if (settlementProfile.model === 'PLATFORM_FUNDED') {
          recordPoolMovement('CREDIT', preview.fees.reserveContributionUsd, { facilityId, kind: 'reserve-seed' });
        }
      }
      // Seller guarantee (PLATFORM_FUNDED only): the merchant is paid
      // the instant share NOW from the funding pool; the holdback
      // releases per settled tranche. The customer then owes the pool,
      // never the merchant. Guaranteed only while pool + cap allow;
      // otherwise the plan is recorded with guarantee:false and the
      // merchant falls back to tranche-by-tranche visibility.
      if (settlementProfile.model === 'PLATFORM_FUNDED') {
        const pool = fundingPool();
        const guarantee = planSellerGuarantee({
          valueUsd: preview.totalValueUsd,
          instantPct: settlementProfile.hybridInstantPct ?? 80,
          poolBalanceUsd: pool.balanceUsd || '0',
          openExposureUsd: openFundedExposureUsd(db().facilities || []),
          poolCapUsd: pool.capUsd || '0',
        });
        facility.sellerGuarantee = {
          ...guarantee,
          paidInstantUsd: '0',
          holdbackReleasedUsd: '0',
          fundedAt: null,
          // Honest payout state: the instant share is a pool ledger
          // debit today; the actual Pi transfer to the merchant wallet
          // rides the settlement instruction (INTERNAL_PI_LEG for Pi
          // destinations). Never claim a transfer that has not happened.
          instantPayoutState: 'UNFUNDED',
          instantPayoutKind: 'POOL_LEDGER_DEBIT',
        };
        if (guarantee.guaranteed && guarantee.instantUsd !== '0') {
          recordPoolMovement('DEBIT', guarantee.instantUsd, { facilityId, kind: 'instant-payout' });
          facility.sellerGuarantee.paidInstantUsd = guarantee.instantUsd;
          facility.sellerGuarantee.fundedAt = new Date().toISOString();
          facility.sellerGuarantee.instantPayoutState = settlementProfile.payout?.asset === 'PI' ? 'LEDGER_DEBIT_PI_LEG_PENDING' : 'LEDGER_DEBIT_OFFPLATFORM_PENDING';
          event('bnpl.instant_payout', { facilityId, instantUsd: guarantee.instantUsd, holdbackUsd: guarantee.holdbackUsd, poolBalanceUsd: fundingPool().balanceUsd, state: facility.sellerGuarantee.instantPayoutState });
        }
      }
    } else {
      db().bnplReserveUsd = addUsd(String(db().bnplReserveUsd || '0'), bnplContribution);
    }
  }
  db().facilities.unshift(facility);
  save();
  event('facility.created', { facilityId, purpose, totalPi: facility.totalPi, actor: ctx.session.username });
  json(res, 201, { facility: facilityView(facility), firstPayPath: `/app?invoice=${tranches[0].invoiceId}` });
});

route('GET', '/api/finance/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const facilities = (db().facilities || []).filter((f) => f.borrowerUid === ctx.session.uid).map(facilityView);
  json(res, 200, { facilities });
});

// RepaymentShield passport: the caller's verified settlement history as a
// signed, offline-verifiable receipt plus deterministic shield terms for an
// optional requested amount. Issued only from settled evidence — a borrower
// with no settled tranche/installment yet gets a precise 422, not an empty
// credential. Indicative only: no funds are disbursed by CoreGuard.
// Partner Pi settlement quote: Pi is the only settlement rail on this
// platform. Volume and reliability come from the caller's settled receipts
// (server-derived via computeProfile), never from client-declared figures.
// The partner's payoutPreference is recorded as their private off-platform
// instruction label only — conversion, if any, happens outside CoreGuard.
route('POST', '/api/partners/settle/quote', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  if (body.amountPi == null) return json(res, 422, { error: 'amountPi is required' });
  const profile = computeProfile(ctx.session.username);
  let quote;
  try {
    quote = quotePartnerSettlement({
      partnerId: ctx.session.uid,
      amountPi: String(body.amountPi),
      acceptedPiVolumePi: String(profile.storeVolumePi || 0),
      settledPayments: profile.settledPayments || 0,
      payoutPreference: body.payoutPreference || 'PI',
    });
  } catch (err) {
    return json(res, 422, { error: err.message, code: 'INVALID_SETTLEMENT' });
  }
  json(res, 200, quote);
});

// BNPL quote: value-denominated installment plan with a volatility collar.
// Quote/preview only — disbursement is by a licensed lending partner; every
// installment itself settles in Pi only (lib/pi-bnpl.mjs owns the math).
// Owner-only administration overview. The username comes from the
// server-verified Pi session (GET /v2/me), never from client input, and
// the comparison is against the configured owner handle only. Everyone
// else receives a flat 403 with no metrics attached.
const ADMIN_USERNAME = String(process.env.CG_ADMIN_USERNAME || 'eslamheshamX').trim().toLowerCase();
route('GET', '/api/admin/overview', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  // Sandbox sessions carry a 'sandbox_' username prefix; a real Pi session
  // carries the exact Pi username from /v2/me. Normalize the prefix away so
  // the same configured owner handle matches in both lanes.
  const sessionHandle = String(ctx.session.username || '').trim().toLowerCase().replace(/^sandbox_/, '');
  if (sessionHandle !== ADMIN_USERNAME) {
    return json(res, 403, { error: 'This page is restricted to the app owner.', code: 'ADMIN_ONLY' });
  }
  const known = new Set();
  const totalParts = [];
  const outstandingByUser = new Map();
  const addPart = (username, amountStr) => {
    const key = String(username || '').trim().toLowerCase();
    if (!key) return;
    if (!outstandingByUser.has(key)) outstandingByUser.set(key, { username: String(username), parts: [], refs: new Set() });
    outstandingByUser.get(key).parts.push(String(amountStr));
  };
  for (const r of allReceipts()) {
    if (r.subject?.username) known.add(String(r.subject.username).toLowerCase());
  }
  for (const f of db().facilities || []) {
    if (f.borrowerUsername) known.add(String(f.borrowerUsername).toLowerCase());
    totalParts.push(String(f.totalPi || 0));
    for (const t of f.tranches || []) {
      if (t.status !== 'paid') {
        addPart(f.borrowerUsername, t.amountPi);
        outstandingByUser.get(String(f.borrowerUsername).toLowerCase())?.refs.add(f.id);
      }
    }
  }
  for (const sanad of db().sanads || []) {
    if (sanad.borrowerUsername) known.add(String(sanad.borrowerUsername).toLowerCase());
    if (sanad.lenderUsername) known.add(String(sanad.lenderUsername).toLowerCase());
    totalParts.push(String(sanad.amountPi || 0));
    const unpaid = sanadView(sanad).unpaidPi;
    if (unpaid > 0 && sanad.status !== 'repaid') {
      addPart(sanad.borrowerUsername, unpaid);
      outstandingByUser.get(String(sanad.borrowerUsername).toLowerCase())?.refs.add(sanad.id);
    }
  }
  for (const circle of db().circles || []) {
    if (circle.organizerUsername) known.add(String(circle.organizerUsername).toLowerCase());
    for (const m of circle.members || []) known.add(String(m).toLowerCase());
  }
  for (const prof of db().settlementProfiles || []) {
    if (prof.ownerUsername) known.add(String(prof.ownerUsername).toLowerCase());
  }
  for (const deal of db().directDeals || []) {
    if (deal.buyerUsername) known.add(String(deal.buyerUsername).toLowerCase());
    if (deal.sellerUsername) known.add(String(deal.sellerUsername).toLowerCase());
  }
  const people = [...outstandingByUser.values()]
    .map((e) => ({ username: e.username, outstandingPi: sumPiAmounts(e.parts), plans: e.refs.size }))
    .filter((e) => e.outstandingPi !== '0')
    .sort((a, b) => Number(b.outstandingPi) - Number(a.outstandingPi))
    .slice(0, 100);
  json(res, 200, {
    admin: { username: ctx.session.username },
    metrics: {
      knownPioneers: known.size,
      installmentPlans: (db().facilities || []).length + (db().sanads || []).length,
      totalInstallmentValuePi: sumPiAmounts(totalParts),
      outstandingPi: sumPiAmounts([...outstandingByUser.values()].flatMap((e) => e.parts)),
      peopleWithOutstanding: people.length,
      directDealsAwaiting: (db().directDeals || []).filter((d) => d.status === 'AWAITING_SELLER').length,
    },
    people,
    bnplReserveUsd: String(db().bnplReserveUsd || '0'),
    bnplOpenValueUsd: (() => {
      let total = 0;
      for (const f of db().facilities || []) {
        if (!f.bnplValueUsd) continue;
        const pending = (f.tranches || []).filter((t) => t.status !== 'paid').length;
        total += (Number(f.bnplValueUsd) * pending) / Math.max(1, (f.tranches || []).length || 1);
      }
      return total.toFixed(2);
    })(),
          reserveStatus: evaluateOrigination({ reserveUsd: String(db().bnplReserveUsd || '0'), openValueUsd: openBnplValueUsd(db().facilities || []) }).status,
    settlement: {
      profiles: (db().settlementProfiles || []).length,
      platformFunded: (db().settlementProfiles || []).filter((p) => p.model === 'PLATFORM_FUNDED').length,
      merchantFunded: (db().settlementProfiles || []).filter((p) => p.model === 'MERCHANT_FUNDED').length,
      instructionsIssued: (db().facilities || []).filter((f) => f.settlementInstruction).length,
      cgPoints: computeCgPoints(db().facilities || []),
    },
    partnersProgram: partnerProgramView(db().settlementProfiles || []),
    revenue: (() => {
      const fees = db().platformFees || [];
      const settled = fees.filter((f) => f.status === 'settled');
      const accrued = fees.filter((f) => f.status === 'accrued');
      const sumPi = (rows) => rows.reduce((a, f) => a + Number(f.feePi || 0), 0);
      const byKind = {};
      for (const f of fees) {
        byKind[f.kind] = byKind[f.kind] || { accruedPi: 0, settledPi: 0 };
        if (f.status === 'settled') byKind[f.kind].settledPi += Number(f.feePi || 0);
        else byKind[f.kind].accruedPi += Number(f.feePi || 0);
      }
      return { accruals: fees.length, settledCount: settled.length, settledPi: Math.round(sumPi(settled) * 100) / 100, accruedPi: Math.round(sumPi(accrued) * 100) / 100, byKind };
    })(),
    live: {
      generatedAt: new Date().toISOString(),
      refreshSeconds: 30,
      note: 'Computed live from sealed evidence on every request — never a stored counter.',
    },
  });
});

// Live Pi reference price (multi-source median: OKX/MEXC/Gate PI/USDT
// + Kraken official PI/USD), public & CORS-readable so
// embeddable widgets and partner apps can quote against the same number
// the server uses. Fail-closed: 502 PRICE_UNAVAILABLE when no fresh or
// cached value exists — never an invented price.
/* Funding pool + seller guarantee (PLATFORM_FUNDED rail). The pool is
   Pi-value accounting (micro-USD): credited from origination reserve
   contributions and mall financing contributions; debited for instant
   merchant payouts. Capped exposure via pool.capUsd. */
route('GET', '/api/bnpl/funding-pool', async (req, res, ctx) => {
  const pool = fundingPool();
  json(res, 200, {
    balanceUsd: pool.balanceUsd,
    capUsd: pool.capUsd || '0',
    openExposureUsd: openFundedExposureUsd(db().facilities || []),
    entries: (pool.entries || []).slice(0, 30),
    rail: 'PI_ONLY',
    note: 'Pool accounting in USD-value terms; settlement always in Pi.',
  });
});
route('POST', '/api/bnpl/funding-pool/contribute', async (req, res, ctx) => {
  if (!ctx.session || !isStoreOwner(ctx.session)) return json(res, 403, { error: 'only the store owner can fund the pool', code: 'OWNER_REQUIRED' });
  if(pi.mode==='live')return json(res,409,{code:'VERIFIED_CAPITAL_REQUIRED',error:'A declared USD balance is not funded Pi. Reconcile an actual segregated capital deposit first.'});
  const body = ctx.body || {};
  const amount = String(body.amountUsd || '0');
  if (!/^\d+(\.\d{1,6})?$/.test(amount) || Number(amount) <= 0) return json(res, 422, { error: 'a positive amountUsd is required', code: 'INVALID_AMOUNT' });
  recordPoolMovement('CREDIT', amount, { kind: 'pool-contribution', by: ctx.session.username });
  save();
  event('bnpl.pool_contributed', { amountUsd: amount, balanceUsd: fundingPool().balanceUsd, actor: ctx.session.username });
  json(res, 200, { balanceUsd: fundingPool().balanceUsd });
});
route('POST', '/api/bnpl/funding-pool/cap', async (req, res, ctx) => {
  if (!ctx.session || !isStoreOwner(ctx.session)) return json(res, 403, { error: 'only the store owner can set the pool cap', code: 'OWNER_REQUIRED' });
  const body = ctx.body || {};
  const cap = String(body.capUsd ?? '0');
  if (!/^\d+(\.\d{1,6})?$/.test(cap)) return json(res, 422, { error: 'capUsd must be a non-negative decimal', code: 'INVALID_CAP' });
  fundingPool().capUsd = cap;
  save();
  json(res, 200, { capUsd: cap });
});
route('GET', '/api/bnpl/guarantee/:facilityId', async (req, res, ctx) => {
  await ensureFreshState();
  const facility = (db().facilities || []).find((f) => f.id === ctx.params.facilityId);
  if (!facility) return json(res, 404, { error: 'facility not found' });
  const meKey = normPiUsername(ctx.session.username);
  const isParty = facility.borrowerUid === ctx.session.uid
    || (facility.merchantId && (db().settlementProfiles || []).some((p) => p.merchantId === facility.merchantId && normPiUsername(p.ownerUsername) === meKey))
    || isStoreOwner(ctx.session);
  if (!isParty) return json(res, 403, { error: 'not a party to this facility', code: 'NOT_A_PARTY' });
  const cover = guaranteeCoverForDefault({ facility, poolBalanceUsd: fundingPool().balanceUsd || '0' });
  json(res, 200, { facilityId: facility.id, guarantee: facility.sellerGuarantee || null, cover, poolBalanceUsd: fundingPool().balanceUsd || '0' });
});

route('GET', '/api/bnpl/price', async (req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  try {
    const live = await getPiPriceUsd();
    json(res, 200, {
      pair: 'PI/USD',
      priceUsd: live.priceUsd,
      source: live.source,
      fetchedAt: new Date(live.fetchedAt).toISOString(),
      sourcesUsed: live.sourcesUsed || [live.source],
      stale: live.stale,
    }, cors);
  } catch (err) {
    json(res, 502, { error: err.message, code: 'PRICE_UNAVAILABLE' }, cors);
  }
});

// Widget auto-registration: when a partner site mounts the BNPL widget it
// beacons its identity here (name, URL, logo, brand color). Entries are
// self-declared and labelled verified:false until a real partner
// application is approved — recorded instantly, never presented as vetted.
route('POST', '/api/partners/widget/register', async (req, res, ctx) => {
  const body = ctx.body || {};
  const name = String(body.name || '').trim().slice(0, 80);
  if (!name) return json(res, 422, { error: 'partner name is required', code: 'INVALID_PARTNER' });
  let url = null;
  if (body.url) {
    try {
      const parsed = new URL(String(body.url));
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('bad protocol');
      url = parsed.origin;
    } catch {
      return json(res, 422, { error: 'url must be an http(s) URL', code: 'INVALID_PARTNER' });
    }
  }
  let logoUrl = null;
  if (body.logoUrl) {
    try {
      const parsedLogo = new URL(String(body.logoUrl).slice(0, 300));
      if (!['http:', 'https:'].includes(parsedLogo.protocol)) throw new Error('bad protocol');
      logoUrl = parsedLogo.href;
    } catch {
      return json(res, 422, { error: 'logoUrl must be an http(s) URL', code: 'INVALID_PARTNER' });
    }
  }
  const primaryColorRaw = body.primaryColor ? String(body.primaryColor).trim() : null;
  if (primaryColorRaw && !/^#[0-9a-fA-F]{6}$/.test(primaryColorRaw)) {
    return json(res, 422, { error: 'primaryColor must be a #rrggbb hex color', code: 'INVALID_PARTNER' });
  }
  const offer = body.offer ? String(body.offer).trim().slice(0, 160) : null;
  if (offer && /[\u0000-\u001f\u007f]/.test(offer)) {
    return json(res, 422, { error: 'offer must be plain text', code: 'INVALID_PARTNER' });
  }
  const category = body.category ? String(body.category).trim().slice(0, 40) : null;
  const merchantId = body.merchantId ? String(body.merchantId).trim().slice(0, 80) : null;
  const origin = body.origin ? String(body.origin).trim().slice(0, 300) : null;
  const key = merchantId || origin || url || name.toLowerCase();
  db().partnerWidgets = db().partnerWidgets || [];
  const nowIso = new Date().toISOString();
  let rec = db().partnerWidgets.find((w) => w.key === key);
  const isNew = !rec;
  if (rec) {
    rec.name = name || rec.name;
    if (url) rec.url = url;
    if (logoUrl) rec.logoUrl = logoUrl;
    if (primaryColorRaw) rec.primaryColor = primaryColorRaw;
    if (offer) rec.offer = offer;
    if (category) rec.category = category;
    rec.lastSeenAt = nowIso;
    rec.mounts = (rec.mounts || 0) + 1;
  } else {
    rec = {
      id: newId('partner'),
      key,
      name,
      url,
      origin,
      merchantId,
      logoUrl,
      primaryColor: primaryColorRaw,
      lang: body.lang ? String(body.lang).trim().slice(0, 8) : null,
      offer,
      category,
      registeredAt: nowIso,
      lastSeenAt: nowIso,
      mounts: 1,
      verified: false,
    };
    db().partnerWidgets.unshift(rec);
  }
  save();
  json(res, 200, { registered: true, newPartner: isNew, id: rec.id, verified: false });
});

// Dual-rail settlement switch registration: a mall/app signs once, every
// tenant inside it registers its own profile (who finances, when/how the
// merchant is paid) under its own Pi session. Self-declared like the
// widget beacon — routes are API-gated by session and tenant-claimed
// once, so a second account cannot hijack or silently rotate a tenant's
// payout destination; rotation requires explicit confirmation and
// applies to future plans only (issued instructions stay frozen).
route('POST', '/api/partners/settlement-profile', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  let normalized;
  try {
    normalized = normalizeSettlementProfile(body, { walletAddress: ctx.session.walletAddress || ctx.session.wallet_address || null });
  } catch (err) {
    return json(res, 422, { error: err.message, code: 'INVALID_SETTLEMENT_PROFILE' });
  }
  db().settlementProfiles = db().settlementProfiles || [];
  const nowIso = new Date().toISOString();
  let rec = db().settlementProfiles.find((p) => p.tenantKey === normalized.tenantKey);
  let created = false;
  if (rec) {
    if (rec.ownerUid !== ctx.session.uid) {
      return json(res, 409, { error: 'this tenant settlement profile is already claimed by another Pioneer account', code: 'TENANT_CLAIMED' });
    }
    const destinationChanged = rec.payout.destination !== normalized.payout.destination;
    if (destinationChanged && body.confirmWalletRotation !== true) {
      return json(res, 422, { error: 'payout destination rotation requires confirmWalletRotation:true (applies to future plans only; issued instructions stay frozen)', code: 'WALLET_ROTATION_CONFIRM_REQUIRED' });
    }
    if (destinationChanged) {
      rec.previousPayoutDestination = rec.payout.destination;
      rec.walletRotatedAt = nowIso;
    }
    if (!rec.settlementAckSecret) rec.settlementAckSecret = randomBytes(24).toString('hex');
    Object.assign(rec, normalized, { updatedAt: nowIso });
  } else {
    created = true;
    // Founding partner program: slots 1..5 pay zero fees forever.
    const slot = (db().settlementProfiles || []).length + 1;
    rec = {
      id: newId('cprofile'),
      ownerUid: ctx.session.uid,
      ownerUsername: ctx.session.username,
      settlementAckSecret: randomBytes(24).toString('hex'),
      previousPayoutDestination: null,
      walletRotatedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      partnerSlot: slot,
      partnerTier: slot <= 5 ? 'FOUNDING' : 'STANDARD',
      ...normalized,
    };
    db().settlementProfiles.unshift(rec);
  }
  save();
  event('settlement-profile.saved', { tenantKey: rec.tenantKey, model: rec.model, actor: ctx.session.username });
  json(res, 200, { profile: rec, created });
});

route('GET', '/api/partners/settlement-profile/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const profiles = (db().settlementProfiles || []).filter((p) => p.ownerUid === ctx.session.uid);
  const facilities = db().facilities || [];
  const pointsByTenant = profiles.map((p) => ({
    tenantKey: p.tenantKey,
    ...computeCgPoints(facilities, { merchantId: p.merchantId, mallId: p.mallId || undefined }),
  }));
  const ownIds = new Set(profiles.map((p) => p.merchantId));
  const points = computeCgPoints(facilities.filter((f) => ownIds.has(f.merchantId)));
  // The tenant's own frozen settlement instructions, including the per-tranche
  // collar ledger: a reserve top-up paid to the seller on a price drop and
  // the surplus sent to the reserve on a price rise are posted here.
  const ownTenantKeys = new Set(profiles.map((p) => p.tenantKey));
  const instructions = facilities
    .filter((f) => f.settlementInstruction && ownTenantKeys.has(f.settlementInstruction.tenantKey))
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 100)
    .map((f) => f.settlementInstruction);
  json(res, 200, { profiles, pointsByTenant, points, instructions });
});

// Licensed settlement partner acknowledgement: the partner that
// executes a non-Pi instruction (fiat/USDT/cash/other chain) confirms
// with the profile's ack secret (shared by the merchant with its
// partner). CoreGuard records the acknowledgement against the frozen
// instruction; it never held the non-Pi funds itself.
route('POST', '/api/partners/settlement-instruction/ack', async (req, res, ctx) => {
  const body = ctx.body || {};
  const instructionId = body.instructionId ? String(body.instructionId) : null;
  const facility = (db().facilities || []).find((f) => f.settlementInstruction?.instructionId === instructionId);
  if (!facility) return json(res, 404, { error: 'settlement instruction not found', code: 'SETTLEMENT_INSTRUCTION_NOT_FOUND' });
  const profile = (db().settlementProfiles || []).find((p) => p.tenantKey === facility.settlementInstruction.tenantKey);
  const provided = Buffer.from(String(req.headers['x-cg-ack-secret'] || ''));
  const expected = Buffer.from(String(profile?.settlementAckSecret || ''));
  if (!expected.length || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return json(res, 401, { error: 'invalid settlement ack secret', code: 'SETTLEMENT_ACK_UNAUTHORIZED' });
  }
  const ackRef = body.ackRef ? String(body.ackRef).trim().slice(0, 120) : null;
  if (!ackRef) return json(res, 422, { error: 'ackRef is required', code: 'INVALID_SETTLEMENT_ACK' });
  facility.settlementInstruction.executionStatus = 'PARTNER_ACKNOWLEDGED';
  facility.settlementInstruction.executionAckRef = ackRef;
  facility.settlementInstruction.acknowledgedAt = new Date().toISOString();
  save();
  event('settlement-instruction.acknowledged', { facilityId: facility.id, instructionId, actor: 'settlement-partner' });
  json(res, 200, { acknowledged: true, instructionId, executionStatus: 'PARTNER_ACKNOWLEDGED', ackRef });
});

// Public partners wall data: widget-registered partners (self-declared,
// verified:false until an application is approved) for the marketing wall.
route('GET', '/api/partners/wall', async (req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  const settlementProfiles = db().settlementProfiles || [];
  const partners = (db().partnerWidgets || []).slice(0, 100).map((w) => {
    const prof = w.merchantId ? settlementProfiles.find((p) => p.merchantId === w.merchantId) : null;
    return {
      name: w.name,
      url: w.url,
      logoUrl: w.logoUrl,
      primaryColor: w.primaryColor,
      registeredAt: w.registeredAt,
      verified: false,
      merchantId: w.merchantId || null,
      offer: w.offer || null,
      category: w.category || null,
      ...(prof ? fundingBadge(prof.model) : { fundingModel: null, badge: null }),
      tier: prof ? (prof.partnerTier || null) : null,
      slot: prof ? (prof.partnerSlot || null) : null,
      feeWaived: prof ? prof.partnerTier === 'FOUNDING' : false,
    };
  });
  json(res, 200, { partners, count: partners.length, program: partnerProgramView(db().settlementProfiles || []) }, cors);
});

route('POST', '/api/bnpl/quote', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const clientPrice = body.referencePriceUsd != null && String(body.referencePriceUsd).trim() !== '';
  if (clientPrice && !clientPriceAllowed(pi.mode)) {
    return json(res, 422, { error: 'a client-declared reference price is not accepted in live mode', code: 'CLIENT_PRICE_FORBIDDEN' });
  }
  try {
    // Reference-price authority: server env (trusted feed) wins; otherwise
    // the live multi-source median when the caller supplies none; a
    // client-declared price is only a fallback for demos and is labelled.
    let referencePriceUsd;
    let priceSource;
    let priceSourcesUsed = null;
    let priceFetchedAt = null;
    let priceDispersionBps = 0;
    if (pi.mode !== 'live' && process.env.PI_BNPL_REFERENCE_PRICE_USD) {
      referencePriceUsd = resolveReferencePrice(body.referencePriceUsd, process.env.PI_BNPL_REFERENCE_PRICE_USD);
      priceSource = 'SERVER_ENV';
    } else if (body.referencePriceUsd != null && String(body.referencePriceUsd).trim() !== '') {
      referencePriceUsd = resolveReferencePrice(body.referencePriceUsd, undefined);
      priceSource = 'CLIENT_DECLARED';
    } else {
      const live = await getPiPriceUsd();
      referencePriceUsd = live.priceUsd;
      priceSource =
        live.source === 'MEDIAN'
          ? live.stale
            ? 'MULTI_SOURCE_STALE'
            : 'MULTI_SOURCE_LIVE'
          : live.stale
            ? `${live.source}_CACHE_STALE`
            : `${live.source}_LIVE`;
      priceSourcesUsed = live.sourcesUsed || null;
      priceFetchedAt = new Date(live.fetchedAt).toISOString();
      priceDispersionBps = live.dispersionBps || 0;
    }
    const termResolution = (body.merchantId || body.mallId) ? resolveSettlementForTerm({ merchantId: body.merchantId, mallId: body.mallId }) : null;
    const requestedTranches = Math.trunc(Number(body.tranches));
    if (termResolution?.maxTermMonths != null && Number.isFinite(requestedTranches) && requestedTranches > termResolution.maxTermMonths) {
      return json(res, 422, {
        error: `requested term ${requestedTranches} months exceeds the settlement profile maximum of ${termResolution.maxTermMonths} months`,
        code: 'TERM_EXCEEDS_PROFILE_MAX',
        maxTermMonths: termResolution.maxTermMonths,
        profileSource: termResolution.source,
      });
    }
    const plan = planBnpl({
      amountUsd: body.amountUsd,
      tranches: body.tranches,
      referencePriceUsd,
      // Band, fee and reserve share are the system's terms: a buyer never
      // sets them. A platform-funded profile adds its term-length uplift.
      feeBps: quoteFeeBps(termResolution, requestedTranches || 0),
    });
    plan.priceFetchedAt = priceFetchedAt || new Date().toISOString();
    plan.expiresAt = new Date(Math.min(Date.now(), Date.parse(plan.priceFetchedAt)) + 30000).toISOString();
    const reserveUsd = String(db().bnplReserveUsd || '0');
    const creditProfile = computeProfile(ctx.session.username);
    const pendingParts = [];
    for (const f of db().facilities || []) {
      if (f.borrowerUid !== ctx.session.uid) continue;
      for (const t of f.tranches || []) if (t.status !== 'paid') pendingParts.push(String(t.amountPi));
    }
    const creditLine = computeShieldTerms({
      settledTranches: creditProfile.settledPayments || 0,
      onTimeStreak: creditProfile.sanads?.repaidOnTime || 0,
      overdue: (creditProfile.sanads?.overdueNow || 0) > 0,
      outstandingPi: sumPiAmounts(pendingParts),
      requestedPi: usdToPiAtPrice({ valueUsd: body.amountUsd, priceUsd: referencePriceUsd }),
      guarantorStakePi: body.guarantorStakePi != null ? String(body.guarantorStakePi) : '0',
    });
    const openValueUsd = openBnplValueUsd(db().facilities || []);
    // Dynamic oracle breaker: rolling price dispersion + venue disagreement
    // can pause new originations before reserve losses accumulate.
    const oracleBreaker = assessOracleVolatility({ samplesUsd: getPriceHistorySnapshot(), dispersionBps: priceDispersionBps });
    const origination = originationGate(plan.valueUsd, oracleBreaker);
    const preview =
      body.priceNowUsd != null
        ? settleInstallment({
            trancheValueUsd: plan.tranches[0].valueUsd,
            referencePriceUsd: plan.referencePriceUsd,
            priceNowUsd: String(body.priceNowUsd),
            bandPct: plan.bandPct,
            reserveBalanceUsd: reserveUsd,
          })
        : null;
    let merchantPayout = null;
    if (body.merchantId || body.mallId) {
      const settlementProfile = termResolution?.effectiveProfile || null;
      merchantPayout = settlementProfile
        ? { ...buildMerchantPayoutPreview({
            profile: settlementProfile,
            valueUsd: plan.valueUsd,
            settledMerchantFundedUsd: settledValueUsdFor(db().facilities || [], { merchantId: settlementProfile.merchantId, model: 'MERCHANT_FUNDED' }),
            termMonths: Number.isFinite(requestedTranches) ? requestedTranches : null,
          }), profileSource: termResolution.source }
        : {
            registered: false,
            merchantId: body.merchantId ? String(body.merchantId) : null,
            mallId: body.mallId ? String(body.mallId) : null,
            note: 'No settlement profile registered for this tenant yet. Customer collar terms are unchanged; the merchant leg settles outside CoreGuard commitment until the tenant registers a profile.',
          };
    }
    const quote = { plan, origination, oracleBreaker, preview, creditLine, priceSource, priceSourcesUsed, priceFetchedAt, merchantPayout, currency: 'PI' };
    // Post-quantum plan attestation: Ed25519 AND ML-DSA-65 over the
    // canonical plan JSON. A failed signing never becomes a fake signature:
    // the quote says pq:null and names the reason.
    try {
      quote.pq = attestBnplPlan({ plan, subject: { uid: ctx.session.uid, username: ctx.session.username } });
    } catch (pqErr) {
      quote.pq = null;
      quote.pqUnavailable = { code: 'PQ_ATTESTATION_FAILED', detail: String(pqErr?.message || pqErr) };
    }
    json(res, 200, quote);
  } catch (err) {
    const unavailable = err?.code === 'PRICE_UNAVAILABLE';
    json(res, unavailable ? 502 : 422, { error: err.message, code: unavailable ? 'PRICE_UNAVAILABLE' : 'INVALID_BNPL' });
  }
});

// The PQ seal on a plan is public evidence: anyone holding the plan and the
// attestation can check it here without an account, and the server pins the
// keys it signs with so a verifier can compare them out of band.
route('GET', '/api/bnpl/pq/keys', async (req, res) => {
  json(res, 200, { currency: 'PI', ...pqPlanPublicKeys() });
});

route('POST', '/api/bnpl/pq/verify', async (req, res, ctx) => {
  const body = ctx.body || {};
  const result = verifyBnplPlanAttestation({ attestation: body.attestation, plan: body.plan });
  json(res, result.decision === 'PASS' ? 200 : 422, { currency: 'PI', ...result });
});

// The borrower's own installment schedule: every facility tranche and
// sanad installment of the caller, unified, with totals. Server-derived
// from settled records only — a Pioneer sees exactly what is owed, when.
// Direct P2P deals: a buyer and a seller who know each other agree a
// purchase on installments through CoreGuard — the seller must hold a
// MERCHANT_FUNDED profile, the buyer names seller + value + term, and
// nothing is financed until the seller accepts. Acceptance originates
// the facility (tranches, frozen settlement instruction, reserve-cover
// credit when opted in) and accrues the platform's direct-deal fee.
// The seller receives each settled tranche on its registered payout;
// the shield/passport machinery covers evasion exactly as on malls.
const normPiUsername = (u) => String(u || '').trim().toLowerCase().replace(/^sandbox[_-]?/, '').replace(/[^a-z0-9]/g, '');

function directDealSellerProfile(sellerKey) {
  return (db().settlementProfiles || []).find(
    (p) => normPiUsername(p.ownerUsername) === sellerKey && p.model === 'MERCHANT_FUNDED'
  ) || null;
}

// Deterministic installment-risk advisory: scores facilities visible to the
// caller from settled evidence and suggests human next actions. It never
// moves money or dates — rescheduling stays a consensual act (ADR-003).
route('GET', '/api/bnpl/risk-advisory', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const url = new URL(req.url, 'http://localhost');
  const facilityId = url.searchParams.get('facilityId');
  const tenant = requestedTenant(req, ctx);
  const visible = (db().facilities || []).filter(
    (f) => f.borrowerUid === ctx.session.uid || (tenant && f.merchantId === tenant.id)
  );
  if (facilityId) {
    const facility = visible.find((f) => f.id === facilityId);
    if (!facility) return json(res, 404, { error: 'facility not found' });
    return json(res, 200, { advisory: assessInstallmentRisk({ facility }) });
  }
  json(res, 200, { advisories: visible.slice(0, 50).map((facility) => assessInstallmentRisk({ facility })) });
});

// Default-prediction stream (deterministic heuristic, 48h horizon).
// Reads the same settled/overdue evidence as the risk advisory and emits a
// per-facility forecast plus a Smart Grace Bridge PROPOSAL. It mutates
// nothing: no date moves and no money moves here (ADR-003).
route('GET', '/api/bnpl/default-prediction', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const tenant = requestedTenant(req, ctx);
  const visible = (db().facilities || []).filter(
    (f) => f.borrowerUid === ctx.session.uid || (tenant && f.merchantId === tenant.id)
  );
  const predictions = visible.slice(0, 50).map((facility) => assessInstallmentRisk({ facility }));
  json(res, 200, {
    generatedAt: new Date().toISOString(),
    horizonHours: 48,
    model: 'deterministic-heuristic-v1',
    autonomous: false,
    autoReschedule: false,
    predictions,
    graceBridgeProposals: predictions
      .filter((p) => p.prediction?.graceBridge?.eligible)
      .map((p) => ({ facilityId: p.facilityId, ...p.prediction.graceBridge })),
  });
});

// Smart Grace Bridge: a consensual due-date extension for one tranche.
// Proposed by borrower or bound seller, applied ONLY after borrower
// acceptance (and seller acceptance when a merchant seller is bound).
// The shift is applied exactly once per proposal id; re-accepting an
// applied bridge is an idempotent replay, never a second shift.
function graceBridges() {
  const state = db();
  if (!Array.isArray(state.graceBridges)) state.graceBridges = [];
  return state.graceBridges;
}
function graceBridgeParty(facility, req, ctx) {
  const meKey = normPiUsername(ctx.session.username);
  const isBorrower = facility.borrowerUid === ctx.session.uid;
  const tenant = requestedTenant(req, ctx);
  const isSellerByTenant = !!tenant && facility.merchantId === tenant.id;
  const sellerUsername = facility.settlementInstruction?.tenantKey
    ? (db().settlementProfiles || []).find((pr) => pr.tenantKey === facility.settlementInstruction.tenantKey)?.ownerUsername || null
    : null;
  const isSeller = isSellerByTenant || (!!sellerUsername && normPiUsername(sellerUsername) === meKey);
  const hasSeller = !!facility.merchantId || !!sellerUsername;
  return { isBorrower, isSeller, hasSeller };
}
function maybeApplyGraceBridge(bridge) {
  if (bridge.status === 'APPLIED') return bridge;
  if (bridge.status !== 'PROPOSED') return bridge;
  if (!(bridge.borrowerAccepted && (bridge.sellerAccepted || !bridge.hasSeller))) return bridge;
  const facility = (db().facilities || []).find((f) => f.id === bridge.facilityId);
  const tranche = (facility?.tranches || []).find((t) => t.seq === bridge.seq);
  if (!facility || !tranche || tranche.status === 'paid' || !tranche.dueDate) {
    bridge.status = 'REJECTED';
    bridge.rejectReason = 'tranche is already settled or no longer exists';
    return bridge;
  }
  tranche.dueDate = new Date(Date.parse(tranche.dueDate) + bridge.days * 86400000).toISOString();
  bridge.status = 'APPLIED';
  bridge.appliedAt = new Date().toISOString();
  bridge.newDueDate = tranche.dueDate;
  event('bnpl.grace_bridge_applied', { bridgeId: bridge.id, facilityId: bridge.facilityId, seq: bridge.seq, days: bridge.days });
  return bridge;
}
route('POST', '/api/bnpl/grace-bridge', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  await ensureFreshState();
  const body = ctx.body || {};
  const facility = (db().facilities || []).find((f) => f.id === String(body.facilityId || ''));
  if (!facility) return json(res, 404, { error: 'facility not found' });
  const party = graceBridgeParty(facility, req, ctx);
  if (!party.isBorrower && !party.isSeller) return json(res, 403, { error: 'only the borrower or the bound seller can propose a grace bridge', code: 'NOT_A_PARTY' });
  const days = Math.trunc(Number(body.days ?? 7));
  if (!Number.isFinite(days) || days < 1 || days > 14) {
    return json(res, 422, { error: 'days must be an integer between 1 and 14', code: 'INVALID_GRACE_DAYS' });
  }
  const seq = body.seq != null ? Math.trunc(Number(body.seq)) : null;
  const tranche =
    (facility.tranches || []).find((t) => t.seq === seq) ||
    (facility.tranches || []).find((t) => t.status !== 'paid' && t.dueDate && Date.parse(t.dueDate) >= Date.now()) ||
    (facility.tranches || []).find((t) => t.status !== 'paid');
  if (!tranche) return json(res, 422, { error: 'no unpaid tranche to extend', code: 'NO_OPEN_TRANCHE' });
  const bridge = {
    id: newId('grace'),
    facilityId: facility.id,
    seq: tranche.seq,
    days,
    status: 'PROPOSED',
    borrowerAccepted: party.isBorrower,
    sellerAccepted: party.isSeller,
    hasSeller: party.hasSeller,
    createdByUid: ctx.session.uid,
    createdByUsername: ctx.session.username,
    createdAt: new Date().toISOString(),
    appliedAt: null,
    newDueDate: null,
  };
  maybeApplyGraceBridge(bridge);
  graceBridges().unshift(bridge);
  save();
  event('bnpl.grace_bridge_proposed', { bridgeId: bridge.id, facilityId: bridge.facilityId, seq: bridge.seq, days });
  json(res, 201, { graceBridge: bridge });
});
route('POST', '/api/bnpl/grace-bridge/:id/accept', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  await ensureFreshState();
  const bridge = graceBridges().find((b) => b.id === ctx.params.id);
  if (!bridge) return json(res, 404, { error: 'grace bridge not found' });
  if (bridge.status === 'APPLIED') return json(res, 200, { graceBridge: bridge, idempotent: true });
  if (bridge.status !== 'PROPOSED') return json(res, 409, { error: 'grace bridge is no longer open', code: 'GRACE_BRIDGE_CLOSED' });
  const facility = (db().facilities || []).find((f) => f.id === bridge.facilityId);
  if (!facility) return json(res, 404, { error: 'facility not found' });
  const party = graceBridgeParty(facility, req, ctx);
  if (party.isBorrower) bridge.borrowerAccepted = true;
  else if (party.isSeller) bridge.sellerAccepted = true;
  else return json(res, 403, { error: 'only the borrower or the bound seller can accept', code: 'NOT_A_PARTY' });
  maybeApplyGraceBridge(bridge);
  save();
  json(res, 200, { graceBridge: bridge });
});
route('POST', '/api/bnpl/grace-bridge/:id/reject', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const bridge = graceBridges().find((b) => b.id === ctx.params.id);
  if (!bridge) return json(res, 404, { error: 'grace bridge not found' });
  if (bridge.status === 'APPLIED') return json(res, 409, { error: 'an applied grace bridge cannot be rejected', code: 'ALREADY_APPLIED' });
  const facility = (db().facilities || []).find((f) => f.id === bridge.facilityId);
  if (!facility) return json(res, 404, { error: 'facility not found' });
  const party = graceBridgeParty(facility, req, ctx);
  if (!party.isBorrower && !party.isSeller) return json(res, 403, { error: 'only the borrower or the bound seller can reject', code: 'NOT_A_PARTY' });
  bridge.status = 'REJECTED';
  bridge.rejectedBy = ctx.session.username;
  bridge.rejectedAt = new Date().toISOString();
  save();
  event('bnpl.grace_bridge_rejected', { bridgeId: bridge.id, facilityId: bridge.facilityId });
  json(res, 200, { graceBridge: bridge });
});

route('POST', '/api/bnpl/direct-deal', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const dealIdemKey = idemKeyOf(req);
  if (dealIdemKey) {
    const priorDeal = (db().directDeals || []).find(
      (d) => d.idemKey === dealIdemKey && d.buyerUid === ctx.session.uid
    );
    if (priorDeal) return json(res, 200, { deal: priorDeal, idempotent: true });
  }
  const clientPrice = body.referencePriceUsd != null && String(body.referencePriceUsd).trim() !== '';
  if (clientPrice && !clientPriceAllowed(pi.mode)) {
    return json(res, 422, { error: 'a client-declared reference price is not accepted in live mode', code: 'CLIENT_PRICE_FORBIDDEN' });
  }
  const sellerKey = normPiUsername(body.sellerUsername);
  if (!sellerKey) return json(res, 422, { error: 'sellerUsername is required', code: 'INVALID_DIRECT_DEAL' });
  if (sellerKey === normPiUsername(ctx.session.username)) {
    return json(res, 422, { error: 'buyer and seller cannot be the same Pioneer', code: 'SELF_DEAL_FORBIDDEN' });
  }
  const sellerProfile = directDealSellerProfile(sellerKey);
  if (!sellerProfile) {
    return json(res, 422, { error: 'seller has no merchant-funded settlement profile yet — they must register one before accepting direct deals', code: 'SELLER_PROFILE_REQUIRED' });
  }
  const termMonths = Math.trunc(Number(body.tranches));
  if (!Number.isFinite(Number(body.tranches)) || termMonths < 2 || termMonths > 36) {
    return json(res, 422, { error: 'tranches must be an integer in [2, 36]', code: 'INVALID_DIRECT_DEAL' });
  }
  const mallDefault = sellerProfile.mallId
    ? (db().settlementProfiles || []).find((p) => p.tenantKey === `${sellerProfile.mallId}/__default__`)
    : null;
  const ceiling = Math.min(sellerProfile.maxTermMonths ?? 12, mallDefault?.maxTermMonths ?? 36);
  if (termMonths > ceiling) {
    return json(res, 422, { error: `requested term ${termMonths} months exceeds the seller maximum of ${ceiling} months`, code: 'TERM_EXCEEDS_PROFILE_MAX', maxTermMonths: ceiling });
  }
  let referencePriceUsd;
  let priceSource;
  let priceFetchedAt = new Date().toISOString();
  try {
    if (pi.mode !== 'live' && process.env.PI_BNPL_REFERENCE_PRICE_USD) {
      referencePriceUsd = resolveReferencePrice(body.referencePriceUsd, process.env.PI_BNPL_REFERENCE_PRICE_USD);
      priceSource = 'SERVER_ENV';
    } else if (body.referencePriceUsd != null && String(body.referencePriceUsd).trim() !== '') {
      referencePriceUsd = resolveReferencePrice(body.referencePriceUsd, undefined);
      priceSource = 'CLIENT_DECLARED';
    } else {
      const live = await getPiPriceUsd();
      referencePriceUsd = live.priceUsd;
      priceFetchedAt = new Date(live.fetchedAt).toISOString();
      priceSource = live.source === 'MEDIAN' ? 'MULTI_SOURCE_LIVE' : `${live.source}_LIVE`;
    }
    const preview = buildMerchantPayoutPreview({
      profile: sellerProfile,
      valueUsd: String(body.amountUsd),
      settledMerchantFundedUsd: settledValueUsdFor(db().facilities || [], { merchantId: sellerProfile.merchantId, model: 'MERCHANT_FUNDED' }),
      termMonths,
    });
    db().directDeals = db().directDeals || [];
    const deal = {
      id: newId('deal'),
      idemKey: dealIdemKey || undefined,
      buyerUid: ctx.session.uid,
      buyerUsername: ctx.session.username,
      buyerWallet: ctx.session.walletAddress || ctx.session.wallet_address || null,
      sellerUsername: sellerProfile.ownerUsername,
      sellerKey,
      sellerMerchantId: sellerProfile.merchantId,
      mallId: sellerProfile.mallId || null,
      item: String(body.item || 'Direct purchase').trim().slice(0, 120),
      valueUsd: preview.totalValueUsd,
      referencePriceUsd,
      priceSource,
      priceFetchedAt,
      expiresAt: new Date(Date.parse(priceFetchedAt) + 30000).toISOString(),
      tranches: termMonths,
      feeBps: preview.fees.engineFeeBps,
      feeUsd: preview.fees.engineFeeUsd,
      status: 'AWAITING_SELLER',
      facilityId: null,
      createdAt: new Date().toISOString(),
      acceptedAt: null,
    };
    db().directDeals.unshift(deal);
    save();
    event('direct-deal.created', { dealId: deal.id, actor: ctx.session.username });
    json(res, 201, { deal });
  } catch (err) {
    const unavailable = err?.code === 'PRICE_UNAVAILABLE';
    json(res, unavailable ? 502 : 422, { error: err.message, code: unavailable ? 'PRICE_UNAVAILABLE' : 'INVALID_DIRECT_DEAL' });
  }
});

route('POST', '/api/bnpl/direct-deal/accept', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  await ensureFreshState();
  const body = ctx.body || {};
  const deal = (db().directDeals || []).find((d) => d.id === String(body.dealId || ''));
  if (!deal) return json(res, 404, { error: 'direct deal not found', code: 'DEAL_NOT_FOUND' });
  if (normPiUsername(ctx.session.username) !== deal.sellerKey) {
    return json(res, 403, { error: 'only the named seller can accept this deal', code: 'NOT_THE_SELLER' });
  }
  if (deal.status !== 'AWAITING_SELLER') {
    return json(res, 409, { error: 'deal is no longer awaiting acceptance', code: 'DEAL_NOT_AWAITING_ACCEPTANCE' });
  }
  const sellerProfile = directDealSellerProfile(deal.sellerKey);
  if (!sellerProfile) return json(res, 422, { error: 'seller profile no longer exists', code: 'SELLER_PROFILE_REQUIRED' });
  if (!deal.expiresAt || !Number.isFinite(Date.parse(deal.expiresAt)) || Date.parse(deal.expiresAt) <= Date.now()) {
    return json(res, 422, { error: 'The deal price expired. Ask the buyer for a fresh proposal.', code: 'QUOTE_EXPIRED' });
  }
  const gate = originationGate(deal.valueUsd);
  if (!gate.acceptsNewOriginations) return json(res, 422, { error: 'New plans are paused until the collected reserve is sufficient.', code: 'ORIGINATION_PAUSED', origination: gate });
  const amountPi = Number(usdToPiAtPrice({ valueUsd: deal.valueUsd, priceUsd: deal.referencePriceUsd }));
  if (!Number.isFinite(amountPi) || amountPi <= 0 || amountPi > 10000) {
    return json(res, 422, { error: 'deal value converts outside the facility limit', code: 'INVALID_DIRECT_DEAL' });
  }
  const terms = facilityTermsFor(computeProfile(deal.buyerUsername), 'purchase', amountPi);
  if (!terms.eligible) {
    return json(res, 422, { error: 'buyer is not eligible for a facility at this time', code: 'BUYER_NOT_ELIGIBLE', eligibility: terms });
  }
  const tenant = defaultTenant();
  const parts = splitAmount(Math.round(amountPi * 100) / 100, deal.tranches);
  const facilityId = newId('facility');
  const tranches = parts.map((part, i) => {
    const invoice = {
      id: newId('inv'),
      label: `${deal.item} — direct deal tranche ${i + 1}/${deal.tranches}`.slice(0, 120),
      memo: `Direct deal ${deal.id} tranche ${i + 1}`.slice(0, 120),
      amountPi: part,
      kind: 'direct-deal-tranche',
      active: true,
      tenantId: tenant.id,
      createdBy: deal.buyerUid,
      facilityId,
      createdAt: new Date().toISOString(),
    };
    db().invoices.unshift(invoice);
    return {
      seq: i + 1,
      amountPi: part,
      dueDate: new Date(Date.now() + (i + 1) * 30 * 86400000).toISOString(),
      invoiceId: invoice.id,
      status: 'pending',
      paidAt: null,
      receiptId: null,
    };
  });
  const settledMerchantFundedUsd = settledValueUsdFor(db().facilities || [], { merchantId: sellerProfile.merchantId, model: 'MERCHANT_FUNDED' });
  const preview = buildMerchantPayoutPreview({ profile: sellerProfile, valueUsd: deal.valueUsd, settledMerchantFundedUsd, termMonths: deal.tranches });
  const facility = {
    id: facilityId,
    itemTitle: productName(deal.item),
    borrowerUid: deal.buyerUid,
    borrowerUsername: deal.buyerUsername,
    payerWallet: deal.buyerWallet || null,
    purpose: 'purchase',
    totalPi: Math.round(amountPi * 100) / 100,
    tranches,
    status: 'active',
    collateralPi: terms.collateralPi,
    guarantorRequired: terms.guarantorRequired,
    createdAt: new Date().toISOString(),
    completedAt: null,
    bnplValueUsd: deal.valueUsd,
    bnplReferencePriceUsd: deal.referencePriceUsd,
    settlementModel: 'MERCHANT_FUNDED',
    merchantId: sellerProfile.merchantId,
    mallId: sellerProfile.mallId || null,
    directDealId: deal.id,
    settlementInstruction: buildSettlementInstruction({ profile: sellerProfile, facilityId, valueUsd: deal.valueUsd, settledMerchantFundedUsd, termMonths: deal.tranches }),
  };
  if (preview.fees.reserveContributionUsd !== '0') {
    db().bnplReserveUsd = addUsd(String(db().bnplReserveUsd || '0'), preview.fees.reserveContributionUsd);
  }
  db().facilities.unshift(facility);
  accruePlatformFee({
    kind: 'direct-deal',
    dedupeKey: `direct-deal:${deal.id}`,
    fromUsername: deal.sellerUsername,
    grossPi: facility.totalPi,
    flatPi: Number(usdToPiAtPrice({ valueUsd: preview.fees.engineFeeUsd, priceUsd: deal.referencePriceUsd })),
  });
  deal.status = 'ACCEPTED';
  deal.facilityId = facilityId;
  deal.acceptedAt = new Date().toISOString();
  save();
  event('direct-deal.accepted', { dealId: deal.id, facilityId, actor: ctx.session.username });
  json(res, 200, { deal, facility: facilityView(facility), firstPayPath: `/app?invoice=${tranches[0].invoiceId}` });
});

route('GET', '/api/bnpl/direct-deals/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const mine = (db().directDeals || []).filter(
    (d) => d.buyerUid === ctx.session.uid || normPiUsername(d.sellerUsername) === normPiUsername(ctx.session.username)
  );
  json(res, 200, { deals: mine });
});

// Early settlement: pay the next installment early, or all remaining
// installments in one Pi payment — at the SAME agreed terms, with zero
// early-settlement fee (competitors charge for this; we reward it with
// the standard early-repay credit on the settled tranches instead).
// 'next' returns the earliest pending tranche's existing invoice;
// 'all' creates (or reuses) one consolidated payoff invoice that, on
// settlement, marks every remaining tranche paid.
route('POST', '/api/bnpl/subscription-rail', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const facility = (db().facilities || []).find((f) => f.id === String(body.facilityId || ''));
  if (!facility) return json(res, 404, { error: 'facility not found', code: 'FACILITY_NOT_FOUND' });
  if (facility.borrowerUid !== ctx.session.uid) {
    return json(res, 403, { error: 'only the borrower can plan the subscription rail for this facility', code: 'NOT_THE_BORROWER' });
  }
  const rail = facility.subscriptionRail || planBnplSubscriptionRail({
    facilityId: facility.id,
    tranches: facility.tranches || [],
    intervalDays: body.intervalDays != null ? Number(body.intervalDays) : 30,
    serviceId: body.serviceId != null ? Number(body.serviceId) : null,
    serviceName: body.serviceName || null,
  });
  json(res, 200, { rail });
});

route('POST', '/api/bnpl/early-settle', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const facility = (db().facilities || []).find((f) => f.id === String(body.facilityId || ''));
  if (!facility) return json(res, 404, { error: 'facility not found', code: 'FACILITY_NOT_FOUND' });
  if (facility.borrowerUid !== ctx.session.uid) {
    return json(res, 403, { error: 'only the borrower can early-settle this plan', code: 'NOT_THE_BORROWER' });
  }
  const pending = (facility.tranches || []).filter((t) => t.status !== 'paid').sort((a, b) => a.seq - b.seq);
  if (!pending.length) return json(res, 409, { error: 'nothing left to settle early', code: 'NOTHING_TO_SETTLE_EARLY' });
  const mode = String(body.mode || 'next') === 'all' ? 'all' : 'next';
  let priced;
  try { priced = await priceFacilityLines(facility, mode === 'next' ? [pending[0]] : pending); }
  catch (err) { return json(res, 502, { error: err.message, code: err.code || 'PRICE_UNAVAILABLE' }); }
  if (mode === 'next') {
    const t = pending[0];
    return json(res, 200, {
      mode,
      earlySettlementFeePi: '0',
      policy: 'no-early-settlement-penalty',
      tranche: { seq: t.seq, amountPi: priced.totalPi, dueDate: t.dueDate, invoiceId: t.invoiceId },
      remainingTranches: pending.length,
      firstPayPath: `/app?invoice=${t.invoiceId}`,
    });
  }
  const remainingPi = priced.totalPi;
  let payoff = (db().invoices || []).find((i) => i.kind === 'bnpl-early-payoff' && i.facilityId === facility.id && i.active);
  // A total issued before another payment is out of date: retire it.
  if (payoff && Number(payoff.amountPi) !== remainingPi) {
    payoff.active = false;
    payoff = null;
  }
  if (!payoff) {
    payoff = {
      id: newId('inv'),
      label: `Early payoff — all remaining installments`.slice(0, 120),
      memo: `Early payoff for facility ${facility.id}`.slice(0, 120),
      amountPi: remainingPi,
      tranchesCovered: pending.map(t => t.seq),
      payoffLines: priced.lines,
      kind: 'bnpl-early-payoff',
      active: true,
      tenantId: defaultTenant().id,
      createdBy: ctx.session.uid,
      facilityId: facility.id,
      createdAt: new Date().toISOString(),
    };
    db().invoices.unshift(payoff);
    save();
  }
  payoff.tranchesCovered = pending.map(t => t.seq);
  payoff.payoffLines = priced.lines;
  save();
  event('facility.early_payoff_requested', { facilityId: facility.id, mode, remainingPi, actor: ctx.session.username });
  json(res, 200, {
    mode,
    earlySettlementFeePi: '0',
    policy: 'no-early-settlement-penalty',
    payoffInvoiceId: payoff.id,
    amountPi: remainingPi,
    tranchesCovered: pending.map((t) => t.seq),
    remainingTranches: pending.length,
    firstPayPath: `/app?invoice=${payoff.id}`,
  });
});

// Pi in-app notification consent + schedule reads. Consent is the
// user's explicit choice inside our app (one tap, alongside the Pi
// `in_app_notifications` scope granted at sign-in); DUE_SOON (14h)
// + SETTLED notices cover both directions. Without consent or a
// server API key, dispatch records SIMULATED entries with the exact
// would-be payload — never faked as delivered.
route('POST', '/api/bnpl/notifications/opt-in', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  db().notificationConsents ??= {};
  const key = notificationUsername(ctx.session.username);
  const enabled = ctx.body?.enabled === true;
  if (enabled && ctx.body?.consentExplained !== true) return json(res, 422, { code:'CONSENT_REQUIRED', error:'Confirm reminder consent after reading what it permits' });
  const hours = [14, 24, 48, 72].includes(Number(ctx.body?.leadHours)) ? Number(ctx.body.leadHours) : 14;
  const language = reminderLanguages.includes(ctx.body?.language) ? ctx.body.language : 'en';
  if (enabled) db().notificationConsents[key] = { enabled: true, leadHours: hours, language, consentVersion:'due-overdue-v1', at: new Date().toISOString(), uid: ctx.session.uid };
  else delete db().notificationConsents[key];
  save();
  json(res, 200, { enabled, username: ctx.session.username });
});

route('GET', '/api/bnpl/notifications/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const key = notificationUsername(ctx.session.username);
  const schedule = installmentSchedule(db(), { username: key, network: pi.network });
  const delivery = Object.values(db().installmentNotificationDelivery || {}).filter((d) => d.recipientUsername === key).map(({ recipientUsername, userUid, ...d }) => d).sort((a,b) => String(b.plannedAt).localeCompare(String(a.plannedAt))).slice(0, 50);
  json(res, 200, { consent: (db().notificationConsents || {})[key] || null, schedule, delivery,
    deliveryReady: pi.mode === 'live' && (!process.env.VERCEL || STORE_BACKEND === 'postgres'),
    schedulerConfigured: Boolean(process.env.CRON_SECRET) && process.env.PI_INSTALLMENT_SCHEDULER_ENABLED === '1' && process.env.PI_INSTALLMENT_DELIVERY_TESTED === '1', network: pi.network });
});

// One claim is committed before external delivery. A crash after acceptance
// leaves SENDING (uncertain), not a blind retry that could notify twice.
// Permanent, database-enforced claim: ambiguous sends stay locked for investigation.
async function claimExternalAction(key) {
 if(STORE_BACKEND!=='postgres')return true; // disposable/single-writer tests
 const result=await pgQuery('INSERT INTO leases(name,owner,expires_at) VALUES($1,$2,$3) ON CONFLICT(name) DO NOTHING RETURNING name',[`external:${pi.network}:${key}`,INSTANCE,Number.MAX_SAFE_INTEGER]);
 return result.rows.length===1;
}
let notificationDispatchBusy = false;
async function sendInstallmentReminders(username = null) {
  if (notificationDispatchBusy) return { busy: true, attempted: 0 };
  if (process.env.PI_INSTALLMENT_SCHEDULER_ENABLED !== '1' || process.env.PI_INSTALLMENT_DELIVERY_TESTED !== '1') return { activationPending:true, attempted:0 };
  if (pi.mode !== 'live') return { mode: 'sandbox', attempted: 0 };
  if (process.env.VERCEL && STORE_BACKEND !== 'postgres') return { storageRequired: true, attempted: 0 };
  notificationDispatchBusy = true;
  try {
    const now = Date.now();
    db().installmentNotificationDelivery ??= {};
    const candidates = dueNotifications(installmentSchedule(db(), { username, network: pi.network }), db().installmentNotificationDelivery, now).slice(0, 24);
    const entries=[];for(const e of candidates)if(await claimExternalAction('reminder:'+notificationKey(e,pi.network)))entries.push(e);
    if (!entries.length) return { attempted: 0 };
    for (const e of entries) db().installmentNotificationDelivery[notificationKey(e, pi.network)] = {
      ...e, status: 'SENDING', plannedAt: new Date(now).toISOString(), attempts: (db().installmentNotificationDelivery[notificationKey(e, pi.network)]?.attempts || 0) + 1,
    };
    save();
    await flushStorage();
    const consents = Object.fromEntries(entries.map((e) => [e.recipientUsername, true]));
    const results = await dispatchPiNotifications({ entries, consents, apiKey: process.env.PI_API_KEY || '', base: process.env.PI_PLATFORM_BASE || 'https://api.minepi.com', now });
    for (let i=0; i<entries.length; i++) {
      const e = entries[i]; const key = notificationKey(e, pi.network);
      db().installmentNotificationDelivery[key] = { ...db().installmentNotificationDelivery[key], ...results[i] };
    }
    save();
    await flushStorage();
    return { attempted: results.length, sent: results.filter((d) => d.status === 'SENT').length };
  } finally { notificationDispatchBusy = false; }
}
// A rehearsal neither saves consent nor contacts Pi. Use it before enabling.
route('POST', '/api/bnpl/notifications/preview', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error:'Pi session required' });
  const key = notificationUsername(ctx.session.username);
  const hours = [14,24,48,72].includes(Number(ctx.body?.leadHours)) ? Number(ctx.body.leadHours) : 24;
  const language = reminderLanguages.includes(ctx.body?.language) ? ctx.body.language : 'en';
  const state = { ...db(), notificationConsents:{ [key]:{ enabled:true, uid:ctx.session.uid, leadHours:hours, language } } };
  const entries = installmentSchedule(state, { username:key, network:pi.network });
  json(res, 200, { simulation:true, sent:0, consentSaved:false, network:pi.network, entries:entries.slice(0,30), eligibleNow:dueNotifications(entries).length });
});
// Explicit one-message test, independent of the schedule. Never pays anything.
route('POST','/api/bnpl/notifications/test',async(req,res,ctx)=>{
 if(!ctx.session)return json(res,401,{error:'Pi session required'});
 if(ctx.body?.consentExplained!==true)return json(res,422,{code:'CONSENT_REQUIRED'});
 if(pi.mode!=='live'||(process.env.VERCEL&&STORE_BACKEND!=='postgres'))return json(res,503,{code:'DELIVERY_CONFIGURATION_REQUIRED'});
 const key=notificationUsername(ctx.session.username),id=pi.network+'|'+ctx.session.uid;
 db().notificationTests??={};
 if(db().notificationTests[id])return json(res,200,{test:db().notificationTests[id],idempotent:true});
 const language=reminderLanguages.includes(ctx.body?.language)?ctx.body.language:'en';
 if(!await claimExternalAction('notification-test:'+id))return json(res,409,{code:'TEST_ALREADY_CLAIMED'});
 const state={facilities:[{id:'self-test',borrowerUsername:key,itemTitle:'CoreGuard',tranches:[{seq:1,amountPi:'0',dueDate:new Date(Date.now()+3600000).toISOString()}]}],notificationConsents:{[key]:{enabled:true,uid:ctx.session.uid,language}}};
 const entry={...installmentSchedule(state,{username:key,network:pi.network})[0],...testNotificationCopy(language)};
 db().notificationTests[id]={status:'SENDING',network:pi.network,at:new Date().toISOString()};save();await flushStorage();
 const [result]=await dispatchPiNotifications({entries:[entry],consents:{[key]:true},apiKey:process.env.PI_API_KEY,base:process.env.PI_PLATFORM_BASE||'https://api.minepi.com'});
 db().notificationTests[id]={status:result.status,network:pi.network,at:result.plannedAt};save();await flushStorage();
 json(res,200,{test:db().notificationTests[id],paymentMade:false});
});
route('POST', '/api/bnpl/notifications/check', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  json(res, 200, await sendInstallmentReminders(notificationUsername(ctx.session.username)));
});
// External scheduler: no cookies or public data. Configure separately per lane.
route('GET', '/api/cron/installment-reminders', async (req, res) => {
  const expected = Buffer.from(String(process.env.CRON_SECRET || ''));
  const provided = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer /, ''));
  if (!expected.length || expected.length !== provided.length || !timingSafeEqual(expected, provided)) return json(res, 401, { error: 'Scheduler authorization required' });
  json(res, 200, await sendInstallmentReminders());
});

/** A Pi public wallet address (G…, 56 chars) or null — the installments
 *  dashboard shows a recorded address or nothing, never a guess. */
const publicWalletOrNull = (value) => (typeof value === 'string' && /^G[A-Z2-7]{55}$/.test(value.trim()) ? value.trim() : null);

route('GET', '/api/bnpl/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const installments = [];
  const outstandingParts = [];
  const meKey = normPiUsername(ctx.session.username);
  const receivableParts = [];
  for (const facility of db().facilities || []) {
    const isBorrower = facility.borrowerUid === ctx.session.uid;
    const isSeller = facility.merchantId &&
      (db().settlementProfiles || []).some((pr) => pr.merchantId === facility.merchantId && normPiUsername(pr.ownerUsername) === meKey);
    // The seller behind a facility lives in its frozen instruction.
    const sellerUsername = facility.settlementInstruction?.tenantKey
      ? (db().settlementProfiles || []).find((pr) => pr.tenantKey === facility.settlementInstruction.tenantKey)?.ownerUsername || null
      : (db().settlementProfiles || []).find((pr) => pr.merchantId === facility.merchantId)?.ownerUsername || null;
    const isSellerByInstruction = !!sellerUsername && normPiUsername(sellerUsername) === meKey;
    if (!isBorrower && !isSeller && !isSellerByInstruction) continue;
    const direction = isBorrower ? 'OWE' : 'OWED';
    // Display-only context for the installments dashboard: what was bought
    // and the counterparty's public wallet, when one was recorded. Unknown
    // stays null — never guessed.
    const sellerProfile = facility.settlementInstruction?.tenantKey
      ? (db().settlementProfiles || []).find((pr) => pr.tenantKey === facility.settlementInstruction.tenantKey) || null
      : (db().settlementProfiles || []).find((pr) => pr.merchantId === facility.merchantId) || null;
    const facilityDeal = facility.directDealId ? (db().directDeals || []).find((d) => d.id === facility.directDealId) || null : null;
    const facilityItemTitle = facility.itemTitle || facilityDeal?.item || facility.subscriptionRail?.serviceName || null;
    const facilityWallet = publicWalletOrNull(
      isBorrower ? (sellerProfile?.payout?.asset === 'PI' ? sellerProfile.payout.destination : null) : facility.payerWallet,
    );
    for (const tranche of facility.tranches || []) {
      installments.push({
        source: 'facility',
        refId: facility.id,
        seq: tranche.seq,
        amountPi: String(tranche.amountPi),
        dueDate: tranche.dueDate,
        status: tranche.status,
        receiptId: tranche.receiptId || null,
        invoiceId: tranche.invoiceId || null,
        paidAt: tranche.paidAt || null,
        itemTitle: facilityItemTitle,
        counterpartyWallet: facilityWallet,
        direction,
        counterpartyUsername: isBorrower ? sellerUsername : facility.borrowerUsername || null,
        merchantId: facility.merchantId || null,
        mallId: facility.mallId || null,
        title: facility.directDealId ? 'Direct deal purchase' : facility.merchantId ? 'Merchant purchase' : 'Installment plan',
        bnpl: !!facility.bnplValueUsd,
      });
      if (tranche.status !== 'paid') {
        if (direction === 'OWE') outstandingParts.push(String(tranche.amountPi));
        else receivableParts.push(String(tranche.amountPi));
      }
    }
  }
  for (const sanad of db().sanads || []) {
    const isBorrower = sanad.borrowerUid === ctx.session.uid || sameUsername(sanad.borrowerUsername, ctx.session.username);
    const isLender = sanad.lenderUid === ctx.session.uid || sameUsername(sanad.lenderUsername, ctx.session.username);
    if (!isBorrower && !isLender) continue;
    const direction = isBorrower ? 'OWE' : 'OWED';
    const counterpartyUsername = isBorrower ? sanad.lenderUsername || null : sanad.borrowerUsername || null;
    const sanadWallet = publicWalletOrNull(isBorrower ? sanad.lenderWalletAddress : sanad.borrowerWalletAddress);
    const sanadItemTitle = sanad.note ? String(sanad.note).slice(0, 120) : null;
    const list = sanad.installments && sanad.installments.length ? sanad.installments : null;
    if (list) {
      list.forEach((inst, i) => {
        installments.push({
          source: 'sanad',
          refId: sanad.id,
          seq: inst.seq || i + 1,
          amountPi: String(inst.amountPi),
          dueDate: inst.dueDate,
          status: inst.status,
          receiptId: inst.receiptId || sanad.repaidReceiptId || null,
          invoiceId: inst.invoiceId || null,
          paidAt: inst.paidAt || null,
          itemTitle: sanadItemTitle,
          counterpartyWallet: sanadWallet,
          direction,
          counterpartyUsername,
          title: 'Sanad promise',
        });
      });
    } else {
      installments.push({
        source: 'sanad',
        refId: sanad.id,
        seq: 1,
        amountPi: String(sanad.amountPi),
        dueDate: sanad.dueDate || null,
        status: sanad.status === 'repaid' ? 'paid' : 'pending',
        receiptId: sanad.repaidReceiptId || null,
        invoiceId: sanad.repayInvoiceId || null,
        paidAt: sanad.repaidAt || null,
        itemTitle: sanadItemTitle,
        counterpartyWallet: sanadWallet,
        direction,
        counterpartyUsername,
        title: 'Sanad promise',
      });
    }
    if (sanad.status !== 'repaid') {
      if (direction === 'OWE') outstandingParts.push(String(sanadView(sanad).unpaidPi));
      else receivableParts.push(String(sanadView(sanad).unpaidPi));
    }
  }
  // Store installment plans (bought or sold in the Pioneer store) join the
  // same dashboard, so one page shows every installment a Pioneer owes or
  // is owed. Read-only: nothing here changes a plan or a payment.
  for (const plan of db().plans || []) {
    const isBuyer = plan.buyerUid === ctx.session.uid;
    const isSeller = plan.sellerUid === ctx.session.uid;
    if ((!isBuyer && !isSeller) || plan.status === 'cancelled') continue;
    const direction = isBuyer ? 'OWE' : 'OWED';
    const planItem = (db().storeItems || []).find((i) => i.id === plan.itemId);
    (plan.installments || []).forEach((inst, i) => {
      installments.push({
        source: 'plan',
        refId: plan.id,
        seq: inst.seq || i + 1,
        amountPi: String(inst.amountPi),
        dueDate: inst.dueDate || null,
        status: inst.status,
        receiptId: inst.receiptId || null,
        invoiceId: inst.invoiceId || null,
        paidAt: inst.paidAt || null,
        itemTitle: plan.itemTitle || planItem?.title || null,
        counterpartyWallet: null,
        direction,
        counterpartyUsername: (isBuyer ? plan.sellerUsername : plan.buyerUsername) || null,
        title: 'Store purchase',
      });
      if (inst.status !== 'paid') {
        if (direction === 'OWE') outstandingParts.push(String(inst.amountPi));
        else receivableParts.push(String(inst.amountPi));
      }
    });
  }
  // Read-only evidence fields, only after party filtering above.
  const receiptEvidence = allReceipts();
  for (const inst of installments) Object.assign(inst, installmentEvidence(inst, db().payments || [], db().refunds || [], receiptEvidence));
  installments.sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
  const pending = installments.filter((i) => i.status !== 'paid' && i.status !== 'covered');
  // Grouped by source plan (each facility / sanad appears on its own), so a
  // Pioneer paying many places sees each plan's count, balance and next due.
  const groupsByKey = new Map();
  for (const inst of installments) {
    const key = `${inst.source}:${inst.refId}`;
    if (!groupsByKey.has(key)) {
      groupsByKey.set(key, { source: inst.source, refId: inst.refId, count: 0, outstandingPi: '0', nextDueDate: null, installments: [] });
    }
    const g = groupsByKey.get(key);
    g.count += 1;
    g.installments.push(inst);
  }
  const groups = [...groupsByKey.values()].map((g) => {
    const pendingG = g.installments.filter((i) => i.status !== 'paid' && i.status !== 'covered');
    const first = g.installments[0] || {};
    return {
      ...g,
      direction: first.direction || 'OWE',
      counterpartyUsername: first.counterpartyUsername || null,
      merchantId: first.merchantId || null,
      mallId: first.mallId || null,
      title: first.title || (g.source === 'sanad' ? 'Sanad promise' : 'Installment plan'),
      itemTitle: first.itemTitle || null,
      counterpartyWallet: first.counterpartyWallet || null,
      totalPi: sumPiAmounts(g.installments.map((i) => i.amountPi)),
      paidPi: sumPiAmounts(g.installments.filter((i) => i.status === 'paid' || i.status === 'covered').map((i) => i.amountPi)),
      overdueCount: pendingG.filter((i) => i.dueDate && Date.parse(i.dueDate) < Date.now()).length,
      paidCount: g.installments.filter((i) => i.status === 'paid' || i.status === 'covered').length,
      outstandingPi: sumPiAmounts(pendingG.map((i) => i.amountPi)),
      nextDueDate: pendingG[0]?.dueDate || null,
    };
  });
  const owePending = pending.filter((i) => (i.direction || 'OWE') === 'OWE');
  const owedPending = pending.filter((i) => i.direction === 'OWED');
  // Dashboard roll-ups (display only): what has already moved, and what
  // falls due inside the next 30 days in each direction.
  const settledRows = installments.filter((i) => i.status === 'paid' || i.status === 'covered');
  const horizon = Date.now() + 30 * 86400000;
  const within30 = (i) => i.dueDate && Date.parse(i.dueDate) <= horizon;
  json(res, 200, {
    installments,
    groups,
    totals: {
      count: installments.length,
      paidCount: installments.length - pending.length,
      outstandingPi: sumPiAmounts(outstandingParts),
      receivablePi: sumPiAmounts(receivableParts),
      nextDueDate: owePending[0]?.dueDate || null,
      nextReceivableDate: owedPending[0]?.dueDate || null,
      paidPi: sumPiAmounts(settledRows.filter((i) => (i.direction || 'OWE') === 'OWE').map((i) => i.amountPi)),
      receivedPi: sumPiAmounts(settledRows.filter((i) => i.direction === 'OWED').map((i) => i.amountPi)),
      dueNext30Pi: sumPiAmounts(owePending.filter(within30).map((i) => i.amountPi)),
      receivableNext30Pi: sumPiAmounts(owedPending.filter(within30).map((i) => i.amountPi)),
      owePendingCount: owePending.length,
      owedPendingCount: owedPending.length,
    },
  });
});

route('POST', '/api/finance/shield/passport', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const settlements = [];
  const outstandingParts = [];
  for (const facility of db().facilities || []) {
    if (facility.borrowerUid !== ctx.session.uid) continue;
    for (const tranche of facility.tranches || []) {
      if (tranche.status === 'paid') {
        settlements.push({
          receiptId: tranche.receiptId || `${facility.id}:${tranche.seq}`,
          amountPi: String(tranche.amountPi),
          settledAt: tranche.paidAt,
          onTime: Boolean(tranche.paidAt && tranche.dueDate && Date.parse(tranche.paidAt) <= Date.parse(tranche.dueDate) + 86400000),
        });
      } else {
        outstandingParts.push(String(tranche.amountPi));
      }
    }
  }
  for (const sanad of db().sanads || []) {
    if (sanad.borrowerUid !== ctx.session.uid && !sameUsername(sanad.borrowerUsername, ctx.session.username)) continue;
    for (const [index, installment] of (sanad.installments || []).entries()) {
      if (installment.status === 'paid') {
        settlements.push({
          receiptId: installment.receiptId || sanad.repaidReceiptId || `${sanad.id}:${index + 1}`,
          amountPi: String(installment.amountPi),
          settledAt: installment.paidAt,
          onTime: Boolean(installment.paidAt && installment.dueDate && Date.parse(installment.paidAt) <= Date.parse(installment.dueDate) + 86400000),
        });
      }
    }
    const unpaid = sanadView(sanad).unpaidPi;
    if (unpaid > 0) outstandingParts.push(String(unpaid));
  }
  if (!settlements.length) {
    return json(res, 422, {
      error: 'no verified settlements yet — a repayment passport is issued after the first settled tranche or installment',
      code: 'NO_SETTLED_HISTORY',
    });
  }
  const outstandingPi = sumPiAmounts(outstandingParts);
  const passport = buildRepaymentPassport({
    borrowerUid: ctx.session.uid,
    borrowerUsername: ctx.session.username,
    settlements,
    outstandingPi,
    key: receiptKey(),
    signer: keypair('issuer'),
    network: pi.network === 'mainnet' ? 'mainnet' : 'testnet',
    mode: pi.mode,
  });
  const anyOverdue = (db().sanads || []).some(
    (san) => (san.borrowerUid === ctx.session.uid || sameUsername(san.borrowerUsername, ctx.session.username)) && sanadView(san).computedStatus === 'overdue'
  );
  const body = ctx.body || {};
  const shield = computeShieldTerms({
    settledTranches: passport.passport.settledCount,
    onTimeStreak: passport.passport.onTimeStreak,
    overdue: anyOverdue,
    outstandingPi,
    requestedPi: body.amountPi != null ? String(body.amountPi) : null,
    guarantorStakePi: body.guarantorStakePi != null ? String(body.guarantorStakePi) : '0',
  });
  const verification = verifyRepaymentPassport(passport, {
    hmacKey: receiptKey(),
    issuerPublicKey: keypair('issuer').publicKey,
  });
  event('finance.passport_issued', { settledCount: passport.passport.settledCount, verification: verification.status });
  json(res, 201, { passport, verification, shield });
});

route('GET', '/api/partners/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const applications = (db().partnerApplications || []).filter((a) => a.uid === ctx.session.uid);
  json(res, 200, { applications });
});

route('POST', '/api/partners/:id/status', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  if (!tenantOwner(ctx.session, defaultTenant())) {
    return json(res, 403, { error: 'only the store owner manages partner applications', code: 'PLATFORM_REVENUE_FORBIDDEN' });
  }
  const application = (db().partnerApplications || []).find((a) => a.id === ctx.params.id);
  if (!application) return json(res, 404, { error: 'application not found' });
  if (String((ctx.body || {}).status || '') === 'active' && application.type === 'finance' && application.kycTier !== 'enhanced') {
    return json(res, 409, {
      error: 'finance partners must complete enhanced KYB (beneficial owner + contact email) before activation',
      code: 'KYB_INCOMPLETE',
    });
  }
  if (String((ctx.body || {}).status || '') === 'active' && application.countryCode && !countryAllowed(application.countryCode)) {
    return json(res, 409, {
      error: `country ${application.countryCode} is not enabled yet — activation waits for local counsel and a licensed partner there`,
      code: 'COUNTRY_NOT_ENABLED',
      countryCode: application.countryCode,
    });
  }
  const status = String((ctx.body || {}).status || '');
  if (!['invited', 'active', 'rejected', 'suspended'].includes(status)) {
    return json(res, 400, { error: 'status must be invited, active, rejected or suspended' });
  }
  application.status = status;
  application.statusUpdatedAt = new Date().toISOString();
  save();
  event('partner.status_changed', { applicationId: application.id, status, actor: ctx.session.username });
  json(res, 200, { application });
});

/** Closed-pilot gate for merchant installment plans (PI_PILOT_MODE=1). */
function pilotGateForSeller(username) {
  if (String(process.env.PI_PILOT_MODE || '') !== '1') return true;
  return (db().partnerApplications || []).some(
    (a) => sameUsername(a.username, username) && a.status === 'active',
  );
}

route('GET', '/api/pilot/metrics', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  if (!tenantOwner(ctx.session, defaultTenant())) {
    return json(res, 403, { error: 'pilot metrics are visible to the store owner only', code: 'PLATFORM_REVENUE_FORBIDDEN' });
  }
  const sanads = db().sanads || [];
  const accepted = sanads.filter((s) => s.borrowerUid);
  const views = accepted.map(sanadView);
  const overdue = views.filter((s) => s.computedStatus === 'overdue').length;
  const repaid = views.filter((s) => s.status === 'repaid').length;
  const onTime = views.filter((s) => s.onTime).length;
  const plans = db().plans || [];
  const facilities = db().facilities || [];
  const reservePercent = Number(process.env.PI_PLATFORM_RESERVE_PERCENT ?? 10);
  const settledFeePi = (db().platformFees || []).filter((f) => f.status === 'settled').reduce((sum, f) => sum + f.feePi, 0);
  json(res, 200, {
    pilotMode: String(process.env.PI_PILOT_MODE || '') === '1',
    sanads: {
      accepted: accepted.length,
      repaid,
      repaidOnTime: onTime,
      overdueNow: overdue,
      overdueRate: accepted.length ? Math.round((overdue / accepted.length) * 10000) / 10000 : 0,
    },
    plans: { active: plans.filter((p) => p.status === 'active').length, complete: plans.filter((p) => p.status === 'complete').length },
    facilities: {
      active: facilities.filter((f) => f.status === 'active').length,
      complete: facilities.filter((f) => f.status === 'complete').length,
    },
    reserve: {
      percent: Number.isFinite(reservePercent) ? reservePercent : 10,
      settledFeesPi: Math.round(settledFeePi * 100) / 100,
      reservePi: Math.round(settledFeePi * ((Number.isFinite(reservePercent) ? reservePercent : 10) / 100) * 100) / 100,
      note: 'Informational allocation of settled service fees; any real reserve is held by the licensed financing partner, not this platform.',
    },
    partnerApplications: (db().partnerApplications || []).length,
  });
});

/* ------------------------------------------------------------ sanad promises
   A documented promise between two Pioneers: a lender records an amount and
   a due date for a named borrower; the borrower acknowledges with their
   verified Pi session; repayment is an ordinary invoice payment whose
   settled receipt closes the sanad. This is evidence, not enforcement and
   not custody — lending itself happens outside the app. */

/** The digital acknowledgment fingerprint: hash of the immutable terms.
 *  Both parties' verified Pi identities acknowledge exactly this hash. */
function sanadAckHash(s) {
  const input = {
    id: s.id,
    lender: s.lenderUsername,
    borrower: s.borrowerUsername,
    amountPi: s.amountPi,
    dueDate: s.dueDate,
    lateFeePercent: s.lateFeePercent || 0,
    lateFeeAfterDays: s.lateFeeAfterDays ?? 30,
    securityNote: s.securityNote || '',
    purpose: s.purpose || 'loan',
    collateralPi: s.collateralPi || 0,
    guarantorUsername: s.guarantorUsername || '',
    installments: (s.installments || []).map((i) => ({ seq: i.seq, amountPi: i.amountPi, dueDate: i.dueDate })),
  };
  // Country entered the fingerprint with v4; legacy sanads issued before the
  // field existed keep their original hash (key omitted, not emptied).
  if ('countryCode' in s) input.countryCode = s.countryCode || '';
  if ('guarantorStakePi' in s) input.guarantorStakePi = s.guarantorStakePi || 0;
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function sanadView(s) {
  const installments = s.installments || [];
  const now = Date.now();
  const overdue =
    s.status === 'open' &&
    (installments.length
      ? installments.some((i) => i.status !== 'paid' && Date.parse(i.dueDate) < now)
      : s.dueDate && Date.parse(s.dueDate) < now);
  const onTime =
    s.status === 'repaid' &&
    (installments.length
      ? installments.every((i) => i.paidAt && Date.parse(i.paidAt) <= Date.parse(i.dueDate) + 86400000)
      : s.repaidAt && (!s.dueDate || Date.parse(s.repaidAt) <= Date.parse(s.dueDate) + 86400000));
  const paidCount = installments.filter((i) => i.status === 'paid').length;
  // Documented late charge: applies only to the unpaid remainder, only after
  // the agreed grace window, and only as recorded terms — collected (or not)
  // between the parties, never by CoreGuard as a lender.
  const unpaidPi = installments.length
    ? installments.filter((i) => i.status !== 'paid').reduce((sum, i) => sum + Number(i.amountPi || 0), 0)
    : s.status === 'repaid'
      ? 0
      : Number(s.amountPi || 0);
  const lastDue = installments.length ? installments[installments.length - 1].dueDate : s.dueDate;
  const lateFeeWindowPassed = s.status === 'open' && lastDue && now > Date.parse(lastDue) + (s.lateFeeAfterDays ?? 30) * 86400000;
  const lateFeePi = lateFeeWindowPassed
    ? Math.round(unpaidPi * (Number(s.lateFeePercent || 0) / 100) * 100) / 100
    : 0;
  return {
    ...s,
    computedStatus: s.status === 'repaid' ? 'repaid' : overdue ? 'overdue' : s.status,
    onTime: Boolean(onTime),
    paidCount: installments.length ? paidCount : s.status === 'repaid' ? 1 : 0,
    installmentCount: installments.length || 1,
    unpaidPi: Math.round(unpaidPi * 100) / 100,
    lateFeePi,
    effectiveTotalPi: Math.round((Number(s.amountPi || 0) + lateFeePi) * 100) / 100,
    ackHash: s.ackHash || sanadAckHash(s),
  };
}

/** Deterministic documentation limits by trust level — exposure caps, not credit. */
const SANAD_LIMITS = {
  new: { active: 3, exposurePi: 50 },
  settled: { active: 10, exposurePi: 500 },
  trusted: { active: 25, exposurePi: 5000 },
};

function splitAmount(total, count) {
  const per = Math.round((total / count) * 100) / 100;
  const parts = Array.from({ length: count }, () => per);
  parts[count - 1] = Math.round((total - per * (count - 1)) * 100) / 100;
  return parts;
}

const sameUsername = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

route('POST', '/api/sanads', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const borrowerUsername = String(body.borrowerUsername || '').trim();
  const amount = Number(body.amountPi);
  const note = String(body.note || '').trim().slice(0, 300);
  const dueMs = Date.parse(String(body.dueDate || ''));
  if (!/^[a-zA-Z0-9_]{2,60}$/.test(borrowerUsername)) {
    return json(res, 400, { error: "borrowerUsername must be the borrower's Pi username" });
  }
  if (sameUsername(borrowerUsername, ctx.session.username)) {
    return json(res, 400, { error: 'a sanad is between two different Pioneers' });
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) {
    return json(res, 400, { error: 'a positive amountPi (<= 10000) is required' });
  }
  if (!Number.isFinite(dueMs)) return json(res, 400, { error: 'a valid dueDate is required' });
  const rawCount = Number(body.installments ?? 1);
  const installmentCount = Number.isFinite(rawCount) ? Math.min(36, Math.max(1, Math.round(rawCount))) : 1;
  const rawInterval = Number(body.intervalDays ?? 30);
  const intervalDays = [1, 7, 14, 30].includes(rawInterval) ? rawInterval : 30;
  const rawLatePercent = Number(body.lateFeePercent ?? 0);
  const lateFeePercent = Number.isFinite(rawLatePercent) ? Math.min(30, Math.max(0, Math.round(rawLatePercent * 100) / 100)) : 0;
  const LATE_WINDOWS = [7, 30, 60, 90, 180, 365, 730, 1095];
  const rawLateDays = Number(body.lateFeeAfterDays ?? 30);
  const lateFeeAfterDays = LATE_WINDOWS.includes(rawLateDays) ? rawLateDays : 30;
  const amountPi = Math.round(amount * 100) / 100;
  // Receipt-Backed Security terms: purpose drives the security requirements.
  // Study/vehicle always need a guarantor + 20% collateral deposit; any
  // amount above 100 Pi needs the deposit; above 500 Pi needs a guarantor.
  const purpose = ['loan', 'study', 'vehicle', 'purchase'].includes(String(body.purpose || 'loan'))
    ? String(body.purpose || 'loan')
    : 'loan';
  const highValue = purpose === 'study' || purpose === 'vehicle';
  const collateralPi = amountPi > 100 || highValue ? Math.round(amountPi * 0.2 * 100) / 100 : 0;
  const guarantorUsername = String(body.guarantorUsername || '').trim();
  const countryCode = String(body.countryCode || '').trim().toUpperCase();
  if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) {
    return json(res, 400, { error: 'countryCode must be ISO 3166-1 alpha-2' });
  }
  if (countryCode && !countryAllowed(countryCode)) {
    return json(res, 400, { error: `sanads are not enabled in ${countryCode} yet — documentation only opens there with local counsel and a licensed partner`, code: 'COUNTRY_NOT_ENABLED' });
  }
  const lenderWalletAddress = String(body.lenderWalletAddress || '').trim();
  if (lenderWalletAddress && !/^G[A-Z2-7]{55}$/.test(lenderWalletAddress)) {
    return json(res, 400, { error: 'lenderWalletAddress does not look like a Pi wallet address (G…)' });
  }
  if ((amountPi > 500 || highValue) && !/^[a-zA-Z0-9_]{2,60}$/.test(guarantorUsername)) {
    return json(res, 400, {
      error: highValue ? 'study and vehicle sanads always need a guarantor Pi username' : 'a guarantor Pi username is required above 500 Pi',
      code: 'GUARANTOR_REQUIRED',
    });
  }
  // Lender documentation limit: active issued sanads are capped by the
  // lender's own trust level (computed from settled evidence only).
  const lenderProfile = computeProfile(ctx.session.username);
  const lenderActive = (db().sanads || []).filter(
    (s) => s.lenderUid === ctx.session.uid && (s.status === 'pending' || s.status === 'open'),
  ).length;
  if (lenderActive >= lenderProfile.limits.active) {
    return json(res, 409, {
      error: `active sanad limit reached (${lenderProfile.level} level: ${lenderProfile.limits.active}) — settle existing promises to raise it`,
      code: 'LIMIT_EXCEEDED',
      limit: lenderProfile.limits,
      usage: lenderProfile.usage,
    });
  }
  if (Math.round(amount * 100) / 100 > lenderProfile.limits.exposurePi) {
    return json(res, 409, {
      error: `amount exceeds your documentation limit (${lenderProfile.limits.exposurePi} Pi at ${lenderProfile.level} level)`,
      code: 'LIMIT_EXCEEDED',
      limit: lenderProfile.limits,
      usage: lenderProfile.usage,
    });
  }
  const tenant = defaultTenant();
  const guarantorStakePi = guarantorUsername ? Math.round(amountPi * 0.1 * 100) / 100 : 0;
  const sanadId = newId('sanad');
  const parts = splitAmount(amountPi, installmentCount);
  const installments = parts.map((part, i) => {
    const invoice = {
      id: newId('inv'),
      label: installmentCount > 1 ? `Sanad repayment ${i + 1}/${installmentCount} — ${borrowerUsername}` : `Sanad repayment — ${borrowerUsername}`,
      memo: note.slice(0, 120) || `Sanad repayment by ${borrowerUsername}`,
      amountPi: part,
      kind: 'sanad-repay',
      active: true,
      tenantId: tenant.id,
      createdBy: ctx.session.uid,
      createdAt: new Date().toISOString(),
    };
    db().invoices.unshift(invoice);
    return {
      seq: i + 1,
      amountPi: part,
      dueDate: new Date(dueMs + i * intervalDays * 86400000).toISOString(),
      invoiceId: invoice.id,
      status: 'pending',
      paidAt: null,
      receiptId: null,
    };
  });
  const collateralInvoice = collateralPi > 0
    ? {
        id: newId('inv'),
        label: `Sanad collateral — ${borrowerUsername}`,
        memo: `Collateral deposit (20%) for sanad ${sanadId}`.slice(0, 120),
        amountPi: collateralPi,
        kind: 'sanad-collateral',
        active: true,
        tenantId: tenant.id,
        createdBy: ctx.session.uid,
        sanadId,
        createdAt: new Date().toISOString(),
      }
    : null;
  if (collateralInvoice) db().invoices.unshift(collateralInvoice);
  const guarantorStakeInvoice = guarantorStakePi > 0
    ? {
        id: newId('inv'),
        label: `Guarantor stake — ${guarantorUsername}`,
        memo: `Guarantor stake (10%) for sanad ${sanadId}`.slice(0, 120),
        amountPi: guarantorStakePi,
        kind: 'guarantor-stake',
        active: true,
        tenantId: tenant.id,
        createdBy: ctx.session.uid,
        sanadId,
        createdAt: new Date().toISOString(),
      }
    : null;
  if (guarantorStakeInvoice) db().invoices.unshift(guarantorStakeInvoice);
  const sanad = {
    id: sanadId,
    lenderUid: ctx.session.uid,
    lenderUsername: ctx.session.username,
    borrowerUsername,
    borrowerUid: null,
    amountPi,
    dueDate: installments[0].dueDate,
    note,
    lateFeePercent,
    lateFeeAfterDays,
    securityNote: String(body.securityNote || '').trim().slice(0, 300),
    lenderLegalName: String(body.lenderLegalName || '').trim().slice(0, 120) || null,
    borrowerLegalName: null,
    purpose,
    countryCode: countryCode || null,
    lenderWalletAddress: lenderWalletAddress || null,
    borrowerWalletAddress: null,
    collateralPi,
    collateralInvoiceId: collateralInvoice?.id || null,
    collateralStatus: collateralPi > 0 ? 'pending' : 'none',
    collateralReceiptId: null,
    guarantorUsername: guarantorUsername || null,
    guarantorStakePi,
    guarantorStakeInvoiceId: guarantorStakeInvoice?.id || null,
    guarantorStakeStatus: guarantorStakePi > 0 ? 'pending' : 'none',
    stakeAppliedPi: 0,
    guarantorUid: null,
    guarantorLegalName: null,
    guarantorAcceptedAt: null,
    governingLaw: String(body.governingLaw || '').trim().slice(0, 120),
    arbitrationClause: 'Disputes under this sanad go first to good-faith negotiation between the parties, then to arbitration under the governing law recorded here.',
    reminders: [],
    ackHash: null,
    acceptedAckHash: null,
    status: 'pending',
    repayInvoiceId: installments[0].invoiceId,
    installments,
    acceptedAt: null,
    repaidAt: null,
    repaidReceiptId: null,
    createdAt: new Date().toISOString(),
  };
  sanad.ackHash = sanadAckHash(sanad);
  db().sanads.unshift(sanad);
  save();
  event('sanad.created', { sanadId: sanad.id, amountPi, installmentCount, actor: ctx.session.username });
  json(res, 201, { sanad: sanadView(sanad), repayPath: `/app?invoice=${installments[0].invoiceId}` });
});

route('GET', '/api/sanads/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const me = ctx.session;
  const mine = (db().sanads || [])
    .filter(
      (s) =>
        s.lenderUid === me.uid ||
        s.borrowerUid === me.uid ||
        sameUsername(s.borrowerUsername, me.username),
    )
    .map(sanadView);
  json(res, 200, { sanads: mine });
});

route('POST', '/api/sanads/:id/accept', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const sanad = (db().sanads || []).find((s) => s.id === ctx.params.id);
  if (!sanad) return json(res, 404, { error: 'sanad not found' });
  if (!sameUsername(sanad.borrowerUsername, ctx.session.username)) {
    return json(res, 403, { error: 'only the named borrower can accept this sanad' });
  }
  if (sanad.status !== 'pending') return json(res, 409, { error: `sanad is ${sanad.status}, not pending` });
  // Collateral must settle before the promise opens: the deposit is what
  // stands behind the obligation if the borrower disappears.
  if (Number(sanad.collateralPi || 0) > 0 && sanad.collateralStatus !== 'paid') {
    return json(res, 409, {
      error: 'the collateral deposit must settle before this sanad can be accepted',
      code: 'COLLATERAL_REQUIRED',
      collateralPi: sanad.collateralPi,
      collateralInvoiceId: sanad.collateralInvoiceId,
      collateralPath: `/app?invoice=${sanad.collateralInvoiceId}`,
    });
  }
  // Borrower exposure limit: accepting must fit the documented cap for
  // their trust level (active accepted sanads and total open exposure).
  const borrowerProfile = computeProfile(ctx.session.username);
  const openAsBorrower = (db().sanads || []).filter((s) => s.borrowerUid === ctx.session.uid && s.status === 'open');
  const exposurePi = Math.round((openAsBorrower.reduce((sum, s) => sum + Number(s.amountPi || 0), 0) + sanad.amountPi) * 100) / 100;
  if (openAsBorrower.length + 1 > borrowerProfile.limits.active || exposurePi > borrowerProfile.limits.exposurePi) {
    return json(res, 403, {
      error: `accepting this sanad exceeds your documentation limit (${borrowerProfile.level} level)`,
      code: 'LIMIT_EXCEEDED',
      limit: borrowerProfile.limits,
      usage: borrowerProfile.usage,
    });
  }
  const borrowerWalletAddress = String((ctx.body || {}).walletAddress || '').trim();
  if (borrowerWalletAddress && !/^G[A-Z2-7]{55}$/.test(borrowerWalletAddress)) {
    return json(res, 400, { error: 'walletAddress does not look like a Pi wallet address (G…)' });
  }
  // The borrower acknowledges exactly these terms — the fingerprint must
  // still match what the lender issued, or the terms changed under them.
  // Checked BEFORE any mutation so a refusal leaves the sanad untouched.
  const acceptedAckHash = sanadAckHash(sanad);
  if (sanad.ackHash && 'securityNote' in sanad && acceptedAckHash !== sanad.ackHash) {
    return json(res, 409, { error: 'sanad terms changed since issue — acknowledgment refused' });
  }
  sanad.status = 'open';
  sanad.borrowerUid = ctx.session.uid;
  sanad.acceptedAt = new Date().toISOString();
  sanad.borrowerLegalName = String((ctx.body || {}).legalName || '').trim().slice(0, 120) || null;
  sanad.borrowerWalletAddress = borrowerWalletAddress || null;
  sanad.acceptedAckHash = acceptedAckHash;
  sanad.ackHash = acceptedAckHash;
  save();
  event('sanad.accepted', { sanadId: sanad.id, actor: ctx.session.username });
  // Issuance service fee accrues on acceptance (documented, invoiced on settle).
  if (accruePlatformFee({ kind: 'sanad-issuance', dedupeKey: `sanad:${sanad.id}`, fromUsername: sanad.lenderUsername, grossPi: sanad.amountPi, flatPi: SANAD_ISSUE_FEE_PI() })) {
    save();
  }
  json(res, 200, { sanad: sanadView(sanad) });
});

route('POST', '/api/sanads/:id/cancel', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const sanad = (db().sanads || []).find((s) => s.id === ctx.params.id);
  if (!sanad) return json(res, 404, { error: 'sanad not found' });
  if (sanad.lenderUid !== ctx.session.uid) return json(res, 403, { error: 'only the lender can cancel a pending sanad' });
  if (sanad.status !== 'pending') return json(res, 409, { error: `sanad is ${sanad.status}, not pending` });
  sanad.status = 'cancelled';
  save();
  event('sanad.cancelled', { sanadId: sanad.id, actor: ctx.session.username });
  json(res, 200, { sanad: sanadView(sanad) });
});

route('POST', '/api/sanads/:id/guarantor-accept', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const sanad = (db().sanads || []).find((s) => s.id === ctx.params.id);
  if (!sanad) return json(res, 404, { error: 'sanad not found' });
  if (!sanad.guarantorUsername || !sameUsername(sanad.guarantorUsername, ctx.session.username)) {
    return json(res, 403, { error: 'only the named guarantor can accept this role' });
  }
  if (Number(sanad.guarantorStakePi || 0) > 0 && sanad.guarantorStakeStatus !== 'paid') {
    return json(res, 409, {
      error: 'the guarantor stake must settle before the guarantor role is recorded',
      code: 'STAKE_REQUIRED',
      stakePi: sanad.guarantorStakePi,
      stakePath: `/app?invoice=${sanad.guarantorStakeInvoiceId}`,
    });
  }
  if (sanad.guarantorUid) return json(res, 409, { error: 'guarantor already recorded' });
  sanad.guarantorUid = ctx.session.uid;
  sanad.guarantorLegalName = String((ctx.body || {}).legalName || '').trim().slice(0, 120) || null;
  sanad.guarantorAcceptedAt = new Date().toISOString();
  save();
  event('sanad.guarantor_accepted', { sanadId: sanad.id, actor: ctx.session.username });
  json(res, 200, { sanad: sanadView(sanad) });
});

/** Apply the guarantor stake against an overdue sanad (lender or owner).
 *  Records the claim against the stake — it does not fake a payment. */
route('POST', '/api/sanads/:id/stake-apply', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const sanad = (db().sanads || []).find((s) => s.id === ctx.params.id);
  if (!sanad) return json(res, 404, { error: 'sanad not found' });
  const isLender = sanad.lenderUid === ctx.session.uid;
  if (!isLender && !tenantOwner(ctx.session, defaultTenant())) {
    return json(res, 403, { error: 'only the lender (or the store owner) can apply the stake' });
  }
  if (sanad.status !== 'open') return json(res, 409, { error: `sanad is ${sanad.status}, not open` });
  if (sanad.guarantorStakeStatus !== 'paid') return json(res, 409, { error: 'no settled guarantor stake to apply' });
  const view = sanadView(sanad);
  if (view.computedStatus !== 'overdue') return json(res, 409, { error: 'stake applies only once an installment is overdue' });
  const appliedPi = Math.round(Math.min(sanad.guarantorStakePi || 0, view.unpaidPi) * 100) / 100;
  sanad.guarantorStakeStatus = 'applied';
  sanad.stakeAppliedPi = appliedPi;
  sanad.stakeAppliedAt = new Date().toISOString();
  save();
  event('sanad.stake_applied', { sanadId: sanad.id, appliedPi, actor: ctx.session.username });
  json(res, 200, { sanad: sanadView(sanad), appliedPi });
});

route('POST', '/api/sanads/:id/remind', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const sanad = (db().sanads || []).find((s) => s.id === ctx.params.id);
  if (!sanad) return json(res, 404, { error: 'sanad not found' });
  if (sanad.lenderUid !== ctx.session.uid) return json(res, 403, { error: 'only the lender sends recorded reminders' });
  if (sanad.status !== 'open') return json(res, 409, { error: `sanad is ${sanad.status}, not open` });
  sanad.reminders = [...(sanad.reminders || []), new Date().toISOString()];
  save();
  event('sanad.reminder_sent', { sanadId: sanad.id, count: sanad.reminders.length, actor: ctx.session.username });
  json(res, 200, { sanad: sanadView(sanad), reminderCount: sanad.reminders.length });
});

route('GET', '/api/sanads/:id', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const sanad = (db().sanads || []).find((s) => s.id === ctx.params.id);
  if (!sanad) return json(res, 404, { error: 'sanad not found' });
  const participant =
    sanad.lenderUid === ctx.session.uid ||
    sanad.borrowerUid === ctx.session.uid ||
    sameUsername(sanad.borrowerUsername, ctx.session.username);
  if (!participant) return json(res, 403, { error: 'this sanad is between two other Pioneers' });
  json(res, 200, { sanad: sanadView(sanad) });
});

/** The digital acknowledgment (إقرار): the immutable terms both verified Pi
 *  identities accepted, fingerprinted. Participants only — it names debts. */
route('GET', '/api/sanads/:id/acknowledgment', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const sanad = (db().sanads || []).find((s) => s.id === ctx.params.id);
  if (!sanad) return json(res, 404, { error: 'sanad not found' });
  const participant =
    sanad.lenderUid === ctx.session.uid ||
    sanad.borrowerUid === ctx.session.uid ||
    sameUsername(sanad.borrowerUsername, ctx.session.username);
  if (!participant) return json(res, 403, { error: 'this acknowledgment belongs to two other Pioneers' });
  const view = sanadView(sanad);
  const lines = [
    'SANAD ACKNOWLEDGMENT — إقرار سَنَد رقمي',
    `Sanad: ${sanad.id}`,
    `Ack hash (SHA-256): ${view.ackHash}`,
    `Lender / المُقرض: @${sanad.lenderUsername} (${sanad.lenderUid})${sanad.lenderLegalName ? ` — legal name / الاسم القانوني: ${sanad.lenderLegalName}` : ''}`,
    `Borrower / المُدين: @${sanad.borrowerUsername}${sanad.borrowerUid ? ` (${sanad.borrowerUid})` : ''}${sanad.borrowerLegalName ? ` — legal name / الاسم القانوني: ${sanad.borrowerLegalName}` : ''}`,
    `Identity basis / أساس الهوية: verified Pi session (username + app-scoped uid). KYC is Pi's process, not verified by CoreGuard.`,
    `Wallets / المحافظ: lender ${sanad.lenderWalletAddress || 'not recorded'} · borrower ${sanad.borrowerWalletAddress || 'not recorded'}`,
    `Country / الدولة: ${sanad.countryCode || 'not recorded — documentation builds per-country with local counsel'}`,
    `Security agreed / الضمان المتفق عليه: ${sanad.securityNote || 'none recorded — acknowledgment alone is evidence, not a guarantee'}`,
    `Purpose / الغرض: ${sanad.purpose || 'loan'}`,
    `Collateral deposit / وديعة الضمان: ${sanad.collateralPi || 0} Pi — status ${sanad.collateralStatus || 'none'}${sanad.collateralReceiptId ? ` (receipt ${sanad.collateralReceiptId})` : ''}`,
    `Guarantor / الكفيل: ${sanad.guarantorUsername ? `@${sanad.guarantorUsername}${sanad.guarantorLegalName ? ` — legal name / الاسم القانوني: ${sanad.guarantorLegalName}` : ''} — ${sanad.guarantorAcceptedAt ? `accepted ${sanad.guarantorAcceptedAt}` : 'acceptance pending'}` : 'none recorded'}`,
    `Governing law / القانون الحاكم: ${sanad.governingLaw || 'not recorded'}`,
    `Arbitration / التحكيم: ${sanad.arbitrationClause || ''}`,
    `Platform issuance service fee / رسم إصدار الخدمة: ${SANAD_ISSUE_FEE_PI()} Pi (invoiced separately on acceptance; never interest on the loan)`,
    `Recorded ${sanad.acceptedAt ? `accepted ${sanad.acceptedAt}` : 'awaiting borrower acceptance'} · issued ${sanad.createdAt}`,
    `Amount / المبلغ: ${sanad.amountPi} Pi in ${view.installmentCount} installment(s)`,
    `First due / أول استحقاق: ${sanad.dueDate}`,
    `Late charge / رسم التأخير الموثق: ${sanad.lateFeePercent || 0}% of the unpaid remainder after ${sanad.lateFeeAfterDays ?? 30} grace days (agreed term between the parties)`,
    `Accepted by borrower / اعتراف المدين: ${sanad.acceptedAt || 'not yet accepted'}`,
    `Status / الحالة: ${view.computedStatus}${sanad.status === 'repaid' ? ` (repaid ${sanad.repaidAt}, receipt ${sanad.repaidReceiptId})` : ''}`,
    'CoreGuard documents this promise; it does not lend, hold funds, or collect debts. / CoreGuard يوثّق هذا الوعد ولا يُقرض ولا يحتجز أموالًا ولا يحصّل ديونًا.',
  ];
  json(res, 200, { text: lines.join('\n'), hash: view.ackHash, sanad: view });
});

/* --------------------------------------------------------- trust profiles
   A pioneer's public record computed ONLY from settled evidence: ALLOW
   execution receipts (distinct payments), store sales, and sanads. Nothing
   here can be self-declared — no receipt, no count. */

function computeProfile(username) {
  const settledPayments = new Map();
  for (const r of allReceipts()) {
    if (!isSettledReceipt(r)) continue;
    if (!sameUsername(r.subject?.username, username)) continue;
    const pid = r.subject?.paymentId || r.receiptId;
    if (!settledPayments.has(pid)) settledPayments.set(pid, Number(r.subject?.amountPi || 0));
  }
  let settledVolume = 0;
  for (const v of settledPayments.values()) settledVolume += v;
  const myInvoiceIds = new Set((db().storeItems || []).filter((i) => sameUsername(i.username, username)).map((i) => i.invoiceId));
  const storePayments = new Set();
  let storeVolume = 0;
  for (const r of allReceipts()) {
    if (!isSettledReceipt(r) || !myInvoiceIds.has(r.subject?.invoiceId)) continue;
    const pid = r.subject?.paymentId || r.receiptId;
    if (storePayments.has(pid)) continue;
    storePayments.add(pid);
    storeVolume += Number(r.subject?.amountPi || 0);
  }
  const asBorrower = (db().sanads || []).filter((s) => sameUsername(s.borrowerUsername, username) && s.borrowerUid);
  const asLender = (db().sanads || []).filter((s) => sameUsername(s.lenderUsername, username));
  let repaidOnTime = 0;
  let overdueNow = 0;
  for (const s of asBorrower) {
    const v = sanadView(s);
    if (v.onTime) repaidOnTime += 1;
    if (v.computedStatus === 'overdue') overdueNow += 1;
  }
  const repaid = asBorrower.filter((s) => s.status === 'repaid').length;
  // Diversity-weighted trust: counterparties from accepted sanads (both
  // sides), store buyers on this pioneer's items, and plan counterparts.
  // Wash cycles with a single partner barely move the needle — breadth of
  // distinct settled relationships is what raises the level.
  const counterparties = new Set();
  for (const s of asBorrower) counterparties.add(String(s.lenderUsername || '').toLowerCase());
  for (const s of asLender) if (s.borrowerUid) counterparties.add(String(s.borrowerUsername || '').toLowerCase());
  for (const r of allReceipts()) {
    if (isSettledReceipt(r) && myInvoiceIds.has(r.subject?.invoiceId) && r.subject?.username) {
      counterparties.add(String(r.subject.username).toLowerCase());
    }
  }
  for (const p of db().plans || []) {
    if (sameUsername(p.sellerUsername, username)) counterparties.add(String(p.buyerUsername || '').toLowerCase());
    if (sameUsername(p.buyerUsername, username)) counterparties.add(String(p.sellerUsername || '').toLowerCase());
  }
  counterparties.delete(String(username || '').toLowerCase());
  counterparties.delete('');
  const diversityBonus = Math.min(3, Math.max(0, counterparties.size - 1));
  const effectiveSettled = settledPayments.size + diversityBonus;
  // Immediate freeze: any currently-overdue accepted promise drops the
  // pioneer back to the entry level until it settles. Reputation is earned
  // by settled receipts and lost by missed ones — automatically.
  const level =
    overdueNow > 0
      ? 'new'
      : effectiveSettled >= 8 && counterparties.size >= 3 && repaidOnTime >= 1
        ? 'trusted'
        : settledPayments.size >= 1 || repaid >= 1
          ? 'settled'
          : 'new';
  const openAsBorrower = asBorrower.filter((s) => s.status === 'open');
  const activeAsLender = asLender.filter((s) => s.status === 'pending' || s.status === 'open').length;
  return {
    username,
    level,
    settledPayments: settledPayments.size,
    settledVolumePi: Math.round(settledVolume * 100) / 100,
    storeSales: storePayments.size,
    storeVolumePi: Math.round(storeVolume * 100) / 100,
    sanads: {
      issued: asLender.filter((s) => s.status === 'open' || s.status === 'repaid').length,
      accepted: asBorrower.length,
      repaid,
      repaidOnTime,
      overdueNow,
    },
    limits: SANAD_LIMITS[level],
    usage: {
      activeAsLender,
      activeAsBorrower: openAsBorrower.length,
      exposurePi: Math.round(openAsBorrower.reduce((sum, s) => sum + Number(s.amountPi || 0), 0) * 100) / 100,
    },
    diversity: { counterparties: counterparties.size, effectiveSettled },
    rebateBalancePi: Math.round(
      (db().rebateCredits || [])
        .filter((c) => sameUsername(c.username, username))
        .reduce((sum, c) => sum + (c.amountPi - (c.appliedPi || 0)), 0) * 100,
    ) / 100,
    // Documentary commitments (not a wallet): open promise totals on each
    // side. CoreGuard holds no balances for anyone — these sums are read
    // from the sanads themselves.
    commitments: {
      asBorrowerOpenPi: Math.round(openAsBorrower.reduce((sum, s) => sum + Number(s.amountPi || 0), 0) * 100) / 100,
      asLenderOpenPi: Math.round(
        asLender.filter((s) => s.status === 'open').reduce((sum, s) => sum + Number(s.amountPi || 0), 0) * 100,
      ) / 100,
    },
  };
}

route('GET', '/api/profile/:username', async (req, res, ctx) => {
  const username = String(ctx.params.username || '').trim();
  if (!username) return json(res, 400, { error: 'username required' });
  json(res, 200, computeProfile(username));
});

/** Canonical fingerprint of the portable trust core, using the same total
 *  encoder as receipts (server/canonical.mjs), so any partner can reproduce it
 *  byte-for-byte from the published core. */
function canonicalCoreJson(core) {
  return canonical(core);
}
function profileCoreOf(p) {
  return {
    username: p.username,
    level: p.level,
    settledPayments: p.settledPayments,
    settledVolumePi: p.settledVolumePi.toFixed(2),
    storeSales: p.storeSales,
    repaidOnTime: p.sanads.repaidOnTime,
    overdueNow: p.sanads.overdueNow,
    counterparties: p.diversity.counterparties,
  };
}
const PROFILE_FINGERPRINT_VERSION = 'cg-profile/2-full';

// The portable core stays available for partners that only need the trust
// numbers, but the fingerprint pins the *whole* profile: level, every counter,
// limits, usage, diversity, rebate balance and documentary commitments. A
// change in any field a client can read changes the digest, so "the profile
// validates" now means the whole object, not a hand-picked subset.
function profileCoreFingerprint(profile) {
  return createHash('sha256').update(canonicalCoreJson(profileCoreOf(profile))).digest('hex');
}
// The pre-v0.45.2 export called the core-only digest `fingerprint`. It is still
// accepted and labelled as core-only, so an old partner export keeps verifying
// without pretending it ever covered the full profile.
function profileLegacyCoreFingerprint(profile) {
  return createHash('sha256').update(canonicalV1(profileCoreOf(profile))).digest('hex');
}
function profileFullFingerprint(profile) {
  return createHash('sha256').update(canonical(profile)).digest('hex');
}
function profileFingerprint(username) {
  return profileFullFingerprint(computeProfile(username));
}

route('GET', '/api/profile/:username/export', async (req, res, ctx) => {
  const username = String(ctx.params.username || '').trim();
  if (!username) return json(res, 400, { error: 'username required' });
  const profile = computeProfile(username);
  json(res, 200, {
    core: profileCoreOf(profile),
    profile,
    fingerprint: profileFullFingerprint(profile),
    fingerprintVersion: PROFILE_FINGERPRINT_VERSION,
    coreFingerprint: profileCoreFingerprint(profile),
    legacyCoreFingerprint: profileLegacyCoreFingerprint(profile),
    coreFingerprintVersion: 'cg-profile-core/2',
    issuedAt: new Date().toISOString(),
    basis: 'settled receipts only — the full profile is hashed, the core is a portable subset',
  });
});

route('POST', '/api/profile/verify-export', async (req, res, ctx) => {
  const body = ctx.body || {};
  const username = String(body.username || '').trim();
  const fingerprint = String(body.fingerprint || '').trim();
  const coreFingerprint = String(body.coreFingerprint || '').trim();
  const hex = /^[0-9a-f]{64}$/;
  if (!username || (!hex.test(fingerprint) && !hex.test(coreFingerprint))) {
    return json(res, 400, {
      error: 'username and a 64-char hex fingerprint (full) or coreFingerprint (portable core) are required',
    });
  }
  const profile = computeProfile(username);
  const currentFull = profileFullFingerprint(profile);
  const currentCore = profileCoreFingerprint(profile);
  const currentLegacyCore = profileLegacyCoreFingerprint(profile);
  const fullOk = hex.test(fingerprint) && currentFull === fingerprint;
  const coreOk = hex.test(coreFingerprint) && currentCore === coreFingerprint;
  const legacyOk = hex.test(fingerprint) && currentLegacyCore === fingerprint;
  const matched = fullOk ? 'full' : coreOk ? 'core' : legacyOk ? 'core-legacy' : null;
  json(res, 200, {
    validNow: matched !== null,
    matched,
    fingerprintVersion: PROFILE_FINGERPRINT_VERSION,
    fingerprint: fingerprint || null,
    coreFingerprint: coreFingerprint || null,
    currentFingerprint: currentFull,
    currentCoreFingerprint: currentCore,
    legacyCoreFingerprint: currentLegacyCore,
    note:
      matched === 'core'
        ? 'the portable core matches; the full-profile digest was not supplied'
        : matched === 'core-legacy'
          ? 'the pre-v0.45.2 core-only digest matches; it never covered the full profile'
          : matched === 'full'
            ? 'the whole profile matches, field for field'
            : 'the supplied digest does not match the profile computed from settled evidence',
  });
});

/* ------------------------------------------------------------- charity box
   Verifiable donations: every gift is an ordinary settled payment against
   a campaign invoice, and the public ledger is built from those receipts
   alone — amount, donor handle, time. The organizer never edits totals. */

function charityView(c) {
  const invoiceIds = new Set(c.invoiceIds || []);
  const byPayment = new Map();
  for (const r of allReceipts()) {
    if (!isSettledReceipt(r) || !invoiceIds.has(r.subject?.invoiceId)) continue;
    const pid = r.subject?.paymentId || r.receiptId;
    if (!byPayment.has(pid)) {
      byPayment.set(pid, {
        username: r.subject?.username || 'pioneer',
        amountPi: Number(r.subject?.amountPi || 0),
        at: r.issuedAt || r.createdAt || null,
        receiptId: r.receiptId,
      });
    }
  }
  const donations = [...byPayment.values()].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  const raisedPi = Math.round(donations.reduce((sum, d) => sum + d.amountPi, 0) * 100) / 100;
  return {
    id: c.id,
    title: c.title,
    description: c.description,
    goalPi: c.goalPi ?? null,
    organizer: c.organizerUsername,
    createdAt: c.createdAt,
    raisedPi,
    donorCount: new Set(donations.map((d) => d.username)).size,
    recentDonations: donations.slice(0, 5),
    progress: c.goalPi ? Math.min(100, Math.round((raisedPi / c.goalPi) * 100)) : null,
  };
}

route('POST', '/api/charity/campaigns', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const title = String(body.title || '').trim();
  if (!title) return json(res, 400, { error: 'a campaign title is required' });
  const goal = body.goalPi === undefined || body.goalPi === null || body.goalPi === '' ? null : Number(body.goalPi);
  if (goal !== null && (!Number.isFinite(goal) || goal <= 0)) {
    return json(res, 400, { error: 'goalPi must be positive when set' });
  }
  const campaign = {
    id: newId('charity'),
    title: title.slice(0, 120),
    description: String(body.description || '').slice(0, 500),
    goalPi: goal === null ? null : Math.round(goal * 100) / 100,
    organizerUid: ctx.session.uid,
    organizerUsername: ctx.session.username,
    invoiceIds: [],
    createdAt: new Date().toISOString(),
  };
  db().charities.unshift(campaign);
  save();
  event('charity.created', { campaignId: campaign.id, actor: ctx.session.username });
  json(res, 201, { campaign: charityView(campaign) });
});

route('GET', '/api/charity/campaigns', async (req, res) => {
  json(res, 200, { campaigns: (db().charities || []).map(charityView) });
});

route('GET', '/api/charity/campaigns/:id', async (req, res, ctx) => {
  const campaign = (db().charities || []).find((c) => c.id === ctx.params.id);
  if (!campaign) return json(res, 404, { error: 'campaign not found' });
  json(res, 200, { campaign: charityView(campaign) });
});

route('POST', '/api/charity/campaigns/:id/donate', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const campaign = (db().charities || []).find((c) => c.id === ctx.params.id);
  if (!campaign) return json(res, 404, { error: 'campaign not found' });
  const amount = Number((ctx.body || {}).amountPi);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) {
    return json(res, 400, { error: 'a positive amountPi (<= 10000) is required' });
  }
  const invoice = {
    id: newId('inv'),
    label: campaign.title.slice(0, 120),
    memo: `Donation — ${campaign.title}`.slice(0, 120),
    amountPi: Math.round(amount * 100) / 100,
    kind: 'charity-donate',
    active: true,
    tenantId: defaultTenant().id,
    createdBy: ctx.session.uid,
    createdAt: new Date().toISOString(),
  };
  db().invoices.unshift(invoice);
  campaign.invoiceIds = [...(campaign.invoiceIds || []), invoice.id];
  save();
  event('charity.donation_invoice', { campaignId: campaign.id, invoiceId: invoice.id, amountPi: invoice.amountPi, actor: ctx.session.username });
  json(res, 201, { invoiceId: invoice.id, donatePath: `/app?invoice=${invoice.id}` });
});

/* ------------------------------------------------------------ savings circles
   A documented rotating savings circle (جمعية/تحويش): the organizer defines
   members, a per-round contribution and an interval; each round opens with
   one payable invoice per member; when every contribution settles, the
   round completes for its designated recipient and that fact is sealed by
   the receipts themselves. Payouts between members are organizer-handled
   and outside custody — the circle record proves who paid into which round. */

function circleView(c) {
  const rounds = (c.rounds || []).map((r) => ({
    ...r,
    paidCount: (r.contributions || []).filter((x) => x.status === 'paid' || x.status === 'covered').length,
    contributionCount: (r.contributions || []).length,
  }));
  // Guarantee fund: settled guarantee deposits minus amounts already used to
  // cover a missed contribution. The fund exists so one miss does not break
  // the round for everyone else — repeat misses still freeze the member.
  const guaranteeInvoiceIds = new Set((c.guaranteeDeposits || []).map((g) => g.invoiceId));
  const fundPaid = new Set();
  let fundSettledPi = 0;
  for (const r of allReceipts()) {
    if (!isSettledReceipt(r) || !guaranteeInvoiceIds.has(r.subject?.invoiceId)) continue;
    const pid = r.subject?.paymentId || r.receiptId;
    if (fundPaid.has(pid)) continue;
    fundPaid.add(pid);
    fundSettledPi += Number(r.subject?.amountPi || 0);
  }
  const guaranteeUsedPi = Math.round(Number(c.guaranteeUsedPi || 0) * 100) / 100;
  return {
    ...c,
    rounds,
    completedRounds: rounds.filter((r) => r.status === 'complete').length,
    roundCount: rounds.length,
    guaranteeFundPi: Math.round(fundSettledPi * 100) / 100,
    guaranteeUsedPi,
    guaranteeAvailablePi: Math.max(0, Math.round((fundSettledPi - guaranteeUsedPi) * 100) / 100),
  };
}

const circleParticipant = (c, session) =>
  c.organizerUid === session.uid || (c.members || []).some((m) => sameUsername(m, session.username));

route('POST', '/api/circles', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  const title = String(body.title || '').trim();
  const members = [...new Set((Array.isArray(body.members) ? body.members : []).map((m) => String(m).trim()).filter(Boolean))];
  const contribution = Number(body.contributionPi);
  const rawRounds = Number(body.rounds ?? members.length);
  const roundsCount = Number.isFinite(rawRounds) ? Math.min(36, Math.max(1, Math.round(rawRounds))) : members.length;
  const rawInterval = Number(body.intervalDays ?? 30);
  const intervalDays = [7, 30].includes(rawInterval) ? rawInterval : 30;
  if (!title) return json(res, 400, { error: 'a circle title is required' });
  if (members.length < 2 || members.length > 20) return json(res, 400, { error: 'members must list 2 to 20 Pi usernames' });
  if (!Number.isFinite(contribution) || contribution <= 0 || contribution > 10000) {
    return json(res, 400, { error: 'a positive contributionPi (<= 10000) is required' });
  }
  const circle = {
    id: newId('circle'),
    organizerUid: ctx.session.uid,
    organizerUsername: ctx.session.username,
    title: title.slice(0, 120),
    contributionPi: Math.round(contribution * 100) / 100,
    intervalDays,
    members,
    guaranteeUsedPi: 0,
    guaranteeDeposits: members.map((username) => {
      const invoice = {
        id: newId('inv'),
        label: `${title.slice(0, 70)} — guarantee deposit`,
        memo: `Circle guarantee deposit for ${username}`.slice(0, 120),
        // One full share per member: the fund can always cover one missed
        // contribution, which is the entire point of holding it.
        amountPi: Math.round(contribution * 100) / 100,
        kind: 'circle-guarantee',
        active: true,
        tenantId: defaultTenant().id,
        createdBy: ctx.session.uid,
        createdAt: new Date().toISOString(),
      };
      db().invoices.unshift(invoice);
      return { username, invoiceId: invoice.id, amountPi: invoice.amountPi };
    }),
    rounds: Array.from({ length: roundsCount }, (_, i) => ({
      seq: i + 1,
      recipientUsername: members[i % members.length],
      dueDate: new Date(Date.now() + (i + 1) * intervalDays * 86400000).toISOString(),
      status: 'scheduled',
      contributions: [],
      completedAt: null,
    })),
    status: 'active',
    createdAt: new Date().toISOString(),
  };
  // AssuredCircle plan (additive): position-scaled lock requirements are
  // planning evidence on the circle record; existing flows are unchanged.
  circle.assuredPlan = planCircle({ memberCount: members.length, installmentPi: String(circle.contributionPi) });
  db().circles.unshift(circle);
  save();
  event('circle.created', { circleId: circle.id, members: members.length, rounds: roundsCount, actor: ctx.session.username });
  json(res, 201, { circle: circleView(circle) });
});

// AssuredCircle preview: collateral-complete plan for a proposed جمعية
// (members x installment), optionally evaluating one position against a
// member's locked deposit + guarantor stake. Pure planning — moves nothing.
route('POST', '/api/circles/shield/plan', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  let plan;
  try {
    plan = planCircle({
      memberCount: body.memberCount,
      installmentPi: body.installmentPi,
      lockPct: body.lockPct,
      releaseNowPct: body.releaseNowPct,
    });
  } catch (err) {
    return json(res, 422, { error: err.message, code: 'INVALID_PLAN' });
  }
  let evaluation = null;
  if (body.position != null) {
    try {
      evaluation = evaluateCircleTurn({
        plan,
        position: body.position,
        lockedPi: body.lockedPi != null ? String(body.lockedPi) : '0',
        guarantorStakePi: body.guarantorStakePi != null ? String(body.guarantorStakePi) : '0',
      });
    } catch (err) {
      return json(res, 422, { error: err.message, code: 'INVALID_PLAN' });
    }
  }
  json(res, 200, { plan, evaluation });
});

route('GET', '/api/circles/mine', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  json(res, 200, { circles: (db().circles || []).filter((c) => circleParticipant(c, ctx.session)).map(circleView) });
});

route('POST', '/api/circles/:id/rounds/:seq/open', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const circle = (db().circles || []).find((c) => c.id === ctx.params.id);
  if (!circle) return json(res, 404, { error: 'circle not found' });
  if (circle.organizerUid !== ctx.session.uid) return json(res, 403, { error: 'only the organizer opens rounds' });
  const round = (circle.rounds || []).find((r) => r.seq === Number(ctx.params.seq));
  if (!round) return json(res, 404, { error: 'round not found' });
  if (round.status !== 'scheduled') return json(res, 409, { error: `round is ${round.status}, not scheduled` });
  const tenant = defaultTenant();
  round.contributions = circle.members.map((username) => {
    const invoice = {
      id: newId('inv'),
      label: `${circle.title.slice(0, 70)} — round ${round.seq}`,
      memo: `Circle contribution round ${round.seq} for ${username}`.slice(0, 120),
      amountPi: circle.contributionPi,
      kind: 'circle-contribution',
      active: true,
      tenantId: tenant.id,
      createdBy: ctx.session.uid,
      createdAt: new Date().toISOString(),
    };
    db().invoices.unshift(invoice);
    return { username, invoiceId: invoice.id, amountPi: circle.contributionPi, status: 'pending', paidAt: null, receiptId: null };
  });
  round.status = 'open';
  save();
  event('circle.round_opened', { circleId: circle.id, seq: round.seq, actor: ctx.session.username });
  json(res, 200, { circle: circleView(circle) });
});

route('POST', '/api/circles/:id/rounds/:seq/cover', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const circle = (db().circles || []).find((c) => c.id === ctx.params.id);
  if (!circle) return json(res, 404, { error: 'circle not found' });
  if (circle.organizerUid !== ctx.session.uid) return json(res, 403, { error: 'only the organizer covers a missed contribution' });
  const round = (circle.rounds || []).find((r) => r.seq === Number(ctx.params.seq));
  if (!round) return json(res, 404, { error: 'round not found' });
  if (round.status !== 'open') return json(res, 409, { error: `round is ${round.status}, not open` });
  const view = circleView(circle);
  if (view.guaranteeAvailablePi < circle.contributionPi) {
    return json(res, 409, { error: 'guarantee fund does not cover a full contribution yet', code: 'FUND_INSUFFICIENT', guaranteeAvailablePi: view.guaranteeAvailablePi });
  }
  const missed = (round.contributions || []).find((x) => x.status !== 'paid' && x.status !== 'covered');
  if (!missed) return json(res, 409, { error: 'no missed contribution to cover' });
  missed.status = 'covered';
  missed.coveredAt = new Date().toISOString();
  circle.guaranteeUsedPi = Math.round((Number(circle.guaranteeUsedPi || 0) + circle.contributionPi) * 100) / 100;
  if ((round.contributions || []).every((x) => x.status === 'paid' || x.status === 'covered')) {
    round.status = 'complete';
    round.completedAt = new Date().toISOString();
    event('circle.round_complete', { circleId: circle.id, seq: round.seq, recipient: round.recipientUsername, covered: missed.username, actor: ctx.session.username });
    if ((circle.rounds || []).every((r) => r.status === 'complete')) circle.status = 'complete';
  }
  save();
  event('circle.contribution_covered', { circleId: circle.id, seq: round.seq, coveredUsername: missed.username, actor: ctx.session.username });
  json(res, 200, { circle: circleView(circle) });
});

route('GET', '/api/circles/:id', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const circle = (db().circles || []).find((c) => c.id === ctx.params.id);
  if (!circle) return json(res, 404, { error: 'circle not found' });
  if (!circleParticipant(circle, ctx.session)) return json(res, 403, { error: 'this circle belongs to other Pioneers' });
  json(res, 200, { circle: circleView(circle) });
});

route('DELETE', '/api/invoices/:id', async (req, res, ctx) => {
  // Retiring a price changes what the store charges, so it belongs to the owner
  // just as much as publishing one does.
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  // Cross-tenant ids answer exactly like missing ones: no existence oracle.
  const invoice = db().invoices.find((i) => i.id === ctx.params.id && i.tenantId === tenant.id);
  if (!invoice) return json(res, 404, { error: 'invoice not found' });
  // Money already moved against this price: retiring it keeps the history intact.
  invoice.active = false;
  invoice.retiredAt = new Date().toISOString();
  invoice.retiredBy = ctx.session.uid;
  save();
  event('invoice.retired', { invoiceId: invoice.id, tenantId: tenant.id, actor: ctx.session.username });
  json(res, 200, { ok: true, invoice });
});

route('POST', '/api/intents', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required — sign in first' });
  const tenant = requestedTenant(req, ctx);
  const invoice = openInvoices().find(
    (i) => i.id === (ctx.body || {}).invoiceId && (!tenant || i.tenantId === tenant.id)
  );
  if (!invoice) return json(res, 404, { error: 'invoice not found in the server price book' });
  if (((invoice.kind === 'facility-tranche' || invoice.kind === 'direct-deal-tranche') || invoice.kind === 'bnpl-early-payoff') && closedInvoiceIds().includes(invoice.id)) {
    return json(res, 409, { error: 'this amount is already settled or out of date', code: 'INVOICE_CLOSED' });
  }
  const idemKey = idemKeyOf(req);
  if (idemKey) {
    const priorIntent = (db().intents || []).find(
      (i) => i.idemKey === idemKey && i.uid === ctx.session.uid && i.invoiceId === invoice.id
    );
    if (priorIntent) return json(res, 200, { intent: priorIntent, idempotent: true });
  }
  // Pricing + intent creation for one invoice serialize with its settlement
  // (same key as completePayment): two concurrent opens cannot reprice the
  // invoice under each other's intents.
  await withKeyLock(`invoice:${invoice.id}`, async () => {
  // Graduated facilities: a tranche invoice opens only after the previous
  // tranche settled. This is the Receipt-Backed Security tranche lock.
  if ((invoice.kind === 'facility-tranche' || invoice.kind === 'direct-deal-tranche')) {
    const facility = (db().facilities || []).find((f) => f.id === invoice.facilityId);
    const tranche = facility?.tranches?.find((t) => t.invoiceId === invoice.id);
    if (facility && tranche && tranche.seq > 1) {
      const previous = facility.tranches.find((t) => t.seq === tranche.seq - 1);
      if (previous && previous.status !== 'paid') {
        return json(res, 409, {
          error: `tranche ${previous.seq} must settle before tranche ${tranche.seq} opens`,
          code: 'TRANCHE_LOCKED',
          facilityId: facility.id,
        });
      }
    }
    if (facility && tranche && facility.bnplPlan) {
      try {
        const priced = await priceFacilityLines(facility, [tranche]);
        invoice.amountPi = priced.totalPi;
        tranche.amountPi = priced.totalPi;
        invoice.collar = priced.lines[0].collar;
        tranche.collar = invoice.collar;
        save();
      } catch (err) { return json(res, 502, { error: err.message, code: err.code || 'PRICE_UNAVAILABLE' }); }
    }
  }
  if (invoice.kind === 'bnpl-early-payoff') {
    const facility = (db().facilities || []).find(f => f.id === invoice.facilityId);
    if (!facility || facility.borrowerUid !== ctx.session.uid) return json(res, 403, { error: 'Only the borrower may pay this plan.', code: 'NOT_THE_BORROWER' });
    const pending = (facility.tranches || []).filter(t => t.status !== 'paid');
    try {
      const priced = await priceFacilityLines(facility, pending);
      invoice.amountPi = priced.totalPi;
      invoice.tranchesCovered = pending.map(t => t.seq);
      invoice.payoffLines = priced.lines;
      save();
    } catch (err) { return json(res, 502, { error: err.message, code: err.code || 'PRICE_UNAVAILABLE' }); }
  }
  const intent = makeIntent({ invoice, uid: ctx.session.uid, username: ctx.session.username });
  if (idemKey) {
    intent.idemKey = idemKey;
    save();
  }
  json(res, 201, { intent });
  });
});

const reply = (res, result, extra = {}) =>
  json(res, 200, {
    verdict: result.decision.verdict,
    reason: result.decision.reason,
    checks: result.decision.checks,
    receipt: result.receipt,
    piar1: result.piar1 || null,
    idempotent: !!result.idempotent,
    ...extra,
  });

route('POST', '/api/payments/authorize', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  await ensureFreshState();
  const { intentId, paymentId } = ctx.body || {};
  let intent = db().intents.find((i) => i.id === intentId);
  if (!intent) {
    // Sibling instance may have written the intent inside our TTL window:
    // one forced refresh + re-lookup before any 404.
    await ensureFreshState(0);
    intent = db().intents.find((i) => i.id === intentId);
  }
  if (!intent) return json(res, 404, { error: 'authorization intent not found' });
  if (!paymentId) return json(res, 400, { error: 'paymentId is required' });
  if (intent.uid !== ctx.session.uid) return json(res, 403, { error: 'this authorization belongs to another Pioneer' });
  const invoice = db().invoices.find((i) => i.id === intent.invoiceId);
  const result = await authorizePayment({ intent, invoice, paymentId, session: ctx.session });
  reply(res, result);
});

route('POST', '/api/payments/complete', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  await ensureFreshState();
  const { intentId, paymentId } = ctx.body || {};
  let intent = db().intents.find((i) => i.id === intentId);
  if (!intent) {
    await ensureFreshState(0);
    intent = db().intents.find((i) => i.id === intentId);
  }
  if (!intent) return json(res, 404, { error: 'authorization intent not found' });
  if (!paymentId) return json(res, 400, { error: 'paymentId is required' });
  if (intent.uid !== ctx.session.uid) return json(res, 403, { error: 'this authorization belongs to another Pioneer' });
  const invoice = db().invoices.find((i) => i.id === intent.invoiceId);
  const result = await completePayment({ intent, invoice, paymentId, session: ctx.session });
  reply(res, result);
});

// Pi hands an interrupted payment back to the app with nothing but its id
// (onIncompletePaymentFound). Resuming is safe and idempotent: it completes what
// was already authorized, and it never invents an ALLOW for a payment it cannot
// tie to a server-side intent.
route('POST', '/api/payments/resume', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  await ensureFreshState();
  const { paymentId } = ctx.body || {};
  if (!paymentId) return json(res, 400, { error: 'paymentId is required' });

  const record = db().payments.find((p) => p.id === paymentId);
  const unknown = (reason) =>
    json(res, 200, {
      verdict: VERDICT.UNKNOWN,
      reason,
      checks: [{ id: 'resume', label: 'Interrupted payment matches a server intent', pass: false, detail: reason }],
      receipt: null,
      resumed: true,
    });

  if (!record) return unknown('no authorization intent exists on this server for that payment');
  if (record.uid && record.uid !== ctx.session.uid) return json(res, 403, { error: 'this payment belongs to another Pioneer' });
  const intent = db().intents.find((i) => i.id === record.intentId);
  if (!intent) return unknown('the authorization intent behind this payment is no longer stored');
  const invoice = db().invoices.find((i) => i.id === intent.invoiceId);

  // UNKNOWN_HOLD hardening: concurrent resumes of the SAME interrupted
  // payment serialize on a per-payment lock (the per-invoice settlement
  // lock inside completePayment remains the money guard). The completion
  // path re-reads the payment authoritatively from the platform before
  // settling anything — a resume can never invent an ALLOW, and an
  // already-PAID record replays its sealed receipt idempotently.
  const result = await withKeyLock(`payment:${paymentId}`, () =>
    completePayment({ intent, invoice, paymentId, session: ctx.session })
  );
  reply(res, result, {
    resumed: true,
    reconciliation: {
      state: result.decision?.verdict === 'ALLOW' ? 'SETTLED' : result.decision?.verdict || 'UNKNOWN',
      authoritativeRecheck: true,
      fundsOutcome: result.decision?.verdict === 'ALLOW' ? 'settled' : result.decision?.verdict === 'BLOCK' ? 'held_or_refused' : 'pending_reconciliation',
      note: 'UNKNOWN stays pending: never delivered, never success. The stuck-payment sweeper keeps reconciling server-side.',
    },
  });
});

// The Pi SDK's onCancel path. A payment may be cancelled only before it is
// settled; once PAID, cancellation would be a lie about funds that moved.
route('POST', '/api/payments/cancel', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  await ensureFreshState();
  const { paymentId } = ctx.body || {};
  if (!paymentId) return json(res, 400, { error: 'paymentId is required' });

  const record = db().payments.find((p) => p.id === paymentId);
  if (!record) return json(res, 404, { error: 'no payment on record for this id' });
  if (record.uid && record.uid !== ctx.session.uid) return json(res, 403, { error: 'this payment belongs to another Pioneer' });
  if (record.status === 'PAID') return json(res, 409, { error: 'a settled payment cannot be cancelled', code: 'ALREADY_SETTLED' });

  try {
    await pi.cancel(paymentId);
  } catch (err) {
    return json(res, err.status && err.status < 500 ? err.status : 502, {
      error: 'the platform did not confirm the cancellation',
      detail: String(err.message || err),
      code: 'CANCEL_FAILED',
    });
  }
  record.status = 'CANCELLED';
  record.verdict = VERDICT.BLOCK;
  save();
  event('payment.cancelled', { paymentId });
  json(res, 200, { ok: true, paymentId, status: 'CANCELLED', note: 'a cancelled payment cannot be completed later' });
});

/* --------------------------------------------------------- A2U payouts */

function a2uLedger() {
  const state = db();
  if (!Array.isArray(state.a2u)) state.a2u = [];
  return state.a2u;
}

function a2uSpentToday() {
  const today = new Date().toISOString().slice(0, 10);
  return a2uLedger()
    .filter((entry) => typeof entry.at === 'string' && entry.at.startsWith(today))
    .reduce((sum, entry) => sum + Number(entry.amountPi || 0), 0);
}

// App-to-user payout under an explicit operator policy: store-owner session
// only, a per-payment cap and a per-day cap. Disabled unless PI_A2U_ENABLED=1.
// Legacy unlinked money endpoint cannot safely prove an obligation or recipient.
route('POST', '/api/payments/a2u', async (req, res, ctx) => {
  if (!A2U_ENABLED) {
    return json(res, 503, { error: 'A2U payouts are disabled on this deployment', code: 'A2U_DISABLED', hint: 'set PI_A2U_ENABLED=1' });
  }
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  if (!isStoreOwner(ctx.session)) {
    return json(res, 403, { error: 'only the store owner can authorize payouts', code: 'A2U_OPERATOR_REQUIRED' });
  }
  if(pi.mode==='live')return json(res,503,{code:'LINKED_TRANSFER_REQUIRED',error:'Use a source-linked seller or refund transfer. Creation is not proof of payment.'});
  const body = ctx.body || {};
  const toUid = String(body.toUid || '').trim();
  const amountPi = Number(body.amountPi);
  const memo = String(body.memo || 'CoreGuard payout').slice(0, 120);
  if (!toUid || toUid.length > 128) return json(res, 400, { error: 'toUid is required (at most 128 chars)' });
  if (!Number.isFinite(amountPi) || amountPi <= 0) return json(res, 400, { error: 'amountPi must be a positive number', code: 'AMOUNT_INVALID' });
  if (amountPi > A2U_MAX_PER_PAYMENT) {
    return json(res, 422, { error: `amount exceeds the per-payment cap ${A2U_MAX_PER_PAYMENT} PI`, code: 'A2U_OVER_LIMIT', maxPerPayment: A2U_MAX_PER_PAYMENT });
  }
  const spent = a2uSpentToday();
  if (spent + amountPi > A2U_MAX_PER_DAY) {
    return json(res, 422, { error: `amount exceeds the daily cap ${A2U_MAX_PER_DAY} PI`, code: 'A2U_DAILY_LIMIT_EXCEEDED', spentToday: spent, maxPerDay: A2U_MAX_PER_DAY });
  }

  let payout;
  try {
    payout = await pi.createA2UPayment({ amount: amountPi, memo, toUid, metadata: { source: 'coreguard-a2u' } });
  } catch (err) {
    return json(res, 502, { error: 'the platform did not confirm the payout', code: 'A2U_FAILED', detail: String(err.message || err) });
  }

  const record = {
    id: payout?.identifier || newId('a2u'),
    uid: toUid,
    amountPi,
    memo,
    at: new Date().toISOString(),
    status: 'COMPLETED',
    mode: pi.mode,
  };
  a2uLedger().push(record);
  save();
  event('a2u.payout', { id: record.id, amountPi, uid: toUid });

  const receipt = buildReceipt({
    subject: {
      receiptId: newId('rcpt'),
      paymentId: record.id,
      uid: toUid,
      amountPi,
      network: pi.network,
      mode: pi.mode,
      invoiceId: null,
      invoiceLabel: 'A2U payout',
    },
    steps: [
      {
        kind: 'a2u',
        at: record.at,
        payload: { toUid, amountPi, memo, maxPerPayment: A2U_MAX_PER_PAYMENT, spentTodayAfter: spent + amountPi },
      },
    ],
    checks: [
      {
        id: 'a2u_policy',
        label: 'Operator payout policy',
        pass: true,
        detail: `per-payment <= ${A2U_MAX_PER_PAYMENT} PI; spent today ${spent + amountPi} of ${A2U_MAX_PER_DAY} PI`,
      },
    ],
    verdict: VERDICT.ALLOW,
    reason: 'operator-authorized app-to-user payout recorded',
    network: pi.network,
    mode: pi.mode,
    key: receiptKey(),
  });
  storeReceipt(receipt, { kind: 'a2u', status: 'COMPLETED' });
  json(res, 200, { ok: true, verdict: VERDICT.ALLOW, payout: record, receipt });
});

function transferList() { db().piTransfers ??= []; return db().piTransfers; }
async function reserveOutgoingBudget(amount) {
 if(STORE_BACKEND!=='postgres')return true;
 const maximum=toStroops(String(A2U_MAX_PER_DAY));
 if(amount>BigInt(Number.MAX_SAFE_INTEGER)||maximum>BigInt(Number.MAX_SAFE_INTEGER))return false;
 const day=new Date().toISOString().slice(0,10),key=`outgoing-budget:${pi.network}:${day}`;
 const result=await pgQuery('INSERT INTO leases(name,owner,expires_at) VALUES($1,$2,$3) ON CONFLICT(name) DO UPDATE SET expires_at=leases.expires_at+$3 WHERE leases.expires_at+$3<=$4 RETURNING name',[key,'Pi outgoing reserved stroops',Number(amount),Number(maximum)]);
 return result.rows.length===1;
}

route('GET','/api/transfers/mine',async(req,res,ctx)=>{
  if(!ctx.session) return json(res,401,{error:'Pi session required'});
  json(res,200,{transfers:transferList().filter(t=>t.uid===ctx.session.uid||isStoreOwner(ctx.session)).slice(0,100)});
});
// A named operator reconciles the exact collected Pi; never an USD ledger credit.
route('POST','/api/transfers/seller-allocation',async(req,res,ctx)=>{
 if(!ctx.session||!isStoreOwner(ctx.session))return json(res,403,{code:'OWNER_REQUIRED'});
 const b=ctx.body||{},payment=readPayment(b.paymentId);
 if(!payment||payment.status!=='PAID'||b.confirmReconciled!==true)return json(res,409,{code:'RECONCILIATION_REQUIRED'});
 if(transferList().some(t=>t.paymentId===payment.id))return json(res,409,{code:'ALLOCATION_FROZEN'});
 let net,fee,reserve,refund;
 try{
  net=toStroops(String(b.netPi));fee=toStroops(String(b.feePi));reserve=toStroops(String(b.reservePi));
  refund=refundsForPayment(payment.id).filter(r=>r.status!=='REFUSED').reduce((n,r)=>n+toStroops(r.amountPi),0n);
  if(net<=0n||fee<0n||reserve<0n||net+fee+reserve+refund!==toStroops(String(payment.amountPi)))return json(res,422,{code:'ALLOCATION_TOTAL_MISMATCH'});
 }catch{return json(res,422,{code:'AMOUNT_INVALID'});}
 db().sellerAllocations??=[];
 const rec={paymentId:payment.id,network:pi.network,netPi:String(b.netPi),feePi:String(b.feePi),reservePi:String(b.reservePi),refundPi:String(refund),reconciled:true,reconciledBy:ctx.session.uid,at:new Date().toISOString()};
 const index=db().sellerAllocations.findIndex(a=>a.paymentId===payment.id);
 if(index>=0)db().sellerAllocations[index]=rec;else db().sellerAllocations.push(rec);
 save();json(res,200,{allocation:rec,transferred:false});
});
route('POST','/api/transfers',async(req,res,ctx)=>{
  if(!ctx.session||!isStoreOwner(ctx.session)) return json(res,403,{code:'OWNER_REQUIRED'});
  if(!A2U_ENABLED || (pi.mode==='live' && pi.network==='mainnet' && process.env.PI_MAINNET_OUTGOING_APPROVED!=='1')) return json(res,503,{code:'A2U_APPROVAL_REQUIRED'});
  if(process.env.VERCEL && STORE_BACKEND!=='postgres') return json(res,503,{code:'DURABLE_STORAGE_REQUIRED'});
  const b=ctx.body||{};
  if(!validRequestKey(b.requestKey)) return json(res,422,{code:'REQUEST_KEY_REQUIRED'});
  const previous=transferList().find(t=>t.requestKey===b.requestKey);
  if(previous) return json(res,200,{transfer:previous,idempotent:true});
  const payment=readPayment(b.paymentId);
  if(!payment||payment.status!=='PAID') return json(res,409,{code:'SETTLED_PAYMENT_REQUIRED'});
  let uid,toWallet,amountPi,refund=null;
  if(b.kind==='REFUND') {
    refund=refundsForPayment(payment.id).find(r=>r.id===b.refundId);
    if(!refund||refund.status!=='AWAITING_TRANSFER') return json(res,409,{code:'APPROVED_REFUND_REQUIRED'});
    if(transferList().some(t=>t.refundId===refund.id)) return json(res,409,{code:'TRANSFER_EXISTS'});
    const original=await pi.getPaymentDTO(payment.id);
    uid=payment.uid;toWallet=original?.from_address;amountPi=refund.amountPi;
  } else if(b.kind==='SELLER') {
    const invoice=db().invoices.find(i=>i.id===payment.invoiceId);
    const f=(db().facilities||[]).find(f=>f.id===invoice?.facilityId);
    const instruction=f?.settlementInstruction;
    const profile=(db().settlementProfiles||[]).find(p=>p.tenantKey===instruction?.tenantKey);
    if(!instruction||instruction.payoutAsset!=='PI'||!profile?.ownerUid) return json(res,409,{code:'SELLER_INSTRUCTION_REQUIRED'});
    // Upfront financing cannot be inferred from a buyer's paid tranche.
    if(instruction.model!=='MERCHANT_FUNDED') return json(res,409,{code:'FUNDER_ALLOCATION_REQUIRED'});
    uid=profile.ownerUid;toWallet=instruction.payoutDestination;amountPi=String(b.amountPi||'');
    let amount,available;
    try {
      amount=toStroops(amountPi);
      const held=refundsForPayment(payment.id).filter(r=>r.status!=='REFUSED').reduce((n,r)=>n+toStroops(r.amountPi),0n);
      const allocated=transferList().filter(t=>t.paymentId===payment.id&&t.kind==='SELLER').reduce((n,t)=>n+toStroops(t.amountPi),0n);
      // Operator must reconcile the net seller entitlement including fees,
      // collateral and reserve. Default deny unless its exact Pi allocation
      // was reconciled, not a client-supplied claim of the gross amount.
      const allocation=(db().sellerAllocations||[]).find(a=>a.paymentId===payment.id && a.reconciled===true && a.network===pi.network);
      if(!allocation) return json(res,409,{code:'RECONCILED_SELLER_ALLOCATION_REQUIRED'});
      available=toStroops(allocation.netPi)-allocated;
      const collected=toStroops(String(payment.amountPi))-held-allocated;
      if(amount<=0n||amount>available||amount>collected) return json(res,422,{code:'SELLER_AMOUNT_EXCEEDS_AVAILABLE'});
    } catch { return json(res,422,{code:'AMOUNT_INVALID'}); }
  } else return json(res,422,{code:'TRANSFER_KIND_INVALID'});
  if(!uid||!/^G[A-Z2-7]{55}$/.test(toWallet||'')) return json(res,409,{code:'VERIFIED_RECIPIENT_REQUIRED'});
  let amount;try{amount=toStroops(amountPi);}catch{return json(res,422,{code:'AMOUNT_INVALID'});}
  const spent=transferList().filter(t=>t.at.slice(0,10)===new Date().toISOString().slice(0,10)).reduce((n,t)=>n+toStroops(t.amountPi),0n);
  if(amount<=0n||amount>toStroops(String(A2U_MAX_PER_PAYMENT))||spent+amount>toStroops(String(A2U_MAX_PER_DAY))) return json(res,422,{code:'A2U_OVER_LIMIT'});
  if(!await claimExternalAction('transfer:'+payment.id))return json(res,409,{code:'PAYMENT_TRANSFER_ALREADY_CLAIMED'});
  if(!await reserveOutgoingBudget(amount))return json(res,422,{code:'A2U_DAILY_LIMIT_EXCEEDED'});
  const transfer={id:newId('transfer'),requestKey:b.requestKey,paymentId:payment.id,refundId:refund?.id||null,kind:b.kind,uid,toWallet,fromWallet:db().wallet,amountPi,network:pi.network,mode:pi.mode,status:'CREATING',at:new Date().toISOString(),platformPaymentId:null,txid:null};
  if(transferList().some(t=>t.paymentId===payment.id))return json(res,409,{code:'PAYMENT_TRANSFER_ALREADY_CLAIMED'});
  transferList().push(transfer);save();await flushStorage();
  try {
    const dto=await pi.createA2UPayment({amount:Number(amountPi),memo:`CoreGuard ${b.kind}`,toUid:uid,metadata:{transferId:transfer.id,toWallet,fromWallet:db().wallet,network:pi.network}});
    transfer.platformPaymentId=dto?.identifier||null;transfer.status=transfer.platformPaymentId?'AWAITING_CHAIN':'UNKNOWN';
  } catch { transfer.status='UNKNOWN'; }
  save();await flushStorage();
  json(res,202,{transfer,completed:false});
});
route('POST','/api/transfers/:id/confirm',async(req,res,ctx)=>{
  if(!ctx.session||!isStoreOwner(ctx.session)) return json(res,403,{code:'OWNER_REQUIRED'});
  const transfer=transferList().find(t=>t.id===ctx.params.id && t.network===pi.network);
  if(!transfer?.platformPaymentId) return json(res,409,{code:'TRANSFER_NOT_CREATED'});
  if(transfer.status==='CONFIRMED') return json(res,200,{transfer,idempotent:true});
  let dto;try{dto=await pi.getPaymentDTO(transfer.platformPaymentId);}catch{return json(res,502,{code:'TRANSFER_NOT_CONFIRMED'});}
  if(!confirmOutgoing(dto,{paymentId:transfer.platformPaymentId,uid:transfer.uid,network:transfer.network,amountPi:transfer.amountPi,fromWallet:transfer.fromWallet,toWallet:transfer.toWallet})) return json(res,409,{code:'TRANSFER_NOT_CONFIRMED',transfer});
  if(transferList().some(t=>t.id!==transfer.id && t.txid===dto.transaction.txid)) return json(res,409,{code:'TRANSACTION_ALREADY_USED'});
  transfer.status='CONFIRMED';transfer.txid=dto.transaction.txid;transfer.confirmedAt=new Date().toISOString();
  const receipt=buildReceipt({subject:{receiptId:newId('rcpt'),paymentId:transfer.platformPaymentId,sourcePaymentId:transfer.paymentId,transferId:transfer.id,amountPi:transfer.amountPi,uid:transfer.uid,payee:transfer.toWallet,txid:transfer.txid},steps:[{kind:'pi_outgoing_confirmed',at:transfer.confirmedAt,payload:{network:transfer.network,direction:'app_to_user',txid:transfer.txid}}],checks:[{id:'pi_outgoing',label:'Pi confirms the outgoing transfer and frozen recipient',pass:true,detail:transfer.platformPaymentId}],verdict:VERDICT.ALLOW,reason:'Outgoing Pi transfer confirmed by Platform read-back',network:pi.network,mode:pi.mode,key:receiptKey()});
  transfer.receiptId=receipt.receiptId;storeReceipt(receipt,{kind:'pi-transfer',status:'CONFIRMED'});

  const refund=transfer.refundId?refundsForPayment(transfer.paymentId).find(r=>r.id===transfer.refundId):null;
  if(refund){refund.status='SETTLED';refund.settlement='PI_TRANSFER_CONFIRMED';refund.settledAt=transfer.confirmedAt;refund.txid=transfer.txid;refund.transferId=transfer.id;refund.receiptId=transfer.receiptId;}
  save();await flushStorage();json(res,200,{transfer});
});

route('GET', '/api/receipts', async (req, res, ctx) => {
  const url = new URL(req.url, 'http://localhost');
  const rawLimit = url.searchParams.get('limit');
  const parsed = rawLimit === null ? NaN : Number(rawLimit);
  const limit = Number.isFinite(parsed) ? Math.min(200, Math.max(1, Math.floor(parsed))) : 12;
  const verdict = url.searchParams.get('verdict');
  const kind = url.searchParams.get('kind');

  let list = allReceipts();
  const tenant = requestedTenant(req, ctx);
  if (tenant) list = list.filter((r) => tenantOfReceipt(r)?.id === tenant.id);
  if (verdict) list = list.filter((r) => r.verdict === verdict);
  if (kind) list = list.filter((r) => (r.kind || 'flow') === kind);

  const recent = list.slice(0, limit).map((r) => ({
    receiptId: r.receiptId,
    verdict: r.verdict,
    invoiceLabel: r.subject?.invoiceLabel,
    amountPi: r.subject?.amountPi,
    issuedAt: r.issuedAt,
    uid: maskUid(r.subject?.uid),
    kind: r.kind || 'flow',
    reason: r.reason,
  }));
  json(res, 200, {
    receipts: recent,
    total: list.length,
    limit,
    hasMore: list.length > recent.length,
    evidenceFormat: EVIDENCE_FORMAT,
  });
});

route('GET', '/api/receipts/:id', async (req, res, ctx) => {
  const receipt = findReceiptById(ctx.params.id);
  if (!receipt) return json(res, 404, { error: 'receipt not found' });
  // The PIAR/1 authorization behind this payment, when there is one. It is the
  // other half of the proof: the evidence receipt says what happened, this says
  // what was authorized before the wallet opened. Read-only, and the verifier UI
  // re-checks it against the published key instead of trusting this response.
  const paymentId = receipt.subject?.paymentId;
  const payment = paymentId ? db().payments.find((candidate) => candidate.id === paymentId) : null;
  const authorization = payment?.piar1 || null;
  // The piar1 step lives in the authorization receipt (it is sealed before the
  // payment), so the link is found there and the two receipts share a payment id.
  const authorizationEvidence = paymentId ? findReceiptForPayment(paymentId, 'authorization') : null;
  const linkStep = authorizationEvidence?.steps?.find((step) => step.kind === 'piar1') || null;
  json(res, 200, {
    receipt,
    authorization,
    linkStep,
    authorizationEvidenceId: authorizationEvidence?.receiptId || null,
  });
});

route('POST', '/api/verify/receipt', async (req, res, ctx) => {
  const body = ctx.body || {};
  // Accept either { receipt: {...} }, a bare receipt object, or { receiptId }.
  let receipt = body.receipt || (Array.isArray(body.steps) ? body : null);
  // Only fall back to storage when no receipt body was supplied — otherwise a
  // caller could "verify" an edited receipt and silently get the stored copy.
  if (!receipt && body.receiptId) receipt = findReceiptById(body.receiptId);
  if (!receipt) return json(res, 404, { error: 'receipt not found — pass receiptId or a receipt object' });
  const result = verifySeal(receipt);
  json(res, 200, { status: result.status, checks: result.checks, receiptId: result.receiptId, verdict: result.verdict });
});

/* ------------------------------------------------- unified execution assurance
   cg-assurance/1 links intent, authorization, execution, settlement and the
   final verdict. The five elements are recomputed by every verifier; these
   routes are the server-side lane over the same primitives the suite tests. */

let assuranceStorePromise = null;
async function getAssuranceStore() {
  if (!assuranceStorePromise) {
    assuranceStorePromise = (async () => {
      if (STORE_BACKEND === 'postgres') {
        // The main store is shared and durable, so assurance cases are too:
        // a case authorized on one serverless instance survives a cold start
        // and is visible to every other instance.
        const store = createPostgresAssuranceStore({ query: pgQuery });
        await store.init();
        return store;
      }
      try {
        return createSqliteAssuranceStore();
      } catch (err) {
        // Node 20 has no node:sqlite (or an unwritable data dir). Keep the
        // endpoints usable, but say in the log that this process is not
        // durable instead of pretending it is.
        console.warn(`ASSURANCE: durable store unavailable (${err.message}); using memory store`);
        return createMemoryAssuranceStore();
      }
    })();
  }
  return assuranceStorePromise;
}

function assuranceIssuerKeys() {
  return [keypair('issuer').publicKey, ...issuerKeyHistory().map((key) => key.spki)];
}

function assuranceAllowlist() {
  // The adapter's allowlist is the set of wallets this deployment actually owns,
  // never whatever destination happens to be inside a case. A tampered case
  // therefore cannot widen its own execution target.
  const wallets = new Set([db().wallet, APP_WALLET].filter(Boolean));
  for (const tenant of tenants()) if (tenant.wallet) wallets.add(tenant.wallet);
  return [...wallets];
}

function assuranceAdapterFor() {
  return createPiPaymentAdapter({
    transport: pi,
    appWallet: db().wallet,
    allowlist: assuranceAllowlist(),
    maxAmountPi: process.env.PI_ASSURANCE_MAX_PI || '100',
  });
}

async function assuranceCaseFor(ctx, caseId) {
  const caseDoc = await (await getAssuranceStore()).get(caseId);
  if (!caseDoc) return { error: { status: 404, body: { error: 'assurance case not found' } } };
  if (!ctx.session || ctx.session.uid !== caseDoc.actor.uid) {
    return { error: { status: 403, body: { error: 'this assurance case belongs to another Pioneer' } } };
  }
  return { caseDoc };
}

route('GET', '/api/assurance', async (req, res, ctx) => {
  const cases = (await (await getAssuranceStore()).list())
    .slice(0, 50)
    .map((doc) => ({
      caseId: doc.caseId,
      operation: doc.operation,
      state: doc.state,
      verdict: doc.verification_result?.verdict || null,
      actor: doc.actor.username,
      amount: doc.intent.amount,
      createdAt: doc.created_at,
      updatedAt: doc.updated_at,
    }));
  json(res, 200, { protocol: ASSURANCE_PROTOCOL, cases });
});

route('POST', '/api/assurance/authorize', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const { intentId, paymentId } = ctx.body || {};
  const intent = db().intents.find((i) => i.id === intentId);
  if (!intent) return json(res, 404, { error: 'authorization intent not found' });
  if (intent.uid !== ctx.session.uid) return json(res, 403, { error: 'this authorization belongs to another Pioneer' });
  if (!paymentId) return json(res, 400, { error: 'paymentId is required' });
  const invoice = db().invoices.find((i) => i.id === intent.invoiceId);
  if (!invoice) return json(res, 404, { error: 'invoice not found' });

  let piarIntent;
  try {
    piarIntent = createPaymentIntent({
      network: pi.network === 'mainnet' ? 'pinet:mainnet' : 'pinet:testnet',
      paymentId,
      amount: String(intent.amountPi),
      destination: intent.payee,
      memo: invoice.id,
    });
  } catch (err) {
    return json(res, 422, { error: `cannot form a valid payment intent: ${err.message}` });
  }

  const decision = evaluateAuthorization({
    intent,
    invoice,
    paymentId,
    uid: ctx.session.uid,
    appWallet: intent.payee || db().wallet,
    usedNonces: db().nonces,
    settledInvoiceIds: settledInvoiceIds(),
    seenPaymentIds: seenPaymentIds(),
    now: now(),
  });

  const idempotencyKey = assuranceSha256(canonical({ operation: 'pi.payment', intentId, paymentId }));
  const { case: caseDoc, replay } = await authorizeAssuranceCase({
    actor: { uid: ctx.session.uid, username: ctx.session.username, kind: 'human' },
    intent: piarIntent,
    policy: decision,
    nonce: intent.nonce,
    idempotencyKey,
    signer: keypair('issuer'),
    store: await getAssuranceStore(),
  });
  event('assurance.authorized', { caseId: caseDoc.caseId, verdict: decision.verdict, paymentId });
  json(res, replay ? 200 : 201, {
    case: caseDoc,
    verdict: decision.verdict,
    reason: decision.reason,
    checks: decision.checks,
    idempotent: replay,
  });
});

route('POST', '/api/assurance/execute', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const { caseId } = ctx.body || {};
  const found = await assuranceCaseFor(ctx, caseId);
  if (found.error) return json(res, found.error.status, found.error.body);
  try {
    const result = await executeAssuranceCase({
      caseDoc: found.caseDoc,
      input: found.caseDoc.intent,
      adapter: assuranceAdapterFor(),
      issuerPublicKeys: assuranceIssuerKeys(),
      store: await getAssuranceStore(),
    });
    event('assurance.executed', { caseId: found.caseDoc.caseId, executed: result.executed, pending: result.pending });
    json(res, 200, { case: result.case, executed: result.executed, pending: result.pending, idempotent: !!result.replay });
  } catch (err) {
    json(res, err.status || 409, { error: err.message, code: err.code || 'EXECUTION_REFUSED', detail: err.detail || null });
  }
});

route('POST', '/api/assurance/settle', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const { caseId, txid } = ctx.body || {};
  const found = await assuranceCaseFor(ctx, caseId);
  if (found.error) return json(res, found.error.status, found.error.body);
  let observation;
  try {
    const adapter = assuranceAdapterFor();
    ({ observation } = await adapter.settle({ caseId: found.caseDoc.caseId, intent: found.caseDoc.intent, txid }));
  } catch (err) {
    return json(res, err.status || 409, { error: err.message, code: err.code || 'SETTLEMENT_REFUSED' });
  }
  const result = await settleAssuranceCase({
    caseDoc: found.caseDoc,
    observation,
    signer: keypair('issuer'),
    store: await getAssuranceStore(),
  });
  event('assurance.settled', { caseId: found.caseDoc.caseId, verdict: result.verdict, settled: result.settled });
  json(res, 200, { case: result.case, verdict: result.verdict, settled: result.settled });
});

route('POST', '/api/assurance/verify', async (req, res, ctx) => {
  const body = ctx.body || {};
  const caseDoc = body.case || (body.caseId ? await (await getAssuranceStore()).get(body.caseId) : null);
  if (!caseDoc) return json(res, 404, { error: 'case not found — pass caseId or a case object' });
  const result = verifyAssuranceCase(caseDoc, { issuerPublicKeys: assuranceIssuerKeys() });
  json(res, 200, result);
});

route('GET', '/api/assurance/:caseId', async (req, res, ctx) => {
  const caseDoc = await (await getAssuranceStore()).get(ctx.params.caseId);
  if (!caseDoc) return json(res, 404, { error: 'assurance case not found' });
  json(res, 200, { case: caseDoc, verification: verifyAssuranceCase(caseDoc, { issuerPublicKeys: assuranceIssuerKeys() }) });
});

/* --------------------------------------------------------------- proof backend
   cg-proof/1 signs a Merkle root over evidence items. It proves inclusion and
   authenticity of evidence, not correctness of an execution. */

route('POST', '/api/proof/build', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const body = ctx.body || {};
  // A caller may name evidence, but may never supply the digest: the server
  // resolves every id against its own store. Otherwise this route would be an
  // oracle that signs arbitrary claims with the issuer key.
  let items;
  if (Array.isArray(body.items)) {
    items = [];
    for (const requested of body.items) {
      const id = String(requested?.id || '');
      const type = String(requested?.type || '');
      if (type === 'receipt') {
        const receipt = findReceiptById(id);
        if (!receipt) return json(res, 404, { error: `receipt ${id} not found` });
        items.push({ id: receipt.receiptId, type: 'receipt', digest: receipt.chainHead });
      } else if (type === 'assurance') {
        const doc = await (await getAssuranceStore()).get(id);
        if (!doc) return json(res, 404, { error: `assurance case ${id} not found` });
        items.push({ id: doc.caseId, type: 'assurance', digest: assuranceSha256(canonical(doc)) });
      } else {
        return json(res, 422, { error: `unknown evidence type ${JSON.stringify(type)}; use receipt or assurance` });
      }
    }
  } else {
    const receipts = allReceipts()
      .slice(-10)
      .map((receipt) => ({ id: receipt.receiptId, type: 'receipt', digest: receipt.chainHead }));
    const cases = (await (await getAssuranceStore()).list())
      .slice(0, 10)
      .map((doc) => ({ id: doc.caseId, type: 'assurance', digest: assuranceSha256(canonical(doc)) }));
    items = [...receipts, ...cases];
  }
  if (!items.length) return json(res, 422, { error: 'no evidence items to prove' });
  try {
    const proof = buildEvidenceProof({ items, signer: keypair('issuer') });
    json(res, 201, { proof });
  } catch (err) {
    json(res, 422, { error: err.message });
  }
});

route('POST', '/api/proof/verify', async (req, res, ctx) => {
  const body = ctx.body || {};
  if (!body.proof) return json(res, 400, { error: 'proof is required' });
  json(res, 200, verifyEvidenceProof(body.proof, { pinnedIssuers: assuranceIssuerKeys() }));
});

// Counters are per tenant: a merchant dashboard must not be able to infer another
// merchant's volume from a number. `?tenant=`/`X-Tenant` picks one, an unknown
// value is a 404 rather than a silent fallback, and the one deliberately global
// number (the shared evidence file's size) says so in its own field.
route('GET', '/api/stats', async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const asked = String(req.headers['x-tenant'] || url.searchParams.get('tenant') || '').trim();
  const tenant = asked ? tenantByAny(asked) : defaultTenant();
  if (!tenant) return json(res, 404, { error: 'tenant not found' });
  const receipts = allReceipts().filter((r) => tenantOfReceipt(r)?.id === tenant.id);
  const counts = receipts.reduce((acc, r) => {
    acc[r.verdict] = (acc[r.verdict] || 0) + 1;
    return acc;
  }, {});
  json(res, 200, {
    scope: 'tenant',
    tenant: { id: tenant.id, slug: tenant.slug },
    receipts: receipts.length,
    allow: counts[VERDICT.ALLOW] || 0,
    block: counts[VERDICT.BLOCK] || 0,
    unknown: counts[VERDICT.UNKNOWN] || 0,
    evidenceFormat: EVIDENCE_FORMAT,
    evidenceBytes: evidenceFileBytes(),
    evidenceBytesScope: 'global — every tenant shares one append-only evidence file',
    paidPi: db()
      .payments.filter((p) => p.tenantId === tenant.id && p.status === 'PAID')
      .reduce((sum, p) => sum + Number(p.amountPi || 0), 0),
    mode: pi.mode,
    network: pi.network,
  });
});

// Operations surface: aggregate counters only, never a payment id, a uid or a
// secret. It is safe to expose to an internal scraper.
route('GET', '/api/metrics', async (req, res) => {
  const counts = receiptCounts();
  const mem = process.memoryUsage();
  json(res, 200, {
    version: VERSION,
    uptimeSeconds: Math.floor(process.uptime()),
    mode: pi.mode,
    network: pi.network,
    requests: metrics.requests,
    averageDurationMs: metrics.requests ? Math.round((metrics.durationMs / metrics.requests) * 10) / 10 : 0,
    http: Object.fromEntries([...metrics.http.entries()].sort()),
    receipts: {
      total: counts.ALLOW + counts.BLOCK + counts.UNKNOWN,
      allow: counts.ALLOW,
      block: counts.BLOCK,
      unknown: counts.UNKNOWN,
      evidenceFormat: EVIDENCE_FORMAT,
      evidenceBytes: evidenceFileBytes(),
    },
    storage: {
      backend: STORE_BACKEND,
      databaseBytes: databaseBytes(),
      lease: (() => {
        const lease = leaseInfo();
        return lease ? { owner: lease.owner, expiresInMs: Math.max(0, lease.expiresAt - Date.now()) } : null;
      })(),
    },
    rateBuckets: rateBuckets.size,
    sharedRateLimit: RATE_SHARED,
    memory: { rss: mem.rss, heapUsed: mem.heapUsed },
    piar1: PIAR1_ENABLED ? 'ENABLED' : 'DISABLED',
    tenants: {
      total: db().tenants.length,
      byTenant: Object.fromEntries(
        db().tenants.map((t) => [
          t.id,
          {
            payments: db().payments.filter((p) => p.tenantId === t.id).length,
            paid: db().payments.filter((p) => p.tenantId === t.id && p.status === 'PAID').length,
            invoices: db().invoices.filter((i) => i.tenantId === t.id && i.active !== false).length,
          },
        ])
      ),
    },
    audit: { entries: readAudit({ limit: 500 }).length, bytes: auditBytes() },
  });
});

// Daily evidence anchor: one signed Merkle root over a day's receipts.
// Anyone holding the anchor + leaves can recompute the root and check the
// signature against the published issuer key, without trusting this server.
route('GET', '/api/anchor', async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const date = url.searchParams.get('date') || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return json(res, 400, { error: 'date must be YYYY-MM-DD', code: 'MALFORMED_INPUT' });
  }
  let anchor;
  try {
    anchor = buildDailyAnchor(date);
  } catch (err) {
    return json(res, 400, { error: String(err?.message || err), code: 'MALFORMED_INPUT' });
  }
  json(res, 200, { anchor });
});

route('POST', '/api/anchor/verify', async (req, res, ctx) => {
  const anchor = ctx.body?.anchor;
  if (!anchor || typeof anchor !== 'object') {
    return json(res, 400, { error: 'anchor is required', code: 'MALFORMED_INPUT' });
  }
  const result = verifyDailyAnchor(anchor);
  json(res, 200, { valid: result.valid, reason: result.reason });
});

route('POST', '/api/anchor/publish', async (req, res, ctx) => {
  if (!ANCHOR_WITNESS_URL) {
    return json(res, 503, { error: 'no anchor witness is configured', code: 'ANCHOR_WITNESS_NOT_CONFIGURED', hint: 'set PI_ANCHOR_WITNESS_URL' });
  }
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  if (!isStoreOwner(ctx.session)) {
    return json(res, 403, { error: 'only the store owner can publish anchors', code: 'ANCHOR_PUBLISH_FORBIDDEN' });
  }
  const date = String(ctx.body?.date || new Date().toISOString().slice(0, 10));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return json(res, 400, { error: 'date must be YYYY-MM-DD', code: 'MALFORMED_INPUT' });
  }
  const anchor = buildDailyAnchor(date);
  let witness;
  try {
    witness = await anchorPublisher.publish({ url: ANCHOR_WITNESS_URL, anchor });
  } catch (err) {
    return json(res, 502, { error: 'the witness did not accept the anchor', code: 'ANCHOR_PUBLISH_FAILED', detail: String(err?.payload?.reason || err?.message || err) });
  }
  event('anchor.published', { date, root: anchor.root, count: anchor.count });
  json(res, 200, { ok: true, witness, anchor });
});

// B2B attestation service: a signed envelope over a tenant's verified
// receipts (+ today's anchor root), verifiable offline forever after.
// Issuance is owner-only and fail-closed: no verified receipts for the
// tenant, no attestation.
route('POST', '/api/attestations', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required — only the tenant owner can issue attestations' });
  const tenant = ctx.body?.tenantId ? tenantByAny(ctx.body.tenantId) : defaultTenant();
  if (!tenant) return json(res, 404, { error: 'tenant not found', code: 'TENANT_NOT_FOUND' });
  if (!tenantOwner(ctx.session, tenant)) {
    return json(res, 403, { error: 'only the tenant owner can issue attestations', code: 'ATTESTATION_FORBIDDEN' });
  }
  if (subscriptionGateEnabled()) {
    const nowSec = Math.floor(Date.now() / 1000);
    db().subscriptions ??= {};
    const subRecord = ensureTrial(db().subscriptions[tenant.id], nowSec);
    db().subscriptions[tenant.id] = subRecord;
    const entitlement = evaluateEntitlement(subRecord, nowSec);
    save();
    if (!entitlement.entitled) {
      const contractTier = await contractEntitled(tenant);
      if (!contractTier) {
        return json(res, 402, {
          error: 'an active CoreGuard Verify Pro subscription is required to issue attestations',
          code: 'SUBSCRIPTION_REQUIRED',
          serviceId: SUBSCRIPTION_SERVICE.id,
        });
      }
    }
  }
  const receiptRefs = [];
  for (const receipt of allReceipts()) {
    if (tenantOfReceipt(receipt)?.id !== tenant.id) continue;
    if (receipt.verdict !== 'ALLOW') continue;
    if (verifySeal(receipt).status !== 'VALID') continue;
    if (typeof receipt.chainHead !== 'string') continue;
    receiptRefs.push({ receiptId: receipt.receiptId, chainHead: receipt.chainHead });
  }
  if (!receiptRefs.length) {
    return json(res, 409, { error: 'no verified receipts for this tenant yet — nothing to attest', code: 'INSUFFICIENT_EVIDENCE' });
  }
  let anchorRoot = null;
  try {
    anchorRoot = buildDailyAnchor(new Date().toISOString().slice(0, 10)).root;
  } catch {
    anchorRoot = null;
  }
  let attestation;
  try {
    attestation = buildMerchantAttestation({ tenantId: tenant.id, tenantName: tenant.name, receiptRefs, anchorRoot });
  } catch (err) {
    return json(res, 400, { error: String(err?.message || err), code: 'MALFORMED_INPUT' });
  }
  db().attestations ??= [];
  db().attestations.push(attestation);
  save();
  event('attestation.issued', { tenantId: tenant.id, attestationId: attestation.id, count: attestation.receiptCount });
  json(res, 200, { attestation });
});

route('GET', '/api/attestations/:id', async (req, res, ctx) => {
  const found = (db().attestations || []).find((a) => a.id === ctx.params.id);
  if (!found) return json(res, 404, { error: 'attestation not found', code: 'ATTESTATION_NOT_FOUND' });
  json(res, 200, { attestation: found });
});

route('POST', '/api/attestations/verify', async (req, res, ctx) => {
  const attestation = ctx.body?.attestation;
  if (!attestation || typeof attestation !== 'object') {
    return json(res, 400, { error: 'attestation is required', code: 'MALFORMED_INPUT' });
  }
  const result = verifyMerchantAttestation(attestation);
  json(res, 200, { valid: result.valid, reason: result.reason });
});

// CoreGuard Verify Pro subscription (Developer Portal service ID 588, Pi
// Testnet). Entitlement is checked fail-closed; see server/subscription.mjs.
const contractEntitled = async (tenant) => {
  const subscriber = tenant?.wallet;
  if (!subscriber) return null;
  const source = process.env.PI_SUBSCRIPTION_SOURCE || db().wallet;
  for (const tier of SUBSCRIPTION_TIERS) {
    const active = await isSubscriptionActiveOnChain({
      subscriber,
      serviceId: tier.id,
      source,
      rpcUrl: process.env.PI_SUBSCRIPTION_RPC_URL || undefined,
      contractId: process.env.PI_SUBSCRIPTION_CONTRACT || undefined,
    });
    if (active === true) return tier;
  }
  return null;
};

const subscriptionStatusPayload = (tenant) => {
  const nowSec = Math.floor(Date.now() / 1000);
  db().subscriptions ??= {};
  const record = ensureTrial(db().subscriptions[tenant.id], nowSec);
  db().subscriptions[tenant.id] = record;
  save();
  return {
    service: { ...SUBSCRIPTION_SERVICE },
    services: SUBSCRIPTION_TIERS.map((tier) => ({ ...tier })),
    gateEnabled: subscriptionGateEnabled(),
    entitlement: evaluateEntitlement(record, nowSec),
  };
};

route('GET', '/api/subscriptions/me', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const tenant = defaultTenant();
  if (!tenant) return json(res, 404, { error: 'tenant not found', code: 'TENANT_NOT_FOUND' });
  if (!tenantOwner(ctx.session, tenant)) {
    return json(res, 403, { error: 'only the tenant owner can view this subscription', code: 'SUBSCRIPTION_FORBIDDEN' });
  }
  const payload = subscriptionStatusPayload(tenant);
  const tier = await contractEntitled(tenant);
  payload.contract = { entitled: tier ? true : null, serviceId: tier?.id ?? null };
  if (tier && !payload.entitlement.entitled) {
    payload.entitlement = { ...payload.entitlement, entitled: true, basis: 'contract' };
  }
  json(res, 200, payload);
});

route('POST', '/api/subscriptions/claim', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const tenant = defaultTenant();
  if (!tenant) return json(res, 404, { error: 'tenant not found', code: 'TENANT_NOT_FOUND' });
  if (!tenantOwner(ctx.session, tenant)) {
    return json(res, 403, { error: 'only the tenant owner can claim a subscription', code: 'SUBSCRIPTION_FORBIDDEN' });
  }
  const txid = typeof ctx.body?.txid === 'string' ? ctx.body.txid.trim().toLowerCase() : '';
  const nowSec = Math.floor(Date.now() / 1000);
  db().subscriptions ??= {};
  const record = ensureTrial(db().subscriptions[tenant.id], nowSec);
  db().subscriptions[tenant.id] = record;
  if (record.usedTxids.includes(txid)) {
    return json(res, 409, { error: 'this subscription payment was already claimed', code: 'SUBSCRIPTION_TXID_USED' });
  }
  let grantedTier = null;
  let lastVerdict = null;
  for (const tier of SUBSCRIPTION_TIERS) {
    const verdict = await verifySubscriptionClaim({ txid, payee: db().wallet, horizonVerifier, nowSec, amountPi: tier.pricePi });
    if (verdict.ok) {
      grantedTier = tier;
      break;
    }
    lastVerdict = verdict;
  }
  if (!grantedTier) {
    return json(res, 400, {
      error: lastVerdict?.detail || 'subscription payment could not be verified',
      code: lastVerdict?.code || 'SUBSCRIPTION_PAYMENT_INVALID',
    });
  }
  record.paidUntil = Math.max(nowSec, Number(record.paidUntil) || 0) + grantedTier.periodSeconds;
  record.usedTxids.push(txid);
  save();
  event('subscription.extended', { tenantId: tenant.id, txid, serviceId: grantedTier.id, paidUntil: record.paidUntil });
  json(res, 200, subscriptionStatusPayload(tenant));
});

// The public half of the store identity: who owns it (username only) and whether
// this session is that owner. `claimable` is what the hub turns into a button, and
// it is only ever true for an unowned sandbox demo store.
route('GET', '/api/merchant', async (req, res, ctx) => {
  const owner = merchantOwner();
  json(res, 200, {
    owner: owner ? { username: owner.username, source: owner.source } : null,
    isOwner: isStoreOwner(ctx.session),
    claimable: !owner && !!ctx.session && CLAIM_DEMO,
    claimPolicy: CLAIM_DEMO ? 'sandbox-demo' : 'operator-only',
    rule: 'The price book is public to read. The ledger and every price-book write belong to the store owner.',
  });
});

// One-way sandbox claim. It only works in the demo lane and only while the store
// has no owner: an owned store answers 409 even to its own owner (the claim is a
// write, not a status check), and a live deployment never accepts one at all.
route('POST', '/api/merchant/claim', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required — claiming a store is a signed statement' });
  const owner = merchantOwner();
  if (owner) return json(res, 409, { error: 'this store already has an owner', owner: owner.username });
  if (!CLAIM_DEMO) {
    return json(res, 403, {
      error: `this deployment does not accept first-come claims — the store owner must be configured: ${OWNER_SETUP}`,
      code: 'OWNER_NOT_CONFIGURED',
      claimPolicy: 'operator-only',
    });
  }
  db().merchant = {
    uid: ctx.session.uid,
    username: ctx.session.username,
    claimedAt: new Date().toISOString(),
  };
  save();
  event('merchant.claimed', { uid: ctx.session.uid });
  json(res, 200, { ok: true, owner: { username: ctx.session.username, source: 'claim' } });
});

route('GET', '/api/merchant/summary', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const payments = db().payments.filter((p) => p.tenantId === tenant.id);
  const totals = { paidPi: 0, paid: 0, blocked: 0, unknown: 0, approved: 0 };
  for (const p of payments) {
    if (p.status === 'PAID') {
      totals.paid += 1;
      totals.paidPi += Number(p.amountPi || 0);
    } else if (p.verdict === VERDICT.BLOCK || p.status === VERDICT.BLOCK) totals.blocked += 1;
    else if (p.status === VERDICT.UNKNOWN) totals.unknown += 1;
    else if (p.status === 'APPROVED') totals.approved += 1;
  }
  json(res, 200, {
    tenant: publicTenant(tenant),
    owner: { username: merchantOwner()?.username || null },
    wallet: tenant.wallet || db().wallet,
    invoices: db().invoices.filter((i) => i.active !== false && i.tenantId === tenant.id).slice(0, 30),
    payments: payments.slice(0, 25).map((p) => ({
      id: p.id,
      invoiceId: p.invoiceId,
      amountPi: p.amountPi,
      status: p.status,
      verdict: p.verdict,
      txid: p.txid || null,
      createdAt: p.createdAt,
      uid: maskUid(p.uid),
    })),
    totals: { ...totals, paidPi: Math.round(totals.paidPi * 100) / 100 },
    // Raw request logs are noise in a merchant view; keep the business events.
    events: db()
      .events.filter((e) => e.type !== 'request' && (!e.tenantId || e.tenantId === tenant.id))
      .slice(0, 12),
  });
});

/* --------------------------------------------------------------- tenancy */

route('GET', '/api/tenants', async (req, res, ctx) =>
  json(res, 200, {
    tenants: tenants().map((t) => ({ ...publicTenant(t), isOwner: tenantOwner(ctx.session, t) })),
    defaultTenantId: defaultTenant()?.id || null,
    rule: 'A tenant owns a price book, a receiving wallet and the payments against it. Evidence receipts stay public to verify; the ledger does not.',
  })
);

// A merchant creates its own namespace. The wallet must be a real Pi address: the
// authorization receipt binds it, so a placeholder here would be refused later at
// the worst possible moment.
route('POST', '/api/tenants', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required — a tenant has an owner' });
  const body = ctx.body || {};
  const name = String(body.name || '').trim();
  const wallet = String(body.wallet || '').trim();
  const slug = String(body.slug || name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  if (!name || !slug) return json(res, 400, { error: 'name is required' });
  if (!isPiAddress(wallet)) {
    return json(res, 400, {
      error: 'wallet must be a Pi address (G… 56 characters) — it is the payee every receipt binds',
      code: 'PI_ADDRESS_INVALID',
    });
  }
  if (tenantByAny(slug) || tenantByAny(name)) return json(res, 409, { error: 'that tenant slug is taken' });
  const tenant = {
    id: newId('tnt'),
    slug,
    name: name.slice(0, 80),
    wallet,
    ownerUid: ctx.session.uid,
    status: 'active',
    createdAt: new Date().toISOString(),
  };
  db().tenants.push(tenant);
  save();
  event('tenant.created', { tenantId: tenant.id, slug: tenant.slug, actor: ctx.session.username });
  json(res, 201, { tenant: publicTenant(tenant) });
});

// The merchant's own audit trail: append-only on disk, filtered by tenant, owner
// only. Evidence receipts stay public; who did what does not.
route('GET', '/api/audit', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const url = new URL(req.url, 'http://localhost');
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 50));
  json(res, 200, {
    tenant: publicTenant(tenant),
    entries: readAudit({ tenantId: tenant.id, limit }),
    bytes: auditBytes(),
    format: 'ndjson/1',
  });
});

// The badge is public proof for one invoice, not a window into a merchant's
// ledger. The invoice must belong to the requested tenant (default otherwise) and
// a foreign id answers 404 like every other cross-tenant read, so a badge probe
// cannot be used to learn what another merchant is charging or whether it sold.
route('GET', '/api/badge/:invoiceId', async (req, res, ctx) => {
  const url = new URL(req.url, 'http://localhost');
  const asked = String(req.headers['x-tenant'] || url.searchParams.get('tenant') || '').trim();
  const tenant = asked ? tenantByAny(asked) : defaultTenant();
  const cors = { 'Access-Control-Allow-Origin': '*' };
  if (!tenant) return json(res, 404, { error: 'tenant not found' }, cors);
  const invoice = db().invoices.find((i) => i.id === ctx.params.invoiceId && i.tenantId === tenant.id);
  if (!invoice) {
    return json(res, 404, { invoiceId: ctx.params.invoiceId, verified: false, error: 'invoice not found', code: 'NOT_FOUND' }, cors);
  }
  const settled = db().payments.filter((p) => p.invoiceId === invoice.id && p.tenantId === tenant.id && p.status === 'PAID');
  const verified = settled.length > 0;
  json(
    res,
    200,
    {
      invoiceId: invoice.id,
      tenant: tenant.slug,
      scope: 'invoice',
      verified, // fails closed: no settled receipt, no badge
      payments: settled.length,
      amountPi: Math.round(settled.reduce((sum, p) => sum + Number(p.amountPi || 0), 0) * 100) / 100,
      label: invoice.label || null,
      basis: verified ? 'settled receipts only' : 'no settled receipt — badge withheld',
    },
    cors
  );
});

// The attack lab is a teaching surface for the demo tenant, not a per-merchant
// tool: it writes receipts into the default tenant and never touches another
// merchant's payment. It says so instead of quietly reading whatever is first.
route('GET', '/api/attack/scenarios', async (req, res) =>
  json(res, 200, {
    scenarios: ATTACKS.map(({ id, title, tag, expected, naive, explain, stage }) => ({ id, title, tag, expected, naive, explain, stage })),
    lane: 'sandbox',
    scope: 'default-tenant-only',
    tenant: defaultTenant()?.id || DEFAULT_TENANT_ID,
  })
);

route('POST', '/api/attack/:id', async (req, res, ctx) => {
  const asked = requestedTenant(req, ctx);
  if (asked && asked.id !== (defaultTenant()?.id || DEFAULT_TENANT_ID)) {
    return json(res, 400, {
      error: 'the attack lab writes into the default tenant only',
      code: 'ATTACK_LAB_DEFAULT_ONLY',
      tenant: defaultTenant()?.slug || 'default',
    });
  }
  const result = await runAttack(ctx.params.id);
  if (!result) return json(res, 404, { error: 'unknown scenario' });
  json(res, 200, result);
});

/* -------------------------------- mandates, refunds, disputes, webhooks, exports */

// A webhook is a courtesy notification: queueing one must never fail a payment.
function emitSafely(tenantId, type, data) {
  try {
    const tenant = tenantById(tenantId);
    if (!tenant || !endpointsFor(tenant.id).length) return;
    emit({ tenant, type, data });
    dispatchDue({ tenantId }).catch(() => {});
  } catch (err) {
    console.warn(`WEBHOOK: could not queue ${type}: ${err?.message || err}`);
  }
}

const readPayment = (id) => db().payments.find((p) => p.id === id) || null;

route('GET', '/api/mandates', async (req, res, ctx) => {
  const tenant = requestedTenant(req, ctx);
  if (tenant) {
    if (!tenantOwner(ctx.session, tenant)) return ownerOnly(res, ctx.session);
    return json(res, 200, {
      tenant: publicTenant(tenant),
      mandates: mandatesForTenant(tenant.id).map((mandate) => publicMandate(mandate)),
    });
  }
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  json(res, 200, { mandates: mandatesForPayer(ctx.session.uid).map((mandate) => publicMandate(mandate)) });
});

// Only the payer can grant spending permission, and only to one merchant.
route('POST', '/api/mandates', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required — a mandate is the payer’s permission' });
  const body = ctx.body || {};
  const tenant = (body.tenant && tenantByAny(body.tenant)) || requestedTenant(req, ctx);
  if (!tenant) return json(res, 404, { error: 'tenant not found' });
  try {
    const mandate = createMandate({
      tenant,
      payer: ctx.session,
      capPi: body.capPi,
      dailyCapPi: body.dailyCapPi ?? body.capPi,
      expiresAt: Date.parse(body.expiresAt),
      invoiceIds: body.invoiceIds,
      label: body.label,
    });
    emitSafely(tenant.id, 'mandate.created', { mandateId: mandate.id, capPi: mandate.capPi, expiresAt: mandate.expiresAt });
    json(res, 201, { mandate: publicMandate(mandate) });
  } catch (err) {
    json(res, 400, { error: String(err?.message || err), code: 'MANDATE_INVALID' });
  }
});

route('POST', '/api/mandates/:id/revoke', async (req, res, ctx) => {
  if (!ctx.session) return json(res, 401, { error: 'Pi session required' });
  const mandate = mandateById(ctx.params.id);
  if (!mandate) return json(res, 404, { error: 'mandate not found' });
  const tenant = tenantById(mandate.tenantId);
  const allowed = ctx.session.uid === mandate.payerUid || tenantOwner(ctx.session, tenant);
  if (!allowed) return json(res, 403, { error: 'only the payer or the receiving merchant can revoke this mandate' });
  revokeMandate({ mandate, actor: ctx.session.username, reason: (ctx.body || {}).reason });
  emitSafely(mandate.tenantId, 'mandate.revoked', { mandateId: mandate.id });
  json(res, 200, { mandate: publicMandate(mandate) });
});

/**
 * An agent charges under a mandate. The mandate is judged before the wallet is
 * opened; a refusal is final and returns the reason code, never a silent retry.
 */
route('POST', '/api/mandates/:id/charge', async (req, res, ctx) => {
  const mandate = mandateById(ctx.params.id);
  if (!mandate) return json(res, 404, { error: 'mandate not found' });
  const tenant = tenantById(mandate.tenantId);
  if (!tenant) return json(res, 404, { error: 'the merchant this mandate names no longer exists' });
  const allowed = !!ctx.session && (ctx.session.uid === mandate.payerUid || tenantOwner(ctx.session, tenant));
  if (!allowed) return json(res, 403, { error: 'only the payer or the receiving merchant can charge this mandate' });

  const body = ctx.body || {};
  const invoice = openInvoices().find((i) => i.id === body.invoiceId && i.tenantId === tenant.id);
  if (!invoice) return json(res, 404, { error: 'invoice not found in this merchant’s price book' });

  const verdict = checkMandate({ mandate, tenantId: tenant.id, invoiceId: invoice.id, amountPi: invoice.amountPi });
  if (!verdict.ok) {
    emitSafely(tenant.id, 'payment.blocked', { mandateId: mandate.id, invoiceId: invoice.id, code: verdict.code });
    return json(res, 402, {
      error: verdict.reason,
      code: verdict.code,
      // Nothing was authorized, so nothing was charged: say both.
      charged: false,
      mandate: publicMandate(mandate),
    });
  }

  const paymentId = String(body.paymentId || newId('pi_mandate'));
  const intent = makeIntent({ invoice, uid: mandate.payerUid, username: mandate.payerName || 'agent (mandate)' });
  // Reserve the cap before the async payment: two concurrent charges can no
  // longer both pass the same remaining balance. A refused payment releases it.
  recordMandateUse({ mandate, paymentId, amountPi: invoice.amountPi });
  let result;
  try {
    result = await authorizePayment({
      intent,
      invoice,
      paymentId,
      session: { uid: mandate.payerUid, username: mandate.payerName || 'agent (mandate)' },
    });
  } catch (err) {
    releaseMandateUse({ mandate, paymentId });
    throw err;
  }

  if (result.decision.verdict === VERDICT.ALLOW) {
    emitSafely(tenant.id, 'payment.authorized', { paymentId, invoiceId: invoice.id, mandateId: mandate.id, amountPi: invoice.amountPi });
  } else {
    releaseMandateUse({ mandate, paymentId });
    emitSafely(tenant.id, 'payment.blocked', { paymentId, invoiceId: invoice.id, mandateId: mandate.id });
  }
  reply(res, result, { mandate: publicMandate(mandate), charged: result.decision.verdict === VERDICT.ALLOW });
});

/* refunds */

function refundReceipt({ payment, tenant, refund, remainingBefore }) {
  return buildReceipt({
    subject: {
      receiptId: newId('rcpt'),
      paymentId: payment.id,
      invoiceId: payment.invoiceId,
      invoiceLabel: payment.invoiceLabel || null,
      amountPi: refund.amountPi,
      payee: tenant.wallet,
      tenantId: tenant.id,
      kind: 'refund',
      refundId: refund.id,
    },
    steps: [
      { kind: 'refund_request', at: refund.requestedAt, payload: { refundId: refund.id, reason: refund.reason, requestedBy: refund.requestedBy } },
      {
        kind: 'refund_settlement',
        at: new Date().toISOString(),
        payload: { settlement: pi.mode === 'sandbox' ? 'SANDBOX_RECORDED' : 'PLATFORM_REFUND', note: 'a refund record is not an on-chain transfer' },
      },
    ],
    checks: [
      { id: 'payment_paid', label: 'The payment being refunded was settled', pass: true, detail: payment.txid || 'settled' },
      {
        id: 'amount_within_payment',
        label: 'Refund stays within the settled amount',
        pass: true,
        detail: `${refund.amountPi} Pi of ${remainingBefore} Pi refundable`,
      },
      { id: 'tenant_owner', label: 'Refunded by the merchant that was paid', pass: true, detail: tenant.slug },
    ],
    verdict: VERDICT.ALLOW,
    reason: 'refund recorded against the settled payment',
    network: pi.network,
    mode: pi.mode,
    key: receiptKey(),
  });
}

// Buyer-owned support cases. Acceptance does not cancel a plan or move Pi.
route('GET','/api/buyer/cases',async(req,res,ctx)=>{
 if(!ctx.session) return json(res,401,{error:'Pi session required'});
 const ids=new Set(db().payments.filter(p=>p.uid===ctx.session.uid).map(p=>p.id));
 json(res,200,{refunds:(db().refunds||[]).filter(r=>ids.has(r.paymentId)),disputes:(db().disputes||[]).filter(d=>ids.has(d.paymentId))});
});
route('POST','/api/buyer/cases',async(req,res,ctx)=>{
 if(!ctx.session) return json(res,401,{error:'Pi session required'});
 const b=ctx.body||{},payment=readPayment(b.paymentId);
 if(!canRequestBuyerCase(payment,ctx.session)) return json(res,404,{code:'OWN_SETTLED_PAYMENT_REQUIRED'});
 const tenant=tenantById(payment.tenantId||DEFAULT_TENANT_ID);
 if(!tenant) return json(res,409,{code:'RECEIVER_NOT_RECORDED'});
 if(b.kind==='REFUND') {
   if(!validRequestKey(b.requestKey))return json(res,422,{code:'REQUEST_KEY_REQUIRED'});
   const requested=requestRefund({payment,tenant,amountPi:b.amountPi??payment.amountPi,reason:b.reason,actor:ctx.session.username,requestKey:b.requestKey});
   if(!requested.ok) return json(res,409,{code:requested.code,error:requested.error});
   return json(res,requested.idempotent?200:201,{refund:requested.refund,transferred:false});
 }
 if(b.kind!=='DISPUTE') return json(res,422,{code:'CASE_KIND_INVALID'});
 const opened=openDispute({payment,tenant,reason:b.reason,evidence:b.evidence,actor:ctx.session.username});
 if(!opened.ok) return json(res,409,{code:opened.code,error:opened.error});
 json(res,201,{dispute:opened.dispute,transferred:false});
});
route('POST','/api/refunds/:id/approve',async(req,res,ctx)=>{
 const tenant=tenantGate(req,res,ctx);if(!tenant)return;
 const refund=refundsForTenant(tenant.id).find(r=>r.id===ctx.params.id);
 if(!refund)return json(res,404,{code:'REFUND_NOT_FOUND'});
 if(refund.status!=='REQUESTED')return json(res,200,{refund,idempotent:true});
 settleRefund({refund,receiptId:null,mode:pi.mode});
 json(res,200,{refund,transferred:false});
});
route('GET', '/api/refunds', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const list = refundsForTenant(tenant.id);
  json(res, 200, {
    tenant: publicTenant(tenant),
    refunds: list.slice(0, 100),
    totals: { count: list.length, settledPi: list.filter((r) => r.status === 'SETTLED').reduce((sum, r) => sum + Number(r.amountPi), 0) },
  });
});

route('POST', '/api/refunds', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const body = ctx.body || {};
  const payment = readPayment(body.paymentId);
  if (!payment) return json(res, 404, { error: 'payment not found' });
  const remainingBefore = refundablePi(payment);
  const requested = requestRefund({
    payment,
    tenant,
    amountPi: body.amountPi ?? payment.amountPi,
    reason: body.reason,
    actor: ctx.session.username,
    requestKey: body.requestKey || req.headers['idempotency-key'] || null,
  });
  if (!requested.ok) return json(res, 409, { error: requested.error, code: requested.code, refundablePi: remainingBefore });
  if (requested.idempotent) return json(res, 200, { refund: requested.refund, idempotent: true });

  const receipt = refundReceipt({ payment, tenant, refund: requested.refund, remainingBefore });
  storeReceipt(receipt, { kind: 'refund', status: pi.mode === 'sandbox' ? 'SETTLED' : 'AWAITING_TRANSFER' });
  settleRefund({ refund: requested.refund, receiptId: receipt.receiptId, mode: pi.mode });
  emitSafely(tenant.id, pi.mode === 'sandbox' ? 'refund.settled' : 'refund.awaiting_transfer', {
    refundId: requested.refund.id,
    paymentId: payment.id,
    amountPi: requested.refund.amountPi,
    receiptId: receipt.receiptId,
  });
  json(res, 201, { refund: requested.refund, receipt, settlement: requested.refund.settlement });
});

/* disputes */

route('GET', '/api/disputes', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  json(res, 200, { tenant: publicTenant(tenant), disputes: disputesForTenant(tenant.id).slice(0, 100) });
});

route('POST', '/api/disputes', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const body = ctx.body || {};
  const payment = readPayment(body.paymentId);
  if (!payment) return json(res, 404, { error: 'payment not found' });
  const opened = openDispute({
    payment,
    tenant,
    reason: body.reason,
    evidence: body.evidence,
    actor: ctx.session.username,
  });
  if (!opened.ok) return json(res, 409, { error: opened.error, code: opened.code, dispute: opened.dispute || null });
  emitSafely(tenant.id, 'dispute.opened', { disputeId: opened.dispute.id, paymentId: payment.id });
  json(res, 201, { dispute: opened.dispute });
});

route('POST', '/api/disputes/:id/resolve', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const dispute = disputeById(ctx.params.id);
  if (!dispute || dispute.tenantId !== tenant.id) return json(res, 404, { error: 'dispute not found' });
  const body = ctx.body || {};
  const outcome = String(body.outcome || '').toUpperCase();
  // Validate before sealing: an ALLOW receipt with a failing check would be an
  // incoherent receipt, and the verifier would rightly call it tampered.
  if (outcome !== 'UPHELD' && outcome !== 'REFUSED') {
    return json(res, 400, { error: 'outcome must be UPHELD or REFUSED', code: 'DISPUTE_OUTCOME_INVALID' });
  }
  const receipt = buildReceipt({
    subject: {
      receiptId: newId('rcpt'),
      paymentId: dispute.paymentId,
      invoiceId: dispute.invoiceId,
      amountPi: dispute.amountPi,
      payee: tenant.wallet,
      tenantId: tenant.id,
      kind: 'dispute',
      disputeId: dispute.id,
      outcome,
    },
    steps: [
      { kind: 'dispute_opened', at: dispute.openedAt, payload: { disputeId: dispute.id, reason: dispute.reason, openedBy: dispute.openedBy } },
      { kind: 'dispute_resolution', at: new Date().toISOString(), payload: { outcome, note: String(body.note || '').slice(0, 300), by: ctx.session.username } },
    ],
    checks: [
      { id: 'payment_paid', label: 'The disputed payment was settled', pass: true, detail: dispute.paymentId },
      { id: 'single_open_dispute', label: 'One dispute per payment', pass: true, detail: dispute.id },
      { id: 'resolution_recorded', label: 'Resolution names an outcome and who made it', pass: true, detail: outcome },
    ],
    verdict: VERDICT.ALLOW,
    reason: `dispute resolved: ${outcome.toLowerCase()}`,
    network: pi.network,
    mode: pi.mode,
    key: receiptKey(),
  });
  const resolved = resolveDispute({ dispute, outcome, note: body.note, actor: ctx.session.username, receiptId: receipt.receiptId });
  if (!resolved.ok) return json(res, 409, { error: resolved.error, code: resolved.code });
  storeReceipt(receipt, { kind: 'dispute', status: 'RESOLVED' });
  emitSafely(tenant.id, 'dispute.resolved', { disputeId: dispute.id, outcome });
  json(res, 200, { dispute, receipt });
});

/* webhooks */

route('GET', '/api/webhooks', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  json(res, 200, {
    tenant: publicTenant(tenant),
    endpoints: endpointsFor(tenant.id).map(publicEndpoint),
    deliveries: db()
      .webhookDeliveries.filter((delivery) => delivery.tenantId === tenant.id)
      .slice(0, 20)
      .map(publicDelivery),
    events: WEBHOOK_EVENTS,
    secretConfigured: !!tenant.webhookSecret,
    signing: 'sha256=hex HMAC over `${timestamp}.${body}` in x-coreguard-signature, timestamp in x-coreguard-timestamp',
  });
});

route('POST', '/api/webhooks', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const body = ctx.body || {};
  const added = addEndpoint({ tenant, url: body.url, events: body.events, sandbox: pi.mode === 'sandbox' });
  if (!added.ok) return json(res, 400, { error: added.error, code: added.code });
  // The secret is shown once, here, because a receiver needs it to verify.
  json(res, 201, { endpoint: publicEndpoint(added.endpoint), secret: webhookSecret(tenant) });
});

route('POST', '/api/webhooks/:id/test', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const endpoint = endpointsFor(tenant.id).find((candidate) => candidate.id === ctx.params.id);
  if (!endpoint) return json(res, 404, { error: 'webhook endpoint not found' });
  const type = endpoint.events[0];
  // Only this endpoint: testing one receiver must not ring every other one.
  const delivered = emit({ tenant, type, data: { test: true, endpointId: endpoint.id }, endpointId: endpoint.id });
  const attempted = await dispatchDue({ tenantId: tenant.id });
  json(res, 200, { queued: delivered.length, attempted: attempted.length, deliveries: attempted.map(publicDelivery) });
});

/* exports and KPIs */

function csvResponse(res, filename, text) {
  res.writeHead(200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="${filename}"`,
    'cache-control': 'no-store',
  });
  res.end(text);
}

route('GET', '/api/exports/payments.csv', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  const payments = db().payments.filter((payment) => payment.tenantId === tenant.id);
  const rows = payments.map((payment) => {
    const refunded = refundsForTenant(tenant.id)
      .filter((refund) => refund.paymentId === payment.id && refund.status === 'SETTLED')
      .reduce((total, refund) => total + Number(refund.amountPi), 0);
    return { ...payment, refundedPi: refunded.toFixed(2), netPi: (Number(payment.amountPi) - refunded).toFixed(2) };
  });
  csvResponse(res, `payments-${tenant.slug}.csv`, toCsv(PAYMENT_COLUMNS, rows));
});

route('GET', '/api/exports/refunds.csv', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  csvResponse(res, `refunds-${tenant.slug}.csv`, toCsv(REFUND_COLUMNS, refundsForTenant(tenant.id)));
});

route('GET', '/api/kpi', async (req, res, ctx) => {
  const tenant = tenantGate(req, res, ctx);
  if (!tenant) return;
  json(res, 200, {
    tenant: publicTenant(tenant),
    kpi: tenantKpis({ tenantId: tenant.id, payments: db().payments.filter((payment) => payment.tenantId === tenant.id) }),
    basis: 'this ledger only: receipts prove authorization and recorded settlement, never a bank transfer',
  });
});

/* ------------------------------------------------------------------- static */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
  '.toml': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

async function serveStatic(req, res, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' }).end('bad request');
    return;
  }
  const rel = pathname === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const target = path.join(PUBLIC_DIR, rel);
  // A plain startsWith() would accept a sibling directory whose name merely
  // begins with "public". Containment needs the separator.
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('forbidden');
    return;
  }
  // Clean URLs (/app) serve the page shell (public/app.html), as on Vercel.
  let resolved = target;
  if (!path.extname(target)) {
    try {
      await fs.access(target + '.html');
      resolved = target + '.html';
    } catch {
      /* not a page */
    }
  }
  try {
    const data = await fs.readFile(resolved);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(resolved).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      // Everything this app needs is same-origin. Two pages carry an inline module
      // script, which is why script-src keeps 'unsafe-inline'; even so, a script
      // tag pointing at another host can no longer load or exfiltrate.
      'Content-Security-Policy':
        // frame-ancestors per Pi onboarding guide: only self + Pi hosts
        // may embed us (Sandbox/Pi Browser); no X-Frame-Options header.
        // connect-src includes socialchain.app for Pi SDK API calls.
        "default-src 'self'; script-src 'self' 'unsafe-inline' https://sdk.minepi.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://api.minepi.com https://sdk.minepi.com https://socialchain.app; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com; object-src 'none'; base-uri 'none'; form-action 'self'",
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
    });
    res.end(data);
  } catch {
    if (!path.extname(target)) {
      try {
        const data = await fs.readFile(path.join(PUBLIC_DIR, 'index.html'));
        res.writeHead(200, { 'Content-Type': MIME['.html'] }).end(data);
        return;
      } catch {
        /* fall through */
      }
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
  }
}

/* ------------------------------------------------------------------ server */

export const requestHandler = async (req, res) => {
  if (bootError) {
    return json(res, 500, {
      error: 'storage initialization failed',
      code: 'STORAGE_INIT_FAILED',
      detail: String(bootError.message || bootError),
      backend: STORE_BACKEND,
    });
  }
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const started = Date.now();
  const requestId = String(req.headers['x-request-id'] || '').trim() || randomBytes(8).toString('hex');
  res.setHeader('X-Request-Id', requestId);

  res.on('finish', () => {
    const ms = Date.now() - started;
    recordHttp(req.method, res.statusCode, ms);
    if (LOG_REQUESTS) {
      log('info', 'http.request', {
        requestId,
        method: req.method,
        path: pathname,
        status: res.statusCode,
        ms,
      });
    }
  });

  // Pi token wallet-listing metadata (tokens.md): served as plain text from
  // /.well-known/pi.toml so the Pi Server scan can verify code/issuer/name/
  // desc/image. The issuer inside is a public G... address by design.
  if (pathname === '/.well-known/pi.toml') {
    try {
      const data = await fs.readFile(path.join(PUBLIC_DIR, '.well-known', 'pi.toml'));
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(data);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('pi.toml not configured\n');
    }
    return;
  }

  // Pi proves domain ownership by fetching this exact file. It must be plain
  // text, byte-for-byte the key from the Developer Portal, and never cached.
  if (pathname === '/validation-key.txt') {
    res.writeHead(PINET.validationKey ? 200 : 404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(PINET.validationKey || 'PI_VALIDATION_KEY is not configured on this deployment\n');
    return;
  }

  if (!pathname.startsWith('/api/')) {
    await serveStatic(req, res, pathname);
    return;
  }

  const match = routes.find((r) => r.method === req.method && r.regex.test(pathname));
  if (!match) return json(res, 404, { error: 'no such endpoint' });

  // Every API request starts from the database's current ledger, not only the
  // payment routes: a write made from an older copy is what used to erase a
  // sibling instance's fresh intent while the Pi wallet was waiting for the
  // approval. One small revision read, TTL-deduped and single-flight; a no-op
  // outside Postgres.
  if (STORE_BACKEND === 'postgres') {
    await ensureFreshState(req.method === 'GET' || req.method === 'HEAD' ? 1000 : 150);
  }

  // Refuse a cookie-authenticated write coming from another site before a body
  // byte is read. This origin guard is the explicit layer; SameSite is the second.
  const csrf = csrfViolation(req);
  if (csrf) {
    log('warn', 'csrf.refused', { requestId, path: pathname, code: csrf.code });
    return json(res, 403, { error: 'cross-site request refused', code: csrf.code, detail: csrf.detail });
  }

  const values = match.regex.exec(pathname).slice(1);
  const params = Object.fromEntries(match.keys.map((k, i) => [k, values[i]]));

  // A session is read from the cookie alone, so the limiter can refuse a flood
  // before a single body byte is parsed or a handler (or a receipt) is reached.
  let session = null;
  try {
    session = readSession(req);
  } catch {
    session = null; // a malformed cookie is not a session, not a 500 either
  }
  // Silent sliding renewal for authenticated API traffic (see
  // maybeRenewSession): active Pioneers stay signed in; only explicit
  // sign-out (or 8h of inactivity) ends a session.
  if (session && pathname.startsWith('/api/') && pathname !== '/api/session') {
    try {
      maybeRenewSession(req, res, session);
    } catch {
      /* renewal must never break the request it rides on */
    }
  }

  // Health is what a load balancer polls; limiting it would take a store down
  // under the very load the limits exist to survive.
  if (pathname !== '/api/health' && (await limitRequest(req, res, session, pathname))) return;

  let body = {};
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
    try {
      body = await readBody(req);
    } catch (err) {
      if (err.status === 413) res.setHeader('Connection', 'close');
      return json(res, err.status || 400, { error: String(err.message || err) });
    }
  }
  req.body = body;

  try {
    await match.handler(req, res, { params, body, session, requestId });
    event('request', { path: pathname, ms: Date.now() - started });
  } catch (err) {
    log('error', 'http.error', { requestId, path: pathname, message: String(err?.message || err) });
    if (!res.headersSent) json(res, err.status || 500, { error: 'request failed', detail: String(err.message || err), requestId });
  }
};

const server = http.createServer(requestHandler);

const INSTANCE = instanceId();
const LEASE_TTL_MS = (() => {
  const value = Number(process.env.PI_LEASE_TTL_MS || 30_000);
  return Number.isFinite(value) && value >= 2000 ? value : 30_000;
})();
const LEASE_WAIT_MS = (() => {
  const value = Number(process.env.PI_LEASE_WAIT_MS || 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
})();

// Postgres must be connected and its snapshot loaded before db() is used.
// In serverless import mode a storage failure must surface as a structured
// 500 (see requestHandler) instead of an opaque import crash; direct runs
// keep the fail-fast exit.
const isMainModule = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
let bootError = null;
try {
  await initStorage();
} catch (err) {
  bootError = err;
  log('error', 'storage.init_failed', { backend: STORE_BACKEND, message: String(err?.message || err) });
  console.error(`STORAGE INIT FAILED (${STORE_BACKEND}): ${err?.message || err}`);
  if (isMainModule) process.exit(1);
}

let releaseDataLock = () => {};
let leaseTimer = null;
if (!bootError) {
if (String(process.env.PI_MULTIINSTANCE || '').trim() === '1' && !MULTIINSTANCE_ACTIVE_ACTIVE) {
  console.warn(`MULTI-INSTANCE: PI_MULTIINSTANCE=1 needs PI_STORE=postgres (backend is ${STORE_BACKEND}) — using the single-writer guard`);
}
if (MULTIINSTANCE_ACTIVE_ACTIVE) {
  // Active-active: no leadership lease. Writes go through optimistic
  // concurrency (revision CAS in storage); a conflicting write fails that
  // one request with 409 STATE_CONFLICT instead of clobbering the winner.
  log('info', 'storage.active_active', { instance: INSTANCE, backend: STORE_BACKEND });
  console.log(`MULTI-INSTANCE: active-active optimistic concurrency (${INSTANCE}) — conflicting writes fail with 409`);
} else if (STORE_BACKEND !== 'json') {
  const lease = await acquireLease({ owner: INSTANCE, ttlMs: LEASE_TTL_MS, waitMs: LEASE_WAIT_MS });
  if (!lease.acquired) {
    const remaining = Math.max(0, (lease.expiresAt || 0) - Date.now());
    console.error(
      `REFUSING TO START: the leadership lease is held by ${lease.holder} (expires in ~${remaining} ms). ` +
        'Set PI_LEASE_WAIT_MS to wait for failover, or use a different PI_DATA_DIR.'
    );
    if (isMainModule) process.exit(1);
    bootError = new Error(`leadership lease held by ${lease.holder}`);
  }
  leaseTimer = setInterval(async () => {
    if (!(await renewLease(INSTANCE, LEASE_TTL_MS))) {
      log('error', 'lease.lost', { owner: INSTANCE });
      console.error('REFUSING TO CONTINUE: the leadership lease was lost; another instance may be active.');
      process.exit(1);
    }
  }, Math.max(1000, Math.floor(LEASE_TTL_MS / 3)));
} else {
  releaseDataLock = acquireDataLock();
}
}

// Fail fast on a broken security configuration. A short secret or an unreadable
// issuer key must stop the process at boot, never weaken a request later.
if (!bootError) {
  try {
    secret('session');
    secret('receipt');
    keypair('issuer');
  } catch (err) {
    log('error', 'config.invalid', { message: String(err?.message || err) });
    console.error(`REFUSING TO START: ${err.message}`);
    if (leaseTimer) clearInterval(leaseTimer);
    await releaseLease(INSTANCE);
    releaseDataLock();
    if (isMainModule) process.exit(1);
    bootError = err;
  }
}
// Boot may have generated a key or secrets: persist them before serving.
if (!bootError) {
  try {
    await flushStorage();
  } catch (err) {
    bootError = err;
    log('error', 'storage.flush_failed', { backend: STORE_BACKEND, message: String(err?.message || err) });
    console.error(`STORAGE FLUSH FAILED (${STORE_BACKEND}): ${err?.message || err}`);
    if (isMainModule) process.exit(1);
  }
}

// Lane isolation: a mainnet deployment must never serve testnet evidence (or
// the reverse) as if it were its own. The check is additive and only fails on
// a receipt that names a different known lane. Old lane-less records pass.
if (!bootError && LANE.guard === 'ENFORCED') {
  const foreign = findForeignLaneReceipt(allReceipts(), LANE.current);
  if (foreign) {
    const message = laneMismatchMessage({ lane: LANE.current, foreign });
    bootError = new Error(message);
    log('error', 'lane.mismatch', { lane: LANE.current, foreignNetwork: foreign.network, receiptId: foreign.receiptId });
    console.error(`REFUSING TO START: ${message}`);
    if (leaseTimer) clearInterval(leaseTimer);
    await releaseLease(INSTANCE);
    releaseDataLock();
    if (isMainModule) process.exit(1);
  }
}

// Only listen when run directly (`node server/index.mjs`). When imported
// (e.g. the Vercel serverless entry in api/), the same requestHandler
// serves requests without binding a port.
if (isMainModule && !bootError) server.listen(PORT, HOST, () => {
  if (WEBHOOK_DISPATCH_MS > 0) {
    webhookDispatcher = startDispatcher({
      intervalMs: WEBHOOK_DISPATCH_MS,
      onAttempt: (attempted, err) => {
        if (err) return; // dispatchDue records per-delivery failures; a tick never throws
        const failed = attempted.filter((delivery) => delivery.status !== 'DELIVERED').length;
        if (failed) log('info', 'webhook.retry', { attempted: attempted.length, failed });
      },
    });
    console.log(`WEBHOOKS: retrying due deliveries every ${WEBHOOK_DISPATCH_MS}ms (PI_WEBHOOK_DISPATCH_MS=0 disables)`);
  }
  if (PAYMENT_SWEEP_MS > 0) {
    const sweepTimer = setInterval(() => {
      void sweepStuckPayments().catch((err) =>
        log('warn', 'payment.sweep_failed', { message: String(err?.message || err) })
      );
    }, PAYMENT_SWEEP_MS);
    if (typeof sweepTimer.unref === 'function') sweepTimer.unref();
    console.log(`PAYMENTS: sweeping stuck authorizations every ${PAYMENT_SWEEP_MS}ms (stuck after ${PAYMENT_STUCK_MS}ms)`);
  }
  log('info', 'server.started', {
    version: VERSION,
    host: HOST,
    port: PORT,
    mode: pi.mode,
    network: pi.network,
    lane: LANE.current,
    piar1: PIAR1_ENABLED,
    storage: STORE_BACKEND,
    instance: INSTANCE,
    webhookDispatchMs: WEBHOOK_DISPATCH_MS,
  });
  console.log(`CoreGuard Pi Verify v${VERSION} — http://${HOST}:${PORT}  mode=${pi.mode} network=${pi.network} lane=${LANE.current} guard=${LANE.guard}`);
  if (pi.mode === 'sandbox') {
    console.log('SANDBOX: no Pi credentials detected. Set PI_API_KEY (and PI_NETWORK) to use the live Platform API.');
  }
  console.log(
    `RATE: per-IP and per-session fixed windows (attack ${RATE_LIMITS.attack.ip}/${RATE_LIMITS.attack.session}, money ${RATE_LIMITS.money.ip}/${RATE_LIMITS.money.session} per minute); PI_RATE_LIMITS overrides, PI_TRUST_PROXY=1 behind a proxy`
  );
  const storageLine =
    STORE_BACKEND === 'json'
      ? `EVIDENCE: append-only NDJSON at ${RECEIPTS_FILE}`
      : STORE_BACKEND === 'sqlite'
        ? `EVIDENCE: SQLite at ${DB_FILE}`
        : `EVIDENCE: Postgres at ${(() => {
            try {
              return new URL(String(process.env.PI_DATABASE_URL || '')).host;
            } catch {
              return 'configured database';
            }
          })()}`;
  console.log(`${storageLine} (leadership lease ${INSTANCE}) — ${allReceipts().length} receipt(s) loaded`);
  if (PIAR1_ENABLED) {
    console.log('PIAR/1: enabled — a pre-payment authorization receipt is issued before every approval.');
    // The receipt binds the exact payee. A placeholder that is not a Pi address can
    // never be bound, so every authorization would fail closed — say so at boot
    // instead of letting the operator discover it on the first payment.
    const wallet = db().wallet;
    if (!isPiAddress(wallet)) {
      console.warn(
        `PIAR/1: the receiving wallet "${wallet}" is not a Pi address — every authorization will be refused (PIAR1_DESTINATION_INVALID) until PI_APP_WALLET names the wallet that receives the payment.`
      );
    }
  }
  const owner = merchantOwner();
  if (owner) {
    console.log(`MERCHANT: store owner = ${owner.username} (${owner.source})`);
  } else if (CLAIM_DEMO) {
    console.log('MERCHANT: this sandbox demo store has no owner — a signed-in visitor can claim it once with POST /api/merchant/claim.');
  } else {
    console.log(`MERCHANT: this store has no owner and will not accept claims. ${OWNER_SETUP}.`);
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(async () => {
      if (webhookDispatcher) webhookDispatcher.stop();
      if (leaseTimer) clearInterval(leaseTimer);
      await releaseLease(INSTANCE);
      // Audit lines may still be buffered; a clean stop must not lose them.
      flushAudit();
      releaseDataLock();
      process.exit(0);
    });
  });
}
