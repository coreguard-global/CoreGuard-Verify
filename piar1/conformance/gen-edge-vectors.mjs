#!/usr/bin/env node
// Generate the PIAR/1 edge-case conformance vectors.
//
//   node piar1/conformance/gen-edge-vectors.mjs
//
// These live beside the frozen v1 vectors instead of inside them on purpose. The
// frozen file records what v1 means and is hashed into the freeze, so adding a
// case to it would need a new protocol version. A coverage case is not a change
// to v1: it pins behaviour that already exists, and both implementations have to
// produce it byte for byte. The generator is deterministic — fixed seeds, fixed
// clock — so the committed file only moves when a decision actually moves.
//
// Covered here, all of them ways a receipt can look plausible and still be wrong:
//   - an XDR receipt verified against a different envelope (fingerprint mismatch);
//   - a policy that cannot hold: amountMax zero, maxTtlSeconds zero;
//   - a memo over Stellar's 28-byte text limit, in ASCII and in multi-byte UTF-8.

import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';

import { issueReceipt, verifyReceipt } from '../packages/core/src/receipt.js';
import { PIAR_VERSION } from '../packages/core/src/intent.js';
import { createPaymentPolicy } from '../packages/core/src/policy.js';
import { canonicalJson } from '../packages/core/src/canonical.js';
import { sha256Hex } from '../packages/core/src/sha256.js';
import { createBinding } from '../packages/core/src/binding.js';

// Same fixed keys and clock as gen-vectors.mjs: a vector must be reproducible
// without a wallet, a network or a wall clock.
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
const NETWORK = 'pinet:testnet';
const DESTINATION = 'GD22QUCQCGXKBKOXZHPF3BIYQDHPHFIOUMF73IZCM2RLRRAOSEWTDARI';
const NOW = 1_765_000_000;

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

function issue({ intent: i = intent(), policy: p = policy(), ttlSeconds = 600 } = {}) {
  const issued = issueReceipt({ network: NETWORK, intent: i, policy: p, issuer: ISSUER, nowSeconds: NOW, ttlSeconds });
  if (!issued.ok) throw new Error(`vector issuance failed: ${issued.code} ${issued.error}`);
  return { receipt: issued.receipt, intent: i };
}

/**
 * A receipt the issuer really signed, carrying a policy that createPaymentPolicy
 * would refuse. This is what a buggy or hostile issuer would produce: valid
 * signature, impossible policy.
 */
function craftSignedReceipt(p, i = intent()) {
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
  return { ...core, digest: sha256Hex(canonical), signature: ISSUER.sign(Buffer.from(canonical, 'utf8')) };
}

const ENVELOPE = 'AAAAAgAAAAA-exact-envelope-bytes';
const xdrIssued = issueReceipt({
  network: NETWORK,
  xdr: ENVELOPE,
  policy: policy(),
  issuer: ISSUER,
  nowSeconds: NOW,
  ttlSeconds: 600,
});
if (!xdrIssued.ok) throw new Error(`xdr vector issuance failed: ${xdrIssued.code}`);

const base = issue();

const vectors = [];
const add = (name, body, expect) => vectors.push({ name, ...body, expect });

/* 1 — an XDR receipt is bound to those exact bytes, and only those bytes. */
add(
  'block-xdr-fingerprint-mismatch',
  {
    receipt: xdrIssued.receipt,
    context: { network: NETWORK, xdr: 'AAAAAgAAAAA-a-different-envelope' },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'BLOCK', code: 'BINDING_MISMATCH' }
);

/* 2 — amountMax zero: a ceiling no intent can ever be under. */
add(
  'block-policy-amount-max-zero',
  {
    receipt: craftSignedReceipt(policy({ amountMax: '0' })),
    context: { network: NETWORK, intent: intent() },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'BLOCK', code: 'MALFORMED_RECEIPT' }
);

/* 3 — maxTtlSeconds zero: an authorization window that never opens. */
add(
  'block-policy-max-ttl-zero',
  {
    receipt: craftSignedReceipt(policy({ maxTtlSeconds: '0' })),
    context: { network: NETWORK, intent: intent() },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'BLOCK', code: 'MALFORMED_RECEIPT' }
);

/* 4 — 29 ASCII bytes is one past Stellar's memo text limit. */
add(
  'block-memo-too-long-ascii',
  {
    receipt: base.receipt,
    context: { network: NETWORK, intent: intent({ memo: 'a'.repeat(29) }) },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'BLOCK', code: 'MALFORMED_INPUT' }
);

/* 5 — the limit is bytes, not characters: 15 "é" are 30 UTF-8 bytes. */
add(
  'block-memo-too-long-multibyte',
  {
    receipt: base.receipt,
    context: { network: NETWORK, intent: intent({ memo: 'é'.repeat(15) }) },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'BLOCK', code: 'MALFORMED_INPUT' }
);

// A memo of exactly 28 bytes is legal; it keeps the boundary meaningful rather
// than a one-sided test. It is bound to its own receipt because the intent is
// part of the digest.
const boundary = issue({ intent: intent({ memo: 'm'.repeat(28) }) });
add(
  'pass-memo-28-bytes',
  {
    receipt: boundary.receipt,
    context: { network: NETWORK, intent: boundary.intent },
    issuerPublicKeys: [ISSUER.publicKeyHex],
    nowSeconds: NOW,
  },
  { decision: 'PASS', code: null }
);

// Self-check against the implementation that produced them, so a vector that
// drifts is caught here instead of in the Python comparison.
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
      `edge vector ${vector.name} self-check failed: expected ${vector.expect.decision}/${vector.expect.code}, got ${out.decision}/${out.code}`
    );
  }
}

// A well-behaved issuer refuses these policies outright; the vectors carry them
// only because a hostile one would sign them anyway.
for (const bad of [policy({ amountMax: '0' }), policy({ maxTtlSeconds: '0' })]) {
  let refused = false;
  try {
    createPaymentPolicy(bad);
  } catch {
    refused = true;
  }
  if (!refused) throw new Error('an impossible policy was accepted by createPaymentPolicy');
}

const file = {
  schema: 'piar1-conformance/1',
  version: 'PIAR/1',
  frozenSpec: 'v1/FREEZE.md',
  coverage: 'edge cases outside the frozen vector set: XDR binding mismatch, impossible policies, memo byte limit',
  note: 'A PASS proves authorization for this exact intent, never execution. Timestamps are injected; no wall clock is used.',
  issuer: { publicKeyHex: ISSUER.publicKeyHex },
  vectors,
};

writeFileSync(new URL('./edge-vectors.json', import.meta.url), JSON.stringify(file, null, 2) + '\n');
console.log(
  `wrote ${vectors.length} edge vectors (${vectors.filter((v) => v.expect.decision === 'PASS').length} PASS, ${
    vectors.filter((v) => v.expect.decision === 'BLOCK').length
  } BLOCK)`
);
