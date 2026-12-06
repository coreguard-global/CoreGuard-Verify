#!/usr/bin/env node
// P5 gate: i18n coverage, accessibility, RTL readiness and the page weight budget.
//
//   node scripts/check-p5.mjs
//
// Static on purpose: it reads the seven public pages and the shipped CSS/JS, so
// it can run in CI without a browser. The runtime half (language actually applied)
// is covered by scripts/smoke.mjs, which serves the pages and checks that English
// is what a visitor gets with no preference set.
//
// English is the default. The dictionary is keyed by the English source text, so a
// page that adds a paragraph without translating it lowers the coverage number and
// fails this gate rather than silently shipping half a page.

import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { AR, AR_HTML } from '../public/js/i18n.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PAGES = ['index', 'app', 'attack', 'merchant', 'verify', 'developers', 'privacy'];

// Budgets are for the first transfer of one page, uncompressed, from this repo
// only. They are ceilings, not targets: raise one only with a reason in the PR.
const BUDGET = { html: 24 * 1024, css: 36 * 1024, js: 80 * 1024, page: 130 * 1024 };

// Identifiers, endpoints, status vocabulary and version strings stay in English on
// purpose: translating `PI_APP_WALLET` or `/api/intents` would make the docs wrong.
const TECHNICAL = /^(\/|https?:|[A-Z][A-Z0-9_]+$|PiNet$|LIVE|SANDBOX|BUILT|PLAN_ONLY|ALLOW|BLOCK|UNKNOWN|POST|GET|DELETE|none|idle|waiting|uid|embed|Id|Total|Verdict|Attack|Result|State|Status|When|Amount|Invoice|Method|Path|Purpose|Payment|Amount \(Pi\)|Verify|Developers|Merchants|Privacy|Home|Pi Next|START|PLAN|txid |© )/;
const CODEISH = /(^|\s)(onReadyForServer(Approval|Completion)|paymentId|transport_down|no_txid|uid|txid|nonce|multisig|mainnet|testnet|sandbox|hash|HMAC|JSON|SDK|Pi|CoreGuard|Web|Core|Guard)(\s|$)/;

let pass = 0;
const failures = [];
const ok = (name, condition, detail = '') => {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};
const section = (title) => console.log(`\n${title}`);

const read = (rel) => readFileSync(`${ROOT}/${rel}`, 'utf8');
const size = (rel) => statSync(`${ROOT}/${rel}`).size;
const norm = (text) => String(text).replace(/\s+/g, ' ').trim();
const hasArabic = (text) => /[\u0600-\u06FF]/.test(text);

const strip = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<pre[\s\S]*?<\/pre>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

/** Leaf text of the page: elements whose content has no child elements. */
function leafTexts(html) {
  const out = new Set();
  const re = /<([a-z0-9]+)\b([^>]*)>([^<]+)</gi;
  let match;
  while ((match = re.exec(html))) {
    const tag = match[1].toLowerCase();
    if (['script', 'style', 'pre', 'code', 'title'].includes(tag)) continue;
    const text = norm(match[3].replace(/&amp;/g, '&'));
    if (!text || !/[A-Za-z]{2}/.test(text)) continue;
    out.add(text);
  }
  return [...out];
}

const isProse = (text) => {
  if (TECHNICAL.test(text)) return false;
  if (/^[a-z_]+$/.test(text)) return false; // identifiers
  if (/^[\w./:-]+$/.test(text)) return false; // paths, single tokens
  if (text.length < 6) return false;
  return text.includes(' ') || text.length >= 14;
};

section('i18n: the seven pages, not two strings');
ok('the dictionary is substantial', Object.keys(AR).length >= 120, `${Object.keys(AR).length} strings`);
ok('every Arabic value is actually Arabic', Object.values(AR).every(hasArabic));
ok('rich blocks have their own dictionary', Object.keys(AR_HTML).length >= 8, `${Object.keys(AR_HTML).length} blocks`);
ok('English is the default in the boot code', /stored \|\| 'en'/.test(read('public/js/i18n.js')) && /lang === 'ar'/.test(read('public/js/i18n.js')));

