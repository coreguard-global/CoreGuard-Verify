#!/usr/bin/env node
// Verify a PIAR/1 receipt offline with the pinned issuer key.
//
//   node examples/verify-offline.mjs ./receipt.json
//
// The receipt is the PIAR/1 object (not the outer evidence receipt). Pin the
// key from GET /api/issuer-key. Exit code 0 only on PASS.

import { readFileSync } from 'node:fs';
import { verifyPiTransaction } from '../sdk/src/index.js';

const origin = (process.env.CORE_GUARD_ORIGIN || 'https://coreguard-verify.vercel.app').replace(/\/$/, '');
const file = process.argv[2];

if (!file) {
  console.error('usage: node examples/verify-offline.mjs <piar1-receipt.json>');
  process.exit(2);
}

const parsed = JSON.parse(readFileSync(file, 'utf8'));
const receipt = parsed && typeof parsed === 'object' && parsed.receipt ? parsed.receipt : parsed;
const context = parsed && typeof parsed === 'object' ? parsed.context : undefined;

let issuerPublicKeys = [];
if (parsed && typeof parsed === 'object' && parsed.issuerPublicKeyHex) {
  issuerPublicKeys = [parsed.issuerPublicKeyHex];
} else {
  const keys = await (await fetch(`${origin}/api/issuer-key`)).json();
  issuerPublicKeys = [keys.publicKeyHex, ...(keys.history || []).map((k) => k.publicKeyHex)].filter(Boolean);
}

const nowSeconds =
  parsed && typeof parsed === 'object' && Number.isFinite(parsed.nowSeconds)
    ? parsed.nowSeconds
    : Math.floor(Date.now() / 1000);

const result = verifyPiTransaction({
  receipt,
  context,
  issuerPublicKeys,
  nowSeconds,
});

console.log(JSON.stringify({ decision: result.decision, reasons: result.reasons, settlementAdvice: result.settlementAdvice }, null, 2));
if (result.decision !== 'PASS') process.exit(1);
