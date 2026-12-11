#!/usr/bin/env node
// Verify a sealed CoreGuard receipt by id over HTTP.
//
//   CORE_GUARD_ORIGIN=https://coreguard-verify.vercel.app \
//     node examples/verify-receipt.mjs RCPT...
//
// Exit code 0 only when the server answers VALID. Anything else is a refusal.

const origin = (process.env.CORE_GUARD_ORIGIN || 'https://coreguard-verify.vercel.app').replace(/\/$/, '');
const receiptId = process.argv[2];

if (!receiptId) {
  console.error('usage: node examples/verify-receipt.mjs <receiptId>');
  process.exit(2);
}

const res = await fetch(`${origin}/api/verify/receipt`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ receiptId }),
});

const body = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`refused: HTTP ${res.status}`, body);
  process.exit(1);
}

console.log(JSON.stringify(body, null, 2));
const verdict = body.verdict || body.result || body.status;
if (verdict !== 'VALID') {
  console.error(`refused: verdict ${verdict || 'missing'}`);
  process.exit(1);
}
