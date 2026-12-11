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

try {
  if (readFileSync(target).equals(body)) process.exit(0);
} catch {
  /* first run: the copy does not exist yet */
}

writeFileSync(target, body);
console.log('synced sdk/bnpl-plan.js -> web/public/sdk/bnpl-plan.js');
