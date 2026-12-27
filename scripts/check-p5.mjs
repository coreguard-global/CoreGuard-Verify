#!/usr/bin/env node
// P5 gate: i18n coverage, accessibility, RTL readiness and the page weight budget.
//
//   node scripts/check-p5.mjs
//
// Static on purpose: it reads the seven public page sources (web/src/pages/*)
// and the shipped shells/CSS/JS, so it can run in CI without a browser. The
// runtime half (language actually applied) is covered by scripts/smoke.mjs,
// which serves the pages and checks that English is what a visitor gets with
// no preference set.
//
// English is the default. The dictionary is keyed by the English source text, so a
// page that adds a paragraph without translating it lowers the coverage number and
// fails this gate rather than silently shipping half a page.

import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

import { AR, AR_HTML } from '../web/src/lib/i18n-ar.ts';
import { CORE_KEYS } from '../web/src/lib/i18n-core.ts';
import { COVERAGE } from '../web/src/lib/i18n-coverage.ts';
import { PT, PT_HTML } from '../web/src/lib/i18n-pt.ts';
import { ID, ID_HTML } from '../web/src/lib/i18n-id.ts';
import { HI, HI_HTML } from '../web/src/lib/i18n-hi.ts';
import { AR_EXTRA } from '../web/src/lib/i18n-ar-extra.ts';
import { FR, FR_HTML } from '../web/src/lib/i18n-fr.ts';
import { ES, ES_HTML } from '../web/src/lib/i18n-es.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PAGES = ['index', 'app', 'attack', 'merchant', 'verify', 'developers', 'privacy', 'partner', 'admin', 'bnpl', 'brand', 'charity', 'circle', 'demo', 'docs', 'how-it-works', 'integrate', 'profile', 'sanad', 'installments', 'store', 'terms', 'roadmap', 'trust'];
const PAGE_SOURCE = {
  index: 'web/src/pages/HomePage.tsx',
  app: 'web/src/pages/PayPage.tsx',
  attack: 'web/src/pages/AttackPage.tsx',
  merchant: 'web/src/pages/MerchantPage.tsx',
  verify: 'web/src/pages/VerifyPage.tsx',
  developers: 'web/src/pages/DevelopersPage.tsx',
  privacy: 'web/src/pages/PrivacyPage.tsx',
  partner: 'web/src/pages/PartnerPage.tsx',
  admin: 'web/src/pages/AdminPage.tsx',
  bnpl: 'web/src/pages/BnplPage.tsx',
  brand: 'web/src/pages/BrandPage.tsx',
  charity: 'web/src/pages/CharityPage.tsx',
  circle: 'web/src/pages/CirclePage.tsx',
  demo: 'web/src/pages/DemoPage.tsx',
  docs: 'web/src/pages/DocsPage.tsx',
  'how-it-works': 'web/src/pages/HowItWorksPage.tsx',
  integrate: 'web/src/pages/IntegratePage.tsx',
  profile: 'web/src/pages/ProfilePage.tsx',
  sanad: 'web/src/pages/SanadPage.tsx',
  installments: 'web/src/pages/InstallmentsPage.tsx',
  store: 'web/src/pages/StorePage.tsx',
  terms: 'web/src/pages/TermsPage.tsx',
  roadmap: 'web/src/pages/RoadmapPage.tsx',
  trust: 'web/src/pages/TrustPage.tsx',
};

