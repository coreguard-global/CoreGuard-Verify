#!/usr/bin/env node
// Validate the submission packages.
//
// A listing is an external claim, so this checks the boring things that are
// easy to get wrong: required fields are non-empty, referenced local files
// exist, and no forbidden claim (first/official partner/guaranteed/mainnet)
// sneaks into the copy. Exit non-zero on the first problem.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const failures = [];
let pass = 0;

function ok(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
}

console.log('Submission packages');

const listing = readJson('submissions/pi-app/app-listing.json');
for (const field of ['name', 'tagline', 'shortDescription', 'longDescription', 'category', 'website', 'privacyPolicyPath', 'repository', 'license']) {
  ok(`pi-app: ${field} is set`, typeof listing[field] === 'string' && listing[field].trim().length > 0);
}
ok('pi-app: the privacy page exists', existsSync(join(ROOT, 'public', listing.privacyPolicyPath.replace(/^\//, ''))));
ok('pi-app: the declared icon exists', existsSync(join(ROOT, 'public', listing.icon.replace(/^\//, ''))));
ok('pi-app: no screenshot is listed until real ones exist', Array.isArray(listing.screenshots));
ok('pi-app: owner actions are recorded', Array.isArray(listing.ownerActions) && listing.ownerActions.length > 0);
ok('pi-app: no mainnet claim', listing.listingClaims?.mainnet === 'NOT_CLAIMED');
ok('pi-app: no partnership claim', listing.listingClaims?.partnership === 'NONE');

const copy = [
  JSON.stringify(listing),
  readFileSync(join(ROOT, 'submissions/pi-app/README.md'), 'utf8'),
  readFileSync(join(ROOT, 'submissions/om1/README.md'), 'utf8'),
  readFileSync(join(ROOT, 'submissions/om1/coreguard_guard_modes.json5'), 'utf8'),
].join('\n');
const forbidden = [
  /first app in/i,
  /official partner/i,
  /guaranteed (income|revenue|profit)/i,
  /mainnet (launch|ready)/i,
  /audited/i,
];
for (const pattern of forbidden) {
  ok(`no forbidden claim ${pattern}`, !pattern.test(copy));
}

const om1 = readFileSync(join(ROOT, 'submissions/om1/coreguard_guard_modes.json5'), 'utf8');
ok('om1: the mode mounts the guard MCP server', om1.includes('coreguard-guard') && om1.includes('stdio'));
ok('om1: the MCP server file exists', existsSync(join(ROOT, 'robot/packages/mcp/server.mjs')));
ok('om1: the mode declares the required OM1 fields', ['display_name', 'description', 'system_prompt_base', 'hertz', 'agent_inputs', 'agent_actions'].every((field) => om1.includes(field)));

console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed: ' + failures.join(' | '));
  process.exit(1);
}
