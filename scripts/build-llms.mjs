#!/usr/bin/env node
// Generate the machine-readable integration files from the running sources.
//
//   node scripts/build-llms.mjs           # write llms.txt and llms-full.txt
//   node scripts/build-llms.mjs --check   # fail if the checked-in files drift
//
// The files are generated, never hand-edited: the API list comes from the same
// OpenAPI document the server serves, and the version strings come from the
// package files and the widget. `build:web` regenerates them, CI checks them.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPENAPI_SPEC } from '../server/openapi.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(`${ROOT}/${rel}`, 'utf8');

const pkg = JSON.parse(read('package.json'));
const sdkPkg = JSON.parse(read('sdk/package.json'));
const widget = read('web/public/sdk/cg-bnpl-widget.js');
const widgetVersion = (widget.match(/WIDGET_VERSION\s*=\s*'([^']+)'/) || [])[1] || 'unknown';
const site = 'https://coreguard-verify.vercel.app';

const OPERATIONS = [];
for (const [path, methods] of Object.entries(OPENAPI_SPEC.paths)) {
  for (const [method, op] of Object.entries(methods)) {
    OPERATIONS.push({ method: method.toUpperCase(), path, summary: op.summary || '' });
  }
}

const GROUP_ORDER = ['health', 'config', 'session', 'invoices', 'intents', 'payments', 'receipts', 'verify', 'bnpl', 'partners', 'store', 'finance', 'sanads', 'circles', 'charity', 'assurance', 'proof', 'anchor', 'attestations', 'x402', 'piar1', 'subscriptions', 'profile', 'merchant', 'mandates', 'refunds', 'disputes', 'webhooks', 'admin', 'attack', 'tenants', 'audit', 'stats', 'metrics', 'pinet', 'issuer-key'];
const groupOf = (path) => path.split('/').filter(Boolean)[1] || 'core';
const groupCounts = OPERATIONS.reduce((acc, op) => {
  const g = groupOf(op.path);
  acc[g] = (acc[g] || 0) + 1;
  return acc;
}, {});
const groupNames = Object.keys(groupCounts).sort(
  (a, b) => (GROUP_ORDER.indexOf(a) + 1 || 99) - (GROUP_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b)
);

const HEADER = `# CoreGuard Verify

> CoreGuard Verify is a fail-closed payment assurance layer, Pi-first, with an
> evidence format that other rails can verify. It authorizes a payment before
> money moves, seals every step in an evidence receipt, and lets any developer,
> merchant or AI verify that receipt offline. BNPL adds installments in Pi to
> any checkout with one snippet. English is the default; Arabic is supported.

- Canonical site: ${site}
- Integration page: ${site}/integrate.html
- Full manual for AI and developers: ${site}/llms-full.txt
- OpenAPI 3.1 document: ${site}/api/openapi.json
- Repository: https://github.com/coreguard-global/CoreGuard-Verify
- Version: app ${pkg.version} · SDK ${sdkPkg.version} · BNPL widget ${widgetVersion}

CoreGuard does not lend, does not hold customer Pi, and never promises zero
risk. A licensed partner funds BNPL originations when one is live. Until then,
BNPL plans are indicative. UNKNOWN is never success. A refused authorization
can never be completed later.
`;

const START = `## Start here

- [Integration guide](${site}/integrate.html): copy-paste paths for Pi apps, other
  chains, Web2 sites, malls, merchants and partners.
- [Full manual](${site}/llms-full.txt): every endpoint, every rule, every code sample.
- [API reference](${site}/docs.html): live rendering of the OpenAPI document.
- [Verify SDK](${site}/sdk/pi-verify.mjs): zero-dependency PIAR/1 verification,
  browser and Node.
- [BNPL widget](${site}/sdk/cg-bnpl-widget.js): one branded installment card,
  white-label colours, English and Arabic, no keys in the browser.
- [Examples](https://github.com/coreguard-global/CoreGuard-Verify/tree/main/examples):
  runnable widget, server and receipt samples.
`;