// Budgets are for the first transfer of one page, uncompressed, from this repo
// only. They are ceilings, not targets: raise one only with a reason in the PR.
// The React migration (2026-12) legitimately raised the JS ceiling: the shared
// React runtime chunk is ~270KB uncompressed (~85KB gz) and every page loads it
// plus its own entry. The gate still catches runaway growth beyond that.
// Raised 380 -> 392KB (2026-12) for the flagship product showcase redesign
// and bilingual suite sections; see the PR description for the breakdown.
// Raised 392 -> 400KB (2026-12) for the grouped header (dropdown menus,
// mobile panel and CTA) and the organised footer; it ships on every page.
// The branded roadmap page's 42 Arabic dictionary entries ride the same
// shared i18n chunk; the 400KB ceiling already covers both additions.
// Raised the CSS ceiling 36 -> 56KB (2026-12) for the app chrome: lane rail
// and status panel, product mega-menu, command desk, mobile dock, footer
// control room, Living Plan and the Receipt Passport. Measured 51.8KB; the
// page ceiling still passes at 345.7KB of 400KB on the heaviest page.
// Raised the CSS ceiling 66 -> 70KB (2026-12) for the v4 layer: brand page
// headers on every page, touch-size form controls and the Arabic UI typeface.
// Raised the page ceiling 400 -> 416KB with it: the layer adds 6.4KB of CSS and
// about 4KB of shared chrome script (tour, recent pages, scroll polish).
// Raised the CSS ceiling 70 -> 80KB (2026-12) for the simple-first layer: the
// home action grid, folds, the welcome tour, recent pages and scroll polish.
// Pi midpoint review adds a shared environment probe (~2KB), read-only
// contract/schedule/consent (~9KB JS + 8.3KB CSS), and evidence trail UI.
// Global CSS keeps the same 80KB ceiling; review styles are loaded only by
// pages using them. The first-transfer page budget gains 24KB for this layer.
const BUDGET = { html: 24 * 1024, css: 80 * 1024, js: 330 * 1024, page: 440 * 1024 };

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

/**
 * Static prose of a TSX page: JsxText nodes plus string-literal JSX
 * attributes worth translating. Subtrees under data-i18n-html are excluded
 * (translated as one unit from AR_HTML), and <pre>/<code>/<title> subtrees
 * are skipped for the same reason the vanilla gate skipped them.
 */
function jsxTexts(source, fileName) {
  const sf = ts.createSourceFile(fileName, decodeEntities(source), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out = new Set();
  const visit = (node, insideRich, insideSkip, parent) => {
    let rich = insideRich;
    let skip = insideSkip;
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.openingElement?.tagName?.getText(sf)?.toLowerCase();
      if (['pre', 'code', 'title', 'script', 'style'].includes(tag)) skip = true;
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      if (opening.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.text === 'data-i18n-html')) rich = true;
      if (opening.attributes.properties.some((a) => ts.isJsxAttribute(a) && a.name.text === 'data-no-i18n')) skip = true;
    }
    if (ts.isJsxText(node) && !rich && !skip) {
      // Leaf-only, like the vanilla gate: text inside mixed-content parents
      // is a fragment of a sentence (covered by rich blocks or untranslated
      // by design), and fragments are not dictionary keys.
      const siblings = parent?.children;
      const isLeafParent =
        parent &&
        (ts.isJsxElement(parent) || ts.isJsxSelfClosingElement(parent)) &&
        siblings.every((c) => ts.isJsxText(c) || ts.isJsxExpression(c));
      if (isLeafParent) {
        const text = norm(node.getText(sf));
        if (text && /[A-Za-z]{2}/.test(text)) out.add(text);
      }
    }
    if (ts.isJsxAttribute(node) && !rich && !skip && node.initializer && ts.isStringLiteral(node.initializer)) {
      if (['placeholder', 'title', 'aria-label', 'alt'].includes(node.name.text)) {
        const text = norm(node.initializer.text);
        if (text) out.add(text);
      }
    }
    ts.forEachChild(node, (child) => visit(child, rich, skip, node));
  };
  visit(sf, false, false, null);
  return [...out];
}

const decodeEntities = (s) =>
  s
    .replace(/&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&ldquo;/g, '"')
    .replace(/&rdquo;/g, '"')
    .replace(/&hellip;/g, '…')
    .replace(/&middot;/g, '·')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'");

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
ok('English is the default in the boot code', /stored \|\| 'en'/.test(read('web/src/lib/i18n.ts')) && /lang !== 'en'/.test(read('web/src/lib/i18n.ts')));