const missing = [];
let proseTotal = 0;
let proseTranslated = 0;
for (const page of PAGES) {
  const raw = read(`public/${page}.html`);
  const richKeys = [...raw.matchAll(/data-i18n-html="([^"]+)"/g)].map((m) => m[1]);
  const unknownRich = richKeys.filter((key) => !AR_HTML[key]);
  ok(`${page}.html rich blocks are all in the dictionary`, unknownRich.length === 0, unknownRich.join(','));
  // A rich block is translated as one unit; its inner fragments are not separate
  // sentences, so counting them would produce false misses (and false passes).
  const withoutReceipts = raw.replace(/<div class="receipt"[\s\S]*?<\/div>\s*<div class="flex-between/g, '<div class="flex-between');
  const flattened = withoutReceipts.replace(/<([a-z0-9]+)([^>]*data-i18n-html="[^"]+"[^>]*)>[\s\S]*?<\/\1>/gi, (all, tag, attrs) => `<${tag}${attrs}></${tag}>`);
  const html = strip(flattened);
  const texts = leafTexts(html);
  let pageProse = 0;
  let pageDone = 0;
  for (const text of texts) {
    if (!isProse(text)) continue;
    pageProse += 1;
    if (AR[text]) pageDone += 1;
    else missing.push(`${page}: ${text.slice(0, 90)}`);
  }
  proseTotal += pageProse;
  proseTranslated += pageDone;
  const pct = pageProse ? Math.round((pageDone / pageProse) * 100) : 100;
  ok(`${page}.html prose is translated`, pct >= 95, `${pageDone}/${pageProse} (${pct}%)`);
}
const coverage = proseTotal ? Math.round((proseTranslated / proseTotal) * 100) : 100;
ok('overall prose coverage', coverage >= 97, `${proseTranslated}/${proseTotal} (${coverage}%)`);
if (missing.length) console.log('       untranslated: ' + missing.slice(0, 12).join(' | '));

section('RTL');
const css = read('public/css/coreguard.css');
ok('the stylesheet has RTL rules', /html\[dir="rtl"\]/.test(css));
ok('Latin identifiers stay LTR inside RTL', /html\[dir="rtl"\] \.mono[\s\S]{0,200}direction: ltr/.test(css));
ok('the boot sets lang and dir together', /documentElement\.lang = lang/.test(read('public/js/i18n.js')) && /documentElement\.dir/.test(read('public/js/i18n.js')));
ok('Arabic is declared as RTL', /RTL = new Set\(\['ar'\]\)/.test(read('public/js/i18n.js')));

section('Accessibility');
for (const page of PAGES) {
  const raw = read(`public/${page}.html`);
  const html = raw;
  ok(`${page}: lang is declared English by default`, /<html lang="en">/.test(html));
  ok(`${page}: has a main landmark with id`, /<main id="main"/.test(html));
  ok(`${page}: has a skip link`, /class="skip-link" href="#main"/.test(html));
  ok(`${page}: boots i18n and a11y`, /\/js\/site\.js/.test(html));
  ok(`${page}: exactly one h1`, (html.match(/<h1\b/g) || []).length === 1, `${(html.match(/<h1\b/g) || []).length}`);
  const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  ok(`${page}: every image has alt`, imgs.every((tag) => /\balt=/.test(tag)), `${imgs.length} images`);
  const fields = [...html.matchAll(/<(input|textarea)\b[^>]*>/g)].map((m) => m[0]).filter((tag) => !/type="(hidden|submit|button)"/.test(tag));
  const labelled = fields.every((tag) => /aria-label=/.test(tag) || (/id="[^"]+"/.test(tag) && new RegExp(`for="${tag.match(/id="([^"]+)"/)?.[1]}"`).test(html)) || /placeholder=/.test(tag));
  ok(`${page}: every field is labelled`, labelled, `${fields.length} fields`);
  const blanks = [...html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)].map((m) => m[0]);
  ok(`${page}: new-tab links are safelisted`, blanks.every((tag) => /rel="[^"]*noopener/.test(tag)), `${blanks.length} links`);
}

section('Performance budget (first transfer, uncompressed)');
const cssBytes = size('public/css/coreguard.css');
ok('stylesheet within budget', cssBytes <= BUDGET.css, `${(cssBytes / 1024).toFixed(1)}KB / ${(BUDGET.css / 1024).toFixed(0)}KB`);
for (const page of PAGES) {
  const html = read(`public/${page}.html`);
  const refs = [...html.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map((m) => m[1]).filter((src) => src.startsWith('/'));
  const scripts = [...new Set([...refs, '/js/site.js', '/js/i18n.js'])].filter((src) => {
    try {
      statSync(`${ROOT}/public${src}`);
      return true;
    } catch {
      return false;
    }
  });
  const jsBytes = scripts.reduce((sum, src) => sum + size(`public${src}`), 0);
  const htmlBytes = size(`public/${page}.html`);
  const total = htmlBytes + cssBytes + jsBytes;
  ok(`${page}: page weight`, total <= BUDGET.page, `${(total / 1024).toFixed(1)}KB (html ${(htmlBytes / 1024).toFixed(1)}, css ${(cssBytes / 1024).toFixed(1)}, js ${(jsBytes / 1024).toFixed(1)})`);
  ok(`${page}: no third-party fonts or trackers`, !/fonts\.googleapis|fonts\.gstatic|googletagmanager|segment\.(io|com)/.test(html));
}

section('Result');
console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed: ' + failures.join(' | '));
  process.exit(1);
}
