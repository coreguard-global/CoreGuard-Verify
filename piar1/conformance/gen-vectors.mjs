#!/usr/bin/env node
// Generate the 20 PIAR/1 v1 conformance vectors.
//
//   node piar1/conformance/gen-vectors.mjs
//
// Deterministic: the issuer keys come from fixed seeds, every clock is injected,
// so the same file is produced on every run and in every implementation. The
// file is committed; a verifier only needs it plus the frozen spec.

import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';

import { issueReceipt, verifyReceipt } from '../packages/core/src/receipt.js';
import { createPaymentIntent } from '../packages/core/src/intent.js';
import { createPaymentPolicy } from '../packages/core/src/policy.js';
import { canonicalJson, digestHex } from '../packages/core/src/canonical.js';
import { sha256Hex } from '../packages/core/src/sha256.js';
import { createBinding } from '../packages/core/src/binding.js';
import { PIAR_VERSION } from '../packages/core/src/intent.js';

// PKCS#8 header for an Ed25519 private key: the 32-byte seed follows it.
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

function keyFromSeed(byte) {
  const seed = Buffer.alloc(32, byte);
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: 'der', type: 'pkcs8' });
  const publicKeyHex = createPublicKey(privateKey)
    .export({ format: 'der', type: 'spki' })
    .subarray(-32)
    .toString('hex');
  return {
    publicKeyHex,
    sign: (bytes) => sign(null, Buffer.from(bytes), privateKey).toString('hex'),
  };
}

const ISSUER = keyFromSeed(7);
const OTHER = keyFromSeed(9);

const NETWORK = 'pinet:testnet';
const DESTINATION = 'GD22QUCQCGXKBKOXZHPF3BIYQDHPHFIOUMF73IZCM2RLRRAOSEWTDARI';
const NOW = 1_765_000_000; // a fixed second: no wall clock in any vector

const intent = (overrides = {}) => ({
  v: PIAR_VERSION,
  network: NETWORK,
  paymentId: 'pi_vec_payment_0001',
  amount: '1.5',
  asset: 'PI',
  destination: DESTINATION,
  memo: 'vector',
  ...overrides,
});

const policy = (overrides = {}) => ({
  v: 'PIAR/1',
  purpose: 'PAYMENT',
  asset: 'PI',
  amountMax: '5',
  destination: DESTINATION,
  maxTtlSeconds: '600',
  ...overrides,
});

function issue({ intent: i = intent(), policy: p = policy(), ttlSeconds = 600, nowSeconds = NOW, issuer = ISSUER, network = NETWORK } = {}) {
  const issued = issueReceipt({ network, intent: i, policy: p, issuer, nowSeconds, ttlSeconds });
  if (!issued.ok) throw new Error(`vector issuance failed: ${issued.code} ${issued.error}`);
  return { receipt: issued.receipt, intent: i };
}