for (const [code, dict] of Object.entries({ pt: PT, id: ID, hi: HI })) {
  const missingCore = CORE_KEYS.filter((key) => !dict[key]);
  ok(`${code} translates every core interface string`, missingCore.length === 0, missingCore.slice(0, 3).join(' | '));
  const expected = Math.round((100 * (CORE_KEYS.length - missingCore.length)) / CORE_KEYS.length);
  ok(`${code} coverage constant matches the pack`, COVERAGE[code] === expected, `${COVERAGE[code]} vs ${expected}`);
}
ok('no Beta badge remains for pt/id/hi', COVERAGE.pt === 100 && COVERAGE.id === 100 && COVERAGE.hi === 100);

// Missing translations must fail the interface gate rather than silently fall
// back to English. Includes inline guide and guarantee copy via AR_EXTRA.
{
  const reference = { ...AR, ...AR_EXTRA };
  const titles = PAGES.map((page) => read(`web/${page}.html`).match(/<title>(.*?)<\/title>/)?.[1]?.replace(/&amp;/g, '&')).filter(Boolean);
  for (const [code, dict] of Object.entries({ ar: reference, fr: FR, es: ES, pt: PT, id: ID, hi: HI })) {
    const missing = titles.filter((key) => !dict[key]);
    ok(`${code} translates every page title`, missing.length === 0, missing.join(' | '));
  }

  const holders = (text) => (String(text).match(/\{\w+\}/g) || []).sort().join(',');
  const tags = (text) => (String(text).match(/<\/?[a-z]+[^>]*>/g) || []).sort().join('|');
  for (const [code, [plain, rich]] of Object.entries({ fr: [FR, FR_HTML], es: [ES, ES_HTML], pt: [PT, PT_HTML], id: [ID, ID_HTML], hi: [HI, HI_HTML] })) {
    const missing = Object.keys(reference).filter((key) => !plain[key]);
    ok(`${code} translates every interface string`, missing.length === 0, missing.slice(0, 5).join(' | '));
    const missingRich = Object.keys(AR_HTML).filter((key) => !rich[key]);
    ok(`${code} translates every rich block`, missingRich.length === 0, missingRich.join(','));
    const broken = Object.keys(plain).filter((key) => holders(key) !== holders(plain[key]));
    ok(`${code} keeps every placeholder`, broken.length === 0, broken.slice(0, 5).join(' | '));
    const changedTags = Object.keys(AR_HTML).filter((key) => rich[key] && tags(AR_HTML[key]) !== tags(rich[key]));
    ok(`${code} keeps rich markup intact`, changedTags.length === 0, changedTags.join(','));
  }
}


