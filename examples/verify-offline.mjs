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

const receipt = JSON.parse(readFileSync(file, 'utf8'));
const keys = await (await fetch(`${origin}/api/issuer-key`)).json();
const issuerPublicKeys = [keys.publicKeyHex, ...(keys.history || []).map((k) => k.publicKeyHex)].filter(Boolean);

const result = verifyPiTransaction({
  receipt,
  issuerPublicKeys,
  nowSeconds: Math.floor(Date.now() / 1000),
});

console.log(JSON.stringify({ decision: result.decision, reasons: result.reasons, settlementAdvice: result.settlementAdvice }, null, 2));
if (result.decision !== 'PASS') process.exit(1);