/** A receipt whose own issuer signed an intent that violates its policy. */
function craftPolicyViolatingReceipt() {
  const i = { ...intent(), amount: '9' };
  const p = { ...policy(), amountMax: '1' };
  const core = {
    v: 'PIAR/1',
    scope: 'PI_PAYMENT_AUTHORIZATION',
    network: NETWORK,
    binding: createBinding({ network: NETWORK, intent: i }),
    policy: p,
    issuedAt: NOW,
    expiresAt: NOW + 600,
    issuer: ISSUER.publicKeyHex,
  };
  const canonical = canonicalJson(core);
  return {
    ...core,
    digest: sha256Hex(canonical),
    signature: ISSUER.sign(Buffer.from(canonical, 'utf8')),
    __intent: i,
  };
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const base = issue();
// The XDR variant needs the XDR string itself rather than an intent.
const xdrIssued = issueReceipt({
  network: NETWORK,
  xdr: 'AAAAAgAAAAA-exact-envelope-bytes',
  policy: policy(),
  issuer: ISSUER,
  nowSeconds: NOW,
  ttlSeconds: 600,
});

const vectors = [];
const add = (name, body, expect) => vectors.push({ name, ...body, expect });

/* 1 — the happy path a wallet produces. */
add(
  'pass-payment-testnet',
  { receipt: base.receipt, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW },
  { decision: 'PASS', code: null }
);

/* 2 — verifier pins the policy it expects as well. */
add(
  'pass-with-expected-policy',
  {
    receipt: base.receipt,
    context: { network: NETWORK, intent: base.intent },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    expectedPolicy: policy(),
    nowSeconds: NOW,
  },
  { decision: 'PASS', code: null }
);

/* 3 — XDR binding: byte equality only, policy not observable. */
add(
  'pass-xdr-binding',
  {
    receipt: xdrIssued.receipt,
    context: { network: NETWORK, xdr: 'AAAAAgAAAAA-exact-envelope-bytes' },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'PASS', code: null }
);

/* 4 — exactly at the end of the window, inside the 30s skew. */
add(
  'pass-at-expiry-with-skew',
  { receipt: base.receipt, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW + 630 },
  { decision: 'PASS', code: null }
);

/* 5 — a rotated-out key is still listed, and the current one is pinned. */
add(
  'pass-with-rotation-history',
  {
    receipt: base.receipt,
    context: { network: NETWORK, intent: base.intent },
    issuerPublicKeys: [OTHER.publicKeyHex, ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'PASS', code: null }
);

/* 6 — one stroop changed after signing. */
{
  const tampered = clone(base.receipt);
  tampered.policy.amountMax = '5.0000001';
  add(
    'block-bad-digest-tampered-policy',
    { receipt: tampered, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW },
    { decision: 'BLOCK', code: 'BAD_DIGEST' }
  );
}

/* 7 — valid digest, signature bytes corrupted. */
{
  const tampered = clone(base.receipt);
  tampered.signature = (tampered.signature.startsWith('00') ? '01' : '00') + tampered.signature.slice(2);
  add(
    'block-bad-signature',
    { receipt: tampered, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW },
    { decision: 'BLOCK', code: 'BAD_SIGNATURE' }
  );
}

/* 8 — signed by a key the verifier does not trust. */
add(
  'block-issuer-mismatch',
  { receipt: base.receipt, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [OTHER.publicKeyHex], nowSeconds: NOW },
  { decision: 'BLOCK', code: 'ISSUER_MISMATCH' }
);

/* 9 — no key pinned: nothing to trust, so nothing passes. */
add(
  'block-issuer-not-pinned',
  { receipt: base.receipt, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [], nowSeconds: NOW },
  { decision: 'BLOCK', code: 'ISSUER_KEY_NOT_PINNED' }
);

/* 10 — the verifier expects another network. */
add(
  'block-network-mismatch',
  {
    receipt: base.receipt,
    context: { network: 'pinet:mainnet', xdr: 'AAAAAgAAAAA-exact-envelope-bytes' },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'BLOCK', code: 'NETWORK_MISMATCH' }
);

/* 11 — a different amount can never reuse the receipt. */
add(
  'block-binding-mismatch-amount',
  {
    receipt: base.receipt,
    context: { network: NETWORK, intent: intent({ amount: '1.5000001' }) },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'BLOCK', code: 'BINDING_MISMATCH' }
);

/* 12 — the receipt is genuine, but not the policy the verifier requires. */
add(
  'block-policy-mismatch',
  {
    receipt: base.receipt,
    context: { network: NETWORK, intent: base.intent },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    expectedPolicy: policy({ amountMax: '2' }),
    nowSeconds: NOW,
  },
  { decision: 'BLOCK', code: 'POLICY_MISMATCH' }
);

/* 13 — a malicious issuer signs an intent that breaks its own policy. */
{
  const crafted = craftPolicyViolatingReceipt();
  const { __intent, ...receipt } = crafted;
  add(
    'block-policy-violation-crafted-issuer',
    { receipt, context: { network: NETWORK, intent: __intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW },
    { decision: 'BLOCK', code: 'POLICY_VIOLATION' }
  );
}

/* 14 — checked before the window opens. */
add(
  'block-not-yet-valid',
  { receipt: base.receipt, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW - 31 },
  { decision: 'BLOCK', code: 'NOT_YET_VALID' }
);

/* 15 — checked after the window closes. */
add(
  'block-receipt-expired',
  { receipt: base.receipt, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW + 631 },
  { decision: 'BLOCK', code: 'RECEIPT_EXPIRED' }
);

/* 16 — the verifier caps TTL tighter than the receipt's policy. */
add(
  'block-ttl-too-long-by-argument',
  {
    receipt: base.receipt,
    context: { network: NETWORK, intent: base.intent },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    maxTtlSeconds: 60,
    nowSeconds: NOW,
  },
  { decision: 'BLOCK', code: 'TTL_TOO_LONG' }
);

/* 17 — an extra field is a defect, not decoration. */
{
  const withExtra = clone(base.receipt);
  withExtra.note = 'unexpected';
  add(
    'block-malformed-unknown-field',
    { receipt: withExtra, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW },
    { decision: 'BLOCK', code: 'MALFORMED_RECEIPT' }
  );
}

/* 18 — a field removed. */
{
  const missing = clone(base.receipt);
  delete missing.signature;
  add(
    'block-malformed-missing-field',
    { receipt: missing, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW },
    { decision: 'BLOCK', code: 'MALFORMED_RECEIPT' }
  );
}

/* 19 — a future version must never be read as v1. */
{
  const future = clone(base.receipt);
  future.v = 'PIAR/2';
  add(
    'block-malformed-version',
    { receipt: future, context: { network: NETWORK, intent: base.intent }, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW },
    { decision: 'BLOCK', code: 'MALFORMED_RECEIPT' }
  );
}

/* 20 — no context at all. */
add(
  'block-malformed-missing-context',
  { receipt: base.receipt, issuerPublicKeys: [ISSUER.publicKeyHex], nowSeconds: NOW },
  { decision: 'BLOCK', code: 'MALFORMED_INPUT' }
);

// Self-check against the implementation that generated them, so a broken vector
// never reaches the Python comparison.
for (const vector of vectors) {
  const out = verifyReceipt({
    receipt: vector.receipt,
    context: vector.context,
    issuerPublicKeys: vector.issuerPublicKeys,
    nowSeconds: vector.nowSeconds,
    expectedPolicy: vector.expectedPolicy,
    maxTtlSeconds: vector.maxTtlSeconds,
  });
  if (out.decision !== vector.expect.decision || out.code !== vector.expect.code) {
    throw new Error(
      `vector ${vector.name} self-check failed: expected ${vector.expect.decision}/${vector.expect.code}, got ${out.decision}/${out.code}`
    );
  }
}

const file = {
  schema: 'piar1-conformance/1',
  version: 'PIAR/1',
  frozenSpec: 'v1/FREEZE.md',
  note: 'A PASS proves authorization for this exact intent, never execution. Timestamps are injected; no wall clock is used.',
  issuer: { publicKeyHex: ISSUER.publicKeyHex },
  otherIssuer: { publicKeyHex: OTHER.publicKeyHex },
  vectors,
};

writeFileSync(new URL('./v1/vectors.json', import.meta.url), JSON.stringify(file, null, 2) + '\n');
console.log(`wrote ${vectors.length} vectors (${vectors.filter((v) => v.expect.decision === 'PASS').length} PASS, ${vectors.filter((v) => v.expect.decision === 'BLOCK').length} BLOCK)`);