const PATHS = `## Choose your path

### 1. Pi app or Web2 checkout: add BNPL

\`\`\`html
<div id="bnpl-slot"></div>
<script type="module">
  import { mountBnpl } from '${site}/sdk/cg-bnpl-widget.js';
  mountBnpl({
    element: '#bnpl-slot',
    amountUsd: '100',        // the price you display
    referencePriceUsd: '1',  // your reference; the server re-quotes
    tranches: 4,
    brandName: 'Your Store',
    brandColor: '#FF8A00',
    logoUrl: 'https://your-store.example/logo.png'
  });
</script>
\`\`\`

The widget previews a plan. It does not collect keys, passwords or payments.
The binding plan is issued server-side after official Pi sign-in. Installments
settle in Pi only. A WooCommerce, Shopify-like or custom Web2 store can place
the same slot on its checkout page; no Pi SDK is required to preview. Other
chains can verify CoreGuard evidence, but BNPL settlement stays in Pi.

### 2. Platform or PSP: verify before you settle

\`\`\`js
import { verifyPiTransaction } from '${site}/sdk/pi-verify.mjs';

const result = verifyPiTransaction({
  receipt,                        // PIAR/1 receipt from CoreGuard
  issuerPublicKeys: [ISSUER_KEY], // pin the published CoreGuard key(s)
  nowSeconds: Math.floor(Date.now() / 1000)
});
if (result.decision !== 'PASS') return refuse(result); // fail closed
// PASS proves authorization, not execution. executionProof stays NOT_INCLUDED.
\`\`\`

Published issuer key: \`GET ${site}/api/issuer-key\`.

### 3. Any client: verify a sealed receipt

\`\`\`sh
curl -s ${site}/api/verify/receipt \\
  -H 'content-type: application/json' \\
  -d '{"receiptId":"RCPT..."}'
\`\`\`

The answer is \`VALID\`, \`TAMPERED\` or \`INCOMPLETE\`. There is no "probably
valid". Receipts are public evidence; no account is needed to verify one.

### 4. Mall, merchant or partner: join the gateway

1. Apply: \`POST ${site}/api/partners/apply\` with a verified Pi session.
2. Complete KYB and agree settlement terms.
3. Test with a sandbox key, then mount the widget.
4. Settle entirely in Pi through CoreGuard. USD is a display reference only; external currency conversion is outside CoreGuard and is not promised.

Partner page: ${site}/partner.html. Partner docs: ${site}/how-it-works.html#partners.
`;

const API_GLANCE = `## API at a glance

Base URL: your CoreGuard origin (for the public deployment, ${site}).
Auth: \`POST /api/session\` with a Pi access token sets the \`cg_sid\` cookie.
All amounts and policy decisions are server-side.

| group | endpoints |
| --- | --- |
${groupNames.map((g) => `| ${g} | ${groupCounts[g]} |`).join('\n')}

The complete method + path + summary list is in [llms-full.txt](${site}/llms-full.txt)
and in [OpenAPI](${site}/api/openapi.json).
`;

const RULES = `## Rules that never change

- **Fail closed.** \`BLOCK\` and \`UNKNOWN\` are never settlement. Only \`ALLOW\`
  may proceed, and completion is checked again.
- **No custody in the client.** No API key, secret, password or private key
  belongs in a browser, a widget or a mobile app.
- **Receipts are evidence, not a promise of safety.** \`VERIFIED != SAFE\`.
  \`PASS\` proves authorization; it does not prove execution.
- **No invented numbers.** Market claims, partner names and volumes are only
  what the deployment can show. Do not add social proof that is not published.
- **Honest limits.** Repayment is never guaranteed. A fixed fiat value for Pi is
  never guaranteed. Payment in a systemic collapse is never guaranteed.
  CoreGuard does not lend. Mainnet, audits, revenue and partners are not
  guaranteed.
- **Privacy.** Send only the fields an endpoint requires. Do not send Pi
  credentials to a third party.
`;

