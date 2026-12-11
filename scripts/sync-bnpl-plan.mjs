// Copy the shared BNPL plan module into the browser asset folder.
//
// Source of truth: sdk/bnpl-plan.js (neutral, imported by the server and the
// widget tests). The widget is served from /sdk/, so the browser needs a
// sibling /sdk/bnpl-plan.js. That copy is generated; never edit it by hand.
// `sdk/test/bnpl-widget.test.js` fails if the two files differ.

import { readFileSync, writeFileSync } from 'node:fs';

const source = new URL('../sdk/bnpl-plan.js', import.meta.url);
const target = new URL('../web/public/sdk/bnpl-plan.js', import.meta.url);
const body = readFileSync(source);
const check = process.argv.includes('--check');

let current = null;
try {
  current = readFileSync(target);
} catch {
  /* first run: the copy does not exist yet */
}

if (current && current.equals(body)) process.exit(0);

if (check) {
  console.error('web/public/sdk/bnpl-plan.js is stale: run npm run sync:bnpl-plan');
  process.exit(1);
}

writeFileSync(target, body);
console.log('synced sdk/bnpl-plan.js -> web/public/sdk/bnpl-plan.js');