const missing = [];
let proseTotal = 0;
let proseTranslated = 0;
for (const page of PAGES) {
  const raw = read(PAGE_SOURCE[page]);
  const richKeys = [...raw.matchAll(/data-i18n-html="([^"]+)"/g)].map((m) => m[1]);
  const unknownRich = richKeys.filter((key) => !AR_HTML[key]);
  ok(`${page}.html rich blocks are all in the dictionary`, unknownRich.length === 0, unknownRich.join(','));
  const texts = jsxTexts(raw, PAGE_SOURCE[page]);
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
if (missing.length) console.log('       untranslated: ' + missing.slice(0, 60).join(' | '));

section('RTL');
const css = read('web/src/styles.css');
ok('the stylesheet has RTL rules', /html\[dir="rtl"\]/.test(css));
ok('Latin identifiers stay LTR inside RTL', /html\[dir="rtl"\] \.mono[\s\S]{0,200}direction: ltr/.test(css));
ok('the boot sets lang and dir together', /documentElement\.lang = lang/.test(read('web/src/lib/i18n.ts')) && /documentElement\.dir/.test(read('web/src/lib/i18n.ts')));
ok('Arabic is declared as RTL', /RTL = new Set<string>\(\['ar'\]\)/.test(read('web/src/lib/i18n.ts')));

section('Accessibility');
const layout = read('web/src/components/Layout.tsx');
for (const page of PAGES) {
  const shell = read(`web/${page}.html`);
  const raw = read(PAGE_SOURCE[page]);
  ok(`${page}: lang is declared English by default`, /<html lang="en">/.test(shell));
  ok(`${page}: has a main landmark with id`, /<main id="main"/.test(raw));
  ok(`${page}: has a skip link`, /className="skip-link" href="#main"/.test(layout) || /class="skip-link" href="#main"/.test(shell));
  ok(`${page}: boots i18n and a11y`, /mountPage\(/.test(read(`web/src/entries/${page}.tsx`)));
  ok(`${page}: exactly one h1`, (raw.match(/<h1\b/g) || []).length === 1, `${(raw.match(/<h1\b/g) || []).length}`);
  const imgs = [...raw.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
  ok(`${page}: every image has alt`, imgs.every((tag) => /\balt=/.test(tag)), `${imgs.length} images`);
  const fields = [...raw.matchAll(/<(input|textarea)\b[^>]*>/g)].map((m) => m[0]).filter((tag) => !/type="(hidden|submit|button)"/.test(tag));
  const labelled = fields.every((tag) => /aria-label=/.test(tag) || (/id="[^"]+"/.test(tag) && new RegExp(`(htmlFor|for)="${tag.match(/id="([^"]+)"/)?.[1]}"`).test(raw)) || /placeholder=/.test(tag));
  ok(`${page}: every field is labelled`, labelled, `${fields.length} fields`);
  const blanks = [...raw.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)].map((m) => m[0]);
  ok(`${page}: new-tab links are safelisted`, blanks.every((tag) => /rel="[^"]*noopener/.test(tag)), `${blanks.length} links`);
}

section('Performance budget (first transfer, uncompressed)');
const cssFile = (read('public/index.html').match(/href="(\/assets\/[^"]+\.css)"/) || [])[1];
const cssBytes = cssFile ? size(`public${cssFile}`) : size('web/src/styles.css');
ok('stylesheet within budget', cssBytes <= BUDGET.css, `${(cssBytes / 1024).toFixed(1)}KB / ${(BUDGET.css / 1024).toFixed(0)}KB`);
for (const page of PAGES) {
  const html = read(`public/${page}.html`);
  const refs = [...html.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map((m) => m[1]).filter((src) => src.startsWith('/assets/'));
  // Follow the entry chunk's static imports so shared chunks count once per page.
  const seen = new Set(refs);
  const queue = [...refs];
  while (queue.length) {
    const chunk = queue.pop();
    let text = '';
    try {
      text = read(`public${chunk}`);
    } catch {
      continue;
    }
    for (const m of text.matchAll(/(?:from|import)\s*["'](\.\/[^"']+\.js)["']/g)) {
      const dep = '/assets/' + m[1].replace(/^\.\//, '');
      if (!seen.has(dep)) {
        seen.add(dep);
        queue.push(dep);
      }
    }
  }
  const jsBytes = [...seen].reduce((sum, src) => {
    try {
      return sum + size(`public${src}`);
    } catch {
      return sum;
    }
  }, 0);
  const htmlBytes = size(`public/${page}.html`);
  const pageCssRefs = [...new Set([...html.matchAll(/href="(\/assets\/[^"]+\.css)"/g)].map(m=>m[1]))];
  const pageCssBytes = pageCssRefs.reduce((sum, src)=>sum+size(`public${src}`),0);
  const total = htmlBytes + pageCssBytes + jsBytes;
  ok(`${page}: page weight`, total <= BUDGET.page, `${(total / 1024).toFixed(1)}KB (html ${(htmlBytes / 1024).toFixed(1)}, css ${(pageCssBytes / 1024).toFixed(1)}, js ${(jsBytes / 1024).toFixed(1)})`);
  ok(`${page}: no third-party fonts or trackers`, !/fonts\.googleapis|fonts\.gstatic|googletagmanager|segment\.(io|com)/.test(html));
}

section('Result');
console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed: ' + failures.join(' | '));
  process.exit(1);
}