const BRAND = `## Brand

- Core Orange \`#FF8A00\` · Ember \`#FF5A1F\` · Deep Core \`#0B0F14\` ·
  Ice White \`#F5F7FA\` · Graphite \`#4A5568\`.
- Display face: Sora. Text face: Inter.
- Logo: \`${site}/assets/brand/shield.png\` (512px),
  \`${site}/assets/brand/shield-fire.png\` (dark backgrounds).
- Keep the shield unmodified, keep clear space, do not recolour the mark.
- Brand page and downloads: ${site}/brand.html.
`;

const AGENTS = `## For AI agents

You can implement an integration from this file alone. Use this order:

1. Read [llms-full.txt](${site}/llms-full.txt) for the full contract.
2. Choose a path above. Do not invent endpoints: the list is generated from
   the server's OpenAPI document.
3. Copy an example from the repository \`examples/\` folder and replace the
   origin, merchant name, colours and logo.
4. Never put a secret in client code. Never mark an order paid on \`UNKNOWN\`.
5. Test in sandbox first. The sandbox moves no real Pi.
6. Before you claim success, call \`POST /api/verify/receipt\` and require
   \`VALID\`.

A safe default prompt:

> Read ${site}/llms-full.txt. Add CoreGuard BNPL to this checkout. Keep my
> existing design, set my brand name and colour, do not add any secret to the
> browser, and handle BLOCK and UNKNOWN by refusing the order.
`;

const FILES = `## Machine files

- \`${site}/llms.txt\` — this file.
- \`${site}/llms-full.txt\` — complete integration manual.
- \`${site}/api/openapi.json\` — OpenAPI 3.1.
- \`${site}/sdk/pi-verify.mjs\` — verification SDK.
- \`${site}/sdk/cg-bnpl-widget.js\` — BNPL widget.
- \`${site}/sdk/bnpl-plan.js\` — the shared plan calculator.
- \`${site}/manifest.webmanifest\` — app manifest.

These files are generated by \`scripts/build-llms.mjs\` from the OpenAPI
document, the package versions and the widget. They update with every build;
CI fails when a checked-in copy is stale.
`;

const llms = [HEADER, START, PATHS, API_GLANCE, RULES, BRAND, AGENTS, FILES].join('\n');

const endpointLines = OPERATIONS.map(
  (op) => `- \`${op.method} ${op.path}\` — ${op.summary.replace(/\s+/g, ' ').trim()}`
).join('\n');

const full = `# CoreGuard Verify — full integration manual

> Generated from the server's OpenAPI document and the shipped SDK. Use this
> file as the complete contract for a Pi app, a Web2 site, a mall, a merchant,
> a partner or an AI agent. Other rails can verify the evidence; BNPL settles
> in Pi only. English is the default; Arabic is supported. Base URL: ${site}.

Versions: app ${pkg.version}, SDK ${sdkPkg.version}, BNPL widget ${widgetVersion}.
OpenAPI: ${site}/api/openapi.json · Repository:
https://github.com/coreguard-global/CoreGuard-Verify

${START}
${PATHS}
## Authentication

1. The client obtains a Pi access token from the official Pi SDK.
2. \`POST /api/session\` with \`{ "accessToken": "<token>" }\`.
   The server verifies the token with Pi and sets a \`cg_sid\` cookie
   (\`SameSite=Strict\`, HTTP-only). In sandbox mode the server accepts its
   sandbox identity instead of calling Pi.
3. Send the cookie on later calls. Do not copy it into logs.
4. \`DELETE /api/session\` signs out.

Owner-only routes also require the configured owner Pi username. A signed-in
non-owner gets \`403\`, not a silent success.

## Money rules

- Amounts are strings or numbers in Pi; the server rounds to the micro-unit
  (1 Pi = 10,000,000 units).
- The price book is server-side. A client cannot choose its own price.
- An intent binds amount, payee, nonce and expiry. Authorization and completion
  re-check the binding; a changed amount or payee is refused.
- Retries are idempotent on \`paymentId\`. A money mutation is never repeated
  blindly; the payment state is re-read.
- Refused authorizations cannot be completed later.
- \`UNKNOWN\` stays pending until evidence resolves it. It is never success.

## BNPL widget options

\`mountBnpl(options)\` accepts:

| option | type | meaning |
| --- | --- | --- |
| \`element\` | string or Element | mount target |
| \`amountUsd\` | string or number | displayed purchase value |
| \`referencePriceUsd\` | string or number | reference Pi price |
| \`tranches\` | integer | number of installments |
| \`brandName\` | string | white-label name, default CoreGuard |
| \`brandColor\` | \`#rrggbb\` | accent colour, default \`#FF8A00\` |
| \`logoUrl\` | absolute http(s) | white-label logo |
| \`lang\` | \`en\` or \`ar\` | force language; defaults to the page language |
| \`partnerName\`, \`primaryColor\` | aliases | accepted for registration |

The widget previews a quote from the same \`planBnpl\` function the server uses.
It is not the binding plan. It never collects keys, passwords or payments.
Installments settle in Pi only.

## Verification SDK

\`\`\`js
import { verifyPiTransaction, replayPiVerification } from '${site}/sdk/pi-verify.mjs';

const result = verifyPiTransaction({ receipt, issuerPublicKeys, nowSeconds });
// result.decision: 'PASS' | 'BLOCK'
// result.executionProof: 'NOT_INCLUDED'

const replay = replayPiVerification({ receipt, issuerPublicKeys, nowSeconds });
// replay.deterministic === true, same decision and replayDigestHex
\`\`\`

Pin the issuer key from \`GET /api/issuer-key\`. \`PASS\` means the authorization
is authentic and within policy. It does not mean funds moved. Settlement needs
completion evidence and ledger read-back.

## Partner settlement

- Quote: \`POST /api/partners/settle/quote\` with \`{ amountPi }\`.
- Settlement instructions are private; \`payoutPreference\` is only a label.
- BNPL partner-funded plans pay at origination only when a licensed partner is
  live. Merchant-funded pilots keep the credit risk with the merchant.
- CoreGuard does not lend and does not hold customer Pi.
- Apply: \`POST /api/partners/apply\` (merchant, finance, charity, creator).

## API — every operation

Generated from \`server/openapi.mjs\`. The verify suite fails if a route exists
without a spec entry, so this list matches what runs.

${endpointLines}

## Errors

- \`400\` malformed input · \`401\` no valid session · \`403\` wrong Pioneer or
  owner · \`404\` not found · \`409\` state conflict · \`422\` validation or
  policy · \`429\` rate limit with \`Retry-After\` · \`5xx\` never means success.

Error bodies carry \`{ "error": "...", "code": "...", "detail": "..." }\`.
Treat any non-2xx answer as a refusal.

## Examples in the repository

- \`examples/bnpl-widget.html\` — a full checkout page with the branded widget.
- \`examples/verify-receipt.mjs\` — verify a receipt by id from Node.
- \`examples/verify-offline.mjs\` — pin the issuer key and verify a receipt
  offline with the SDK.
- \`examples/partner-apply.mjs\` — partner application flow outline.

## Honest limits

CoreGuard does not guarantee that every borrower repays, a fixed fiat value for
Pi, payment in a systemic collapse, lending by CoreGuard, mainnet, an audit,
revenue or partners. We make evasion expensive and visible. Any residual is
reported to the micro-unit, never buried.

${BRAND}
${AGENTS}
${FILES}
`;

const outputs = [
  ['llms.txt', llms],
  ['web/public/llms.txt', llms],
  ['llms-full.txt', full],
  ['web/public/llms-full.txt', full],
];

const check = process.argv.includes('--check');
let stale = 0;
for (const [rel, content] of outputs) {
  let current = null;
  try {
    current = readFileSync(`${ROOT}/${rel}`, 'utf8');
  } catch {}
  if (current === content) {
    if (!check) console.log(`  ok   ${rel}`);
    continue;
  }
  if (check) {
    stale += 1;
    console.log(`  FAIL ${rel} is stale — run npm run sync:llms`);
  } else {
    mkdirSync(dirname(`${ROOT}/${rel}`), { recursive: true });
    writeFileSync(`${ROOT}/${rel}`, content);
    console.log(`  write ${rel}`);
  }
}

if (check) {
  if (stale) {
    console.log(`\n${stale} generated file(s) are stale.`);
    process.exit(1);
  }
  console.log('\nllms files are current.');
}
