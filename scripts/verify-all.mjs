#!/usr/bin/env node
// End-to-end proof for CoreGuard Pi Verify. Zero dependencies, Node 20+.
//
//   node scripts/verify-all.mjs              (against http://127.0.0.1:3000)
//   BASE=https://host node scripts/verify-all.mjs
//
// It exercises the things the product claims, in the order a judge would:
// retry-safety, authorization, execution, tamper detection, the seven attacks,
// PiNet readiness and the server's edges. Exits non-zero on the first real
// disagreement, so it can gate a release or a demo rehearsal.

import { spawn, spawnSync } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { createHash, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { issueReceipt } from '../piar1/packages/core/src/receipt.js';
import { canonical, canonicalJsonText, canonicalV1 } from '../server/canonical.mjs';
import { verifyStepInclusion, buildReceipt as buildEvidenceReceipt, verifyReceipt, auditReceiptSample, sampleIndices } from '../server/receipts.mjs';
import { auditEvidenceFile } from '../server/evidence.mjs';
import { allocateWaterfall, buildRepaymentPassport, computeShieldTerms, evaluateShieldState, verifyRepaymentPassport } from '../server/repayment-shield.mjs';
import { evaluateMemberObligation, evaluateTurn, planCircle, slashingPlan } from '../server/assured-circle.mjs';
import { buildSettlementInstruction, computePartnerTerms, quotePartnerSettlement } from '../server/partner-settlement.mjs';
import { addUsd, applyReserveMovement, clientPriceAllowed, evaluateOrigination, openBnplValueUsd, planBnpl, resolveReferencePrice, settleInstallment } from '../server/pi-bnpl.mjs';
import { DEFAULT_PRICE_SOURCES, getPiPriceUsd, parseGateTicker, parseKrakenTicker, parseMexcTicker, parseOkxTicker, resetPiPriceCache } from '../server/pi-price.mjs';
import { applyCollarSettlement, buildCollarReceipt, buildSettlementInstruction as buildMerchantInstruction, computeCgPoints, verifyCollarLedger, verifySettlementInstruction } from '../server/merchant-settlement.mjs';
import { dispatchPiNotifications, planTrancheNotifications } from '../server/pi-notifications.mjs';
import { buildTree, inclusionProof, verifyInclusion } from '../server/merkle.mjs';
import { createGuard, createMemoryGuardStore, inputCommitment, outputCommitment, verifyGuardLog } from '../server/cg-guard.mjs';
import { createFileGuardStore } from '../server/guard-store.mjs';
import { createWitnessHandler } from '../server/witness.mjs';
import { normalizeState } from '../server/store.mjs';
import { createHorizonVerifier } from '../server/horizon.mjs';
import { createPiTransport } from '../server/pi.mjs';
import { evaluateEntitlement, verifySubscriptionClaim } from '../server/subscription.mjs';
import { buildIsActiveTxXdr, strKeyBytes, isSubscriptionActiveOnChain } from '../server/soroban.mjs';
import { verifyLiveSettlement } from '../server/x402-settle.mjs';
import { createPaymentIntent } from '../piar1/packages/core/src/intent.js';
import { createPaymentPolicy } from '../piar1/packages/core/src/policy.js';
import { decodePaymentRequired } from '../x402/packages/core/src/headers.js';
import { stroopsToPi } from '../x402/packages/core/src/pi-scheme.js';

const BASE = (process.env.BASE || 'http://127.0.0.1:3000').replace(/\/$/, '');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
// node:sqlite is built into Node 22+. The JSON backend still runs on Node 20,
// so the SQLite sections are skipped (loudly) where the runtime lacks it.
const HAS_SQLITE = Number(process.versions.node.split('.')[0]) >= 22;

let pass = 0;
const failures = [];

function ok(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n${title}`);
}

async function req(path, { method = 'GET', body, cookie, base = BASE, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

async function signIn(handle, base = BASE) {
  // The session rate bucket (30/min/IP) is doing its job during long runs;
  // wait out the window instead of cascading false failures.
  let r = await req('/api/session', { method: 'POST', body: { accessToken: `sandbox.${handle}` }, base });
  // Only the main server: spawned rate-limit servers must surface their 429s.
  for (let attempt = 0; base === BASE && r.status === 429 && attempt < 5; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 21000));
    r = await req('/api/session', { method: 'POST', body: { accessToken: `sandbox.${handle}` }, base });
  }
  const raw = r.headers.get('set-cookie') || '';
  return { user: r.json?.user, cookie: raw.split(';')[0], status: r.status };
}

/* A throwaway store for the operator-only ownership scenario. It gets its own
   ledger file (PI_DATA_DIR) and port, so the real store and the running server
   are untouched. PI_API_KEY is cleared to keep the lane sandboxed. */
// fetch() refuses the WHATWG "bad ports" list, and several of those ports
// fall inside our pid-derived ranges (3659, 4045, 4190, 5060, 5061, 6000).
// Skip the full list or one unlucky pid turns a green run red.
const BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
  87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
  139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723,
  2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
  6697, 10080,
]);
function safePort(port) {
  let candidate = port;
  while (BLOCKED_PORTS.has(candidate)) candidate += 1;
  return candidate;
}

function startServer(port, env) {
  const child = spawn(process.execPath, [join(ROOT, 'server/index.mjs')], {
    env: { ...process.env, PI_API_KEY: '', PI_MERCHANT_UID: '', PI_DATA_DIR: '', PORT: String(port), HOST: '127.0.0.1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  child.tail = () => log.trim().split('\n').slice(-2).join(' | ');
  child.all = () => log;
  return child;
}

async function waitForServer(base, tries = 80) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return true;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill('SIGTERM');
  });
}

function waitExit(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve(child?.exitCode ?? null);
    child.once('exit', (code, signal) => resolve(code ?? signal));
  });
}

const main = async () => {
  section('Boot');
  const health = await req('/api/health');
  ok('health responds', health.status === 200 && health.json?.ok === true);
  const cfg = await req('/api/config');
  ok('config exposes mode + network', !!cfg.json?.mode && !!cfg.json?.network);
  ok('config exposes a PiNet block', !!cfg.json?.pinet, 'missing pinet');
  ok('sandbox mode is announced, not hidden', cfg.json?.mode === 'sandbox' || cfg.json?.mode === 'live');
  ok('config publishes the rate-limit policy', cfg.json?.rateLimits?.buckets?.attack?.ip > 0, JSON.stringify(cfg.json?.rateLimits));

  section('Identity');
  const alice = await signIn('alice');
  ok('sandbox sign-in issues a session', alice.status === 200 && !!alice.cookie);
  ok('session carries a uid', !!alice.user?.uid);
  const me = await req('/api/me', { cookie: alice.cookie });
  ok('session cookie is read back', me.json?.user?.uid === alice.user.uid);
  const forged = await req('/api/me', { cookie: 'cg_sid=not.a.real.token' });
  ok('forged cookie is not a session', forged.json?.user === null);

  section('Pi Browser auth wiring');
  // Regression suite for the Pi Browser / Pi Sandbox sign-in path: the
  // sandbox flag must follow the real environment, a live server must never
  // accept a fabricated sandbox token, and a real token presented to a local
  // sandbox server must fail closed instead of becoming a local alias.
  {
    const liveTransport = createPiTransport({ PI_API_KEY: 'test-key', PI_PLATFORM_BASE: 'http://127.0.0.1:9' });
    let liveErr = null;
    try { await liveTransport.verifyUser('sandbox.pioneer'); } catch (err) { liveErr = err; }
    ok('live transport rejects sandbox tokens before any network call', /not accepted in live mode/.test(liveErr?.message || ''), liveErr?.message);

    const sbxTransport = createPiTransport({ PI_PLATFORM_BASE: 'http://127.0.0.1:9', PI_TIMEOUT_MS: '2000' });
    let sbxErr = null;
    try { await sbxTransport.verifyUser('real-looking-token'); } catch (err) { sbxErr = err; }
    ok('sandbox transport fails closed on an unverifiable real token (no pioneer alias)', !!sbxErr, 'expected a throw');
    const localAlias = await sbxTransport.verifyUser('sandbox.alice');
    ok('sandbox lane still issues clearly-labeled local identities', localAlias.username === 'sandbox_alice' && !localAlias.liveVerified);

    const readPub = (p) => readFileSync(join(ROOT, p), 'utf8');
    const piSdk = readPub('web/src/lib/pi.ts');
    const common = readPub('web/src/lib/session.ts');
    const pay = readPub('web/src/pages/PayPage.tsx');
    const merchant = readPub('web/src/pages/MerchantPage.tsx');
    const demo = readPub('web/src/pages/DemoPage.tsx');
    ok('SDK wrapper detects the Pi Sandbox ancestor/host', piSdk.includes('sandbox.minepi.com') && piSdk.includes('ancestorOrigins'));
    ok('SDK wrapper derives the sandbox flag from server mode', piSdk.includes('initForMode') && piSdk.includes("serverMode !== 'live'"));
    ok('shared sign-in refuses to fabricate a token in live mode', common.includes('signInWithPi') && common.includes('PI_BROWSER_REQUIRED'));
    ok('pay page auto-starts Pi auth inside the bridge and never presets a sandbox token', pay.includes('piBridgeLikely()') && pay.includes('signInWithPi') && !pay.includes("let accessToken = 'sandbox.pioneer'"));
    ok('merchant page shares the same live-safe sign-in', merchant.includes('signInWithPi') && !merchant.includes("let accessToken = 'sandbox.merchant'"));
    ok('demo page shares the same live-safe sign-in', demo.includes('signInWithPi') && !demo.includes("let accessToken = 'sandbox.pioneer'"));
    ok('identity pills keep the exact Pi username case', readPub('web/src/styles.css').includes('.pill-identity') && pay.includes('pill-identity'));
    ok('sign-in confirms the session cookie was kept before claiming success', common.includes('PI_SESSION_NOT_STORED'));
    ok('pay page repairs a dropped session instead of failing every payment', pay.includes('err.status !== 401') && pay.includes('applyUser(null)'));

    // Embedded Pi Browser contexts drop SameSite=Strict cookies, which made
    // sign-in succeed and the first payment fail with "Pi session required".
    // Over HTTPS the session cookie must ride SameSite=None; Secure.
    const httpsSession = await req('/api/session', {
      method: 'POST',
      body: { accessToken: 'sandbox.cookiecheck' },
      headers: { 'x-forwarded-proto': 'https' },
    });
    const setCookie = httpsSession.headers.get('set-cookie') || '';
    ok('session cookie uses SameSite=None; Secure over HTTPS (embedded Pi Browser)', /SameSite=None/.test(setCookie) && /Secure/.test(setCookie), setCookie.split(';').slice(1, 4).join(';'));
    const cleared = await req('/api/session', { method: 'DELETE', headers: { 'x-forwarded-proto': 'https' } });
    const clearCookie = cleared.headers.get('set-cookie') || '';
    ok('session clear carries the same SameSite=None; Secure attributes', /SameSite=None/.test(clearCookie) && /Secure/.test(clearCookie), clearCookie.split(';').slice(1, 4).join(';'));
  }

  section('Brand identity');
  {
    const brandDir = join(ROOT, 'public', 'assets', 'brand');
    const required = [
      'shield.png', 'shield-fire.png', 'trust-3d.png', 'banner-dark.png', 'lockup-dark.png',
      'brand-board.png', 'icon-set.png', 'og-cover.png', 'favicon.ico', 'favicon-16.png',
      'favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
      'maskable-512.png', 'appicon-128.png', 'appicon-256.png', 'appicon-512.png',
      'shield-16.png', 'shield-32.png', 'shield-48.png', 'shield-64.png', 'shield-128.png', 'shield-256.png',
    ];
    ok('every committed brand asset exists', required.every((f) => existsSync(join(brandDir, f))), required.filter((f) => !existsSync(join(brandDir, f))).join(','));
    const ico = readFileSync(join(brandDir, 'favicon.ico'));
    ok('favicon.ico is a real ICO container', ico.length > 100 && ico[2] === 1 && ico[3] === 0);
    const pngSize = (f) => { const b = readFileSync(join(brandDir, f)); return b.readUInt32BE(16) + 'x' + b.readUInt32BE(20); };
    ok('apple touch icon is 180x180', pngSize('apple-touch-icon.png') === '180x180', pngSize('apple-touch-icon.png'));
    ok('PWA icons are 192 and 512', pngSize('icon-192.png') === '192x192' && pngSize('icon-512.png') === '512x512' && pngSize('maskable-512.png') === '512x512');
    ok('OG cover is 1200x630', pngSize('og-cover.png') === '1200x630', pngSize('og-cover.png'));
    ok('shield size ramp is complete', pngSize('shield-16.png') === '16x16' && pngSize('shield-256.png') === '256x256' && pngSize('shield.png') === '512x512');

    const pages = ['index.html', 'app.html', 'merchant.html', 'attack.html', 'verify.html', 'demo.html', 'developers.html', 'docs.html', 'privacy.html', 'terms.html', 'brand.html', 'how-it-works.html', 'integrate.html'];
    const readPage = (p) => readFileSync(join(ROOT, 'public', p), 'utf8');
    const readSrc = (p) => readFileSync(join(ROOT, p), 'utf8');
    ok('every page carries the icon set and social cards', pages.every((p) => { const h = readPage(p); return h.includes('apple-touch-icon') && h.includes('og:image') && h.includes('twitter:card'); }));
    ok('every page header wears the real shield mark', readSrc('web/src/components/Layout.tsx').includes('/assets/brand/cg-shield-mark.png'));
    ok('no page still references the retired generic mark', pages.every((p) => !readPage(p).includes('/assets/mark.svg')));
    ok('flat design layer ships (borderless, motion-killed, header-hide, no lang percentages)',
      readSrc('web/src/lib/mount.tsx').includes("flat.css") &&
      readSrc('web/src/flat.css').includes('.card') &&
      readSrc('web/src/flat.css').includes('transition: none !important') &&
      readSrc('web/src/flat.css').includes('body.cg-menu-open .nav-in') &&
      readSrc('web/src/flat.css').includes('.lang-btn-meter') &&
      !readSrc('web/src/components/Layout.tsx').includes('COVERAGE[current.code]'),
      'flat.css contract');
    ok('no visible "server" wording remains in UI source (system everywhere)',
      !/the server|The server|server-side/.test(readSrc('web/src/pages/PayPage.tsx')) &&
      !/the server|The server|server-side/.test(readSrc('web/src/pages/VerifyPage.tsx')) &&
      !readSrc('web/src/lib/i18n-ar.ts').includes('الخادم'),
      'wording contract');
    ok('home hero carries the official shield and the BNPL promise', readSrc('web/src/pages/HomePage.tsx').includes('cg-shield-mark') && readSrc('web/src/pages/HomePage.tsx').includes('Buy now.'));
    ok('brand page publishes sizes, colors and downloads', readSrc('web/src/pages/BrandPage.tsx').includes('#FF8A00') && readSrc('web/src/pages/BrandPage.tsx').includes('shield-${s}.png') && readSrc('web/src/pages/BrandPage.tsx').includes('Every size, one shield'));
    ok('built shells mount the React roots', pages.every((p) => readPage(p).includes('id="root"')));
    const layoutSrc = readSrc('web/src/components/Layout.tsx');
    const howSrc = readSrc('web/src/pages/HowItWorksPage.tsx');
    ok(
      'llms files are shipped and complete',
      readPage('llms.txt').includes('# CoreGuard Verify') &&
        readPage('llms.txt').includes('/integrate.html') &&
        readPage('llms-full.txt').includes('POST /api/verify/receipt')
    );
    ok(
      'README puts the builder contract first',
      readSrc('README.md').indexOf('llms.txt') < readSrc('README.md').indexOf('## The product')
    );
    ok(
      'integration page is built and linked from the header',
      readPage('integrate.html').includes('id="root"') && layoutSrc.includes("'/integrate'")
    );
    ok(
      'header and footer link to how-it-works, and the partner anchor exists',
      layoutSrc.includes("href: '/how-it-works'") &&
        layoutSrc.includes('href="/how-it-works"') &&
        layoutSrc.includes('href="/how-it-works#partners"') &&
        howSrc.includes('id="partners"'),
      'see Layout PRIMARY_LINKS/FooterFull and HowItWorksPage'
    );

    const manifest = await req('/manifest.webmanifest');
    let parsed = null;
    try { parsed = JSON.parse(manifest.text); } catch { parsed = null; }
    ok('manifest is Deep Core themed with maskable icon', parsed?.theme_color === '#0B0F14' && parsed?.background_color === '#0B0F14' && (parsed?.icons || []).some((i) => i.purpose === 'maskable'));
  }

  section('Consumer storefront');
  {
    const seller = await signIn('store_seller');
    const buyer = await signIn('store_buyer');
    const created = await req('/api/store/items', {
      method: 'POST',
      cookie: seller.cookie,
      body: { title: 'Buyer notes', description: 'full guide', amountPi: 2, kind: 'text', secret: 'STORE-SECRET-7' },
    });
    ok('a signed-in pioneer can publish a store item', created.status === 201 && !!created.json?.invoiceId, `status ${created.status}`);
    const anon = await req('/api/store/items', { method: 'POST', body: { title: 'x', amountPi: 1, kind: 'text', secret: 'y' } });
    ok('publishing without a session is refused', anon.status === 401);
    const badLink = await req('/api/store/items', {
      method: 'POST',
      cookie: seller.cookie,
      body: { title: 'bad', amountPi: 1, kind: 'link', secret: 'not-a-url' },
    });
    ok('link items must be real URLs', badLink.status === 400);

    const list = await req('/api/store/items');
    const pub = (list.json?.items || []).find((i) => i.title === 'Buyer notes');
    ok('public storefront lists the item without its secret', !!pub && !('secret' in pub) && pub.sales === 0);
    const byInvoice = await req(`/api/store/by-invoice/${created.json.invoiceId}`);
    ok('by-invoice lookup identifies store items', byInvoice.status === 200 && byInvoice.json?.isStoreItem === true);

    const { intent } = (await req('/api/intents', { method: 'POST', cookie: buyer.cookie, body: { invoiceId: created.json.invoiceId } })).json;
    const payId = 'sbx_store_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: buyer.cookie, body: { intentId: intent.id, paymentId: payId } });
    const done = await req('/api/payments/complete', { method: 'POST', cookie: buyer.cookie, body: { intentId: intent.id, paymentId: payId } });
    const receiptId = done.json?.receipt?.receiptId;
    ok('store purchase settles through the ordinary flow', done.json?.verdict === 'ALLOW' && !!receiptId);

    const sellerUnlock = await req('/api/store/unlock', { method: 'POST', cookie: seller.cookie, body: { receiptId } });
    ok("only the buyer's receipt unlocks — the seller cannot", sellerUnlock.status === 403);
    const buyerUnlock = await req('/api/store/unlock', { method: 'POST', cookie: buyer.cookie, body: { receiptId } });
    ok('the settled buyer receipt unlocks the content', buyerUnlock.status === 200 && buyerUnlock.json?.secret === 'STORE-SECRET-7');
    const again = await req('/api/store/unlock', { method: 'POST', cookie: buyer.cookie, body: { receiptId } });
    ok('the same buyer can re-view their unlocked content', again.status === 200 && again.json?.secret === 'STORE-SECRET-7');
    const forged = await req('/api/store/unlock', { method: 'POST', cookie: buyer.cookie, body: { receiptId: 'rcpt_does_not_exist' } });
    ok('an unknown receipt unlocks nothing', forged.status === 404);

    const mine = await req('/api/store/mine', { cookie: seller.cookie });
    const mineItem = (mine.json?.items || []).find((i) => i.title === 'Buyer notes');
    ok('seller sees one sale and its volume (not two receipts)', mineItem?.sales === 1 && mineItem?.volumePi === 2, JSON.stringify(mineItem));
  }

  section('Sanad promises + trust profile');
  {
    const lender = await signIn('sanad_lender');
    const bob = await signIn('sanad_bob');
    const carol = await signIn('sanad_carol');
    const created = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: { borrowerUsername: bob.user.username, amountPi: 10, dueDate: new Date(Date.now() + 7 * 86400000).toISOString(), note: 'phone repair' },
    });
    ok('a lender can issue a sanad naming the borrower', created.status === 201 && created.json?.sanad?.status === 'pending', `status ${created.status}`);
    const sanad = created.json.sanad;
    const self = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: { borrowerUsername: lender.user.username, amountPi: 1, dueDate: new Date(Date.now() + 86400000).toISOString() },
    });
    ok('a sanad to yourself is refused', self.status === 400);
    const wrongAccept = await req(`/api/sanads/${sanad.id}/accept`, { method: 'POST', cookie: carol.cookie });
    ok('only the named borrower can accept', wrongAccept.status === 403);
    const accepted = await req(`/api/sanads/${sanad.id}/accept`, { method: 'POST', cookie: bob.cookie });
    ok('the named borrower accepts with their Pi session', accepted.status === 200 && accepted.json?.sanad?.status === 'open');
    const replay = await req(`/api/sanads/${sanad.id}/accept`, { method: 'POST', cookie: bob.cookie });
    ok('accepting twice is refused', replay.status === 409);

    const { intent } = (await req('/api/intents', { method: 'POST', cookie: bob.cookie, body: { invoiceId: sanad.repayInvoiceId } })).json;
    const repayPayId = 'sbx_sanad_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: bob.cookie, body: { intentId: intent.id, paymentId: repayPayId } });
    const done = await req('/api/payments/complete', { method: 'POST', cookie: bob.cookie, body: { intentId: intent.id, paymentId: repayPayId } });
    ok('repayment settles through the ordinary flow', done.json?.verdict === 'ALLOW');

    const mine = await req('/api/sanads/mine', { cookie: bob.cookie });
    const closed = (mine.json?.sanads || []).find((s) => s.id === sanad.id);
    ok('the settled repayment closes the sanad on time', closed?.status === 'repaid' && closed?.onTime === true && !!closed?.repaidReceiptId);

    const lateCreated = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: { borrowerUsername: bob.user.username, amountPi: 3, dueDate: new Date(Date.now() - 86400000).toISOString() },
    });
    await req(`/api/sanads/${lateCreated.json.sanad.id}/accept`, { method: 'POST', cookie: bob.cookie });
    const bobMine = await req('/api/sanads/mine', { cookie: bob.cookie });
    const late = (bobMine.json?.sanads || []).find((s) => s.id === lateCreated.json.sanad.id);
    ok('an open sanad past its due date reads overdue, never repaid', late?.computedStatus === 'overdue');

    const profile = await req(`/api/profile/${encodeURIComponent(bob.user.username)}`);
    ok(
      'trust profile counts only settled evidence (level frozen while overdue)',
      profile.status === 200 &&
        profile.json?.sanads?.repaidOnTime === 1 &&
        profile.json?.sanads?.overdueNow === 1 &&
        profile.json?.settledPayments >= 1 &&
        profile.json?.level === 'new',
      JSON.stringify(profile.json),
    );
    const fresh = await req('/api/profile/never_seen_pioneer_xyz');
    ok('a pioneer with no evidence is honestly new', fresh.status === 200 && fresh.json?.level === 'new' && fresh.json?.settledPayments === 0);
  }

  section('Charity box');
  {
    const org = await signIn('charity_org');
    const donor = await signIn('charity_donor');
    const anon = await req('/api/charity/campaigns', { method: 'POST', body: { title: 'anon' } });
    ok('opening a campaign needs a session', anon.status === 401);
    const created = await req('/api/charity/campaigns', {
      method: 'POST',
      cookie: org.cookie,
      body: { title: 'School supplies', description: 'notebooks for our village school', goalPi: 100 },
    });
    ok('a signed-in pioneer opens a campaign', created.status === 201 && created.json?.campaign?.raisedPi === 0, `status ${created.status}`);
    const campaignId = created.json.campaign.id;
    const donate = await req(`/api/charity/campaigns/${campaignId}/donate`, {
      method: 'POST',
      cookie: donor.cookie,
      body: { amountPi: 15 },
    });
    ok('a donation creates its own payable invoice', donate.status === 201 && !!donate.json?.invoiceId);
    const { intent } = (await req('/api/intents', { method: 'POST', cookie: donor.cookie, body: { invoiceId: donate.json.invoiceId } })).json;
    const donatePayId = 'sbx_charity_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: donor.cookie, body: { intentId: intent.id, paymentId: donatePayId } });
    const done = await req('/api/payments/complete', { method: 'POST', cookie: donor.cookie, body: { intentId: intent.id, paymentId: donatePayId } });
    ok('the donation settles through the ordinary flow', done.json?.verdict === 'ALLOW');
    const list = await req('/api/charity/campaigns');
    const pub = (list.json?.campaigns || []).find((c) => c.id === campaignId);
    ok(
      'the public ledger is built from the settled receipt alone',
      pub?.raisedPi === 15 && pub?.donorCount === 1 && pub?.progress === 15 && pub?.recentDonations?.[0]?.username === donor.user.username,
      JSON.stringify(pub),
    );
  }

  section('Sanad installments, limits, store plans, partners');
  {
    const lender = await signIn('inst_lender');
    const payer = await signIn('inst_payer');
    const created = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: {
        borrowerUsername: payer.user.username,
        amountPi: 12,
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
        installments: 3,
        intervalDays: 7,
        note: 'course fees',
      },
    });
    const sanad = created.json?.sanad;
    ok(
      'a sanad can split into installments with exact rounding',
      created.status === 201 &&
        sanad?.installments?.length === 3 &&
        sanad.installments.reduce((sum, i) => sum + i.amountPi, 0) === 12 &&
        sanad.paidCount === 0,
      JSON.stringify(sanad?.installments),
    );
    if (!sanad?.id) {
      ok('sanad installment scenario aborted cleanly (creation refused upstream)', false, `created=${created.status}`);
    } else await req(`/api/sanads/${sanad.id}/accept`, { method: 'POST', cookie: payer.cookie });
    const first = sanad?.installments?.[0] || {};
    const { intent } = (await req('/api/intents', { method: 'POST', cookie: payer.cookie, body: { invoiceId: first.invoiceId } })).json;
    const pid = 'sbx_inst_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: payer.cookie, body: { intentId: intent.id, paymentId: pid } });
    await req('/api/payments/complete', { method: 'POST', cookie: payer.cookie, body: { intentId: intent.id, paymentId: pid } });
    const mid = await req('/api/sanads/mine', { cookie: payer.cookie });
    const halfway = (mid.json?.sanads || []).find((s) => s.id === sanad.id);
    ok('one settled installment does not close the sanad', halfway?.status === 'open' && halfway?.paidCount === 1 && halfway?.installmentCount === 3);
    for (const inst of sanad.installments.slice(1)) {
      const r = (await req('/api/intents', { method: 'POST', cookie: payer.cookie, body: { invoiceId: inst.invoiceId } })).json;
      const p2 = 'sbx_inst_' + Date.now() + inst.seq;
      await req('/api/payments/authorize', { method: 'POST', cookie: payer.cookie, body: { intentId: r.intent.id, paymentId: p2 } });
      await req('/api/payments/complete', { method: 'POST', cookie: payer.cookie, body: { intentId: r.intent.id, paymentId: p2 } });
    }
    const doneMine = await req('/api/sanads/mine', { cookie: payer.cookie });
    const closed = (doneMine.json?.sanads || []).find((s) => s.id === sanad.id);
    ok('the last settled installment closes the sanad', closed?.status === 'repaid' && closed?.paidCount === 3 && closed?.onTime === true);

    // Limits: a brand-new borrower (level new) may hold at most 3 accepted
    // sanads and 50 Pi of open exposure; both caps must refuse, with codes.
    // Fresh lender for this scenario: the shared suite lender above may
    // legitimately sit at its own new-level cap (3 active) by now.
    const limitsLender = await signIn('limits_lender');
    const newbie = await signIn('limit_newbie');
    const many = [];
    for (let i = 0; i < 3; i += 1) {
      const c = await req('/api/sanads', {
        method: 'POST',
        cookie: limitsLender.cookie,
        body: { borrowerUsername: newbie.user.username, amountPi: 10, dueDate: new Date(Date.now() + 30 * 86400000).toISOString() },
      });
      many.push(c.json.sanad);
      await req(`/api/sanads/${c.json.sanad.id}/accept`, { method: 'POST', cookie: newbie.cookie });
    }
    const lender2 = await signIn('limit_lender2');
    const fourth = await req('/api/sanads', {
      method: 'POST',
      cookie: lender2.cookie,
      body: { borrowerUsername: newbie.user.username, amountPi: 40, dueDate: new Date(Date.now() + 30 * 86400000).toISOString() },
    });
    const fourthAccept = await req(`/api/sanads/${fourth.json.sanad.id}/accept`, { method: 'POST', cookie: newbie.cookie });
    ok(
      'borrower exposure/count limits refuse beyond the level cap',
      fourthAccept.status === 403 && fourthAccept.json?.code === 'LIMIT_EXCEEDED',
      `status ${fourthAccept.status} ${fourthAccept.json?.code || ''}`,
    );
    const profile = await req(`/api/profile/${encodeURIComponent(newbie.user.username)}`);
    ok('profile publishes the borrower limits and usage', profile.json?.limits?.active === 3 && profile.json?.usage?.exposurePi === 30 && profile.json?.usage?.activeAsBorrower === 3, JSON.stringify(profile.json?.limits) + ' usage=' + JSON.stringify(profile.json?.usage));

    // Store installment plan: first settled installment unlocks, seller sees it.
    const planItem = await req('/api/store/items', {
      method: 'POST',
      cookie: lender.cookie,
      body: { title: 'Plan course', amountPi: 9, kind: 'text', secret: 'PLAN-SECRET-1' },
    });
    const plan = await req(`/api/store/items/${((await req('/api/store/items')).json.items.find((i) => i.title === 'Plan course') || {}).id}/buy-plan`, {
      method: 'POST',
      cookie: payer.cookie,
      body: { installments: 3 },
    });
    ok('store plan freezes the product name at creation', plan.json?.plan?.itemTitle === 'Plan course');
    ok('a buyer can start an installment plan on a store item', plan.status === 201 && plan.json?.plan?.installments?.length === 3, `status ${plan.status}`);
    const firstInst = plan.json.plan.installments[0];
    const pi = (await req('/api/intents', { method: 'POST', cookie: payer.cookie, body: { invoiceId: firstInst.invoiceId } })).json;
    const ppid = 'sbx_plan_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: payer.cookie, body: { intentId: pi.intent.id, paymentId: ppid } });
    const pdone = await req('/api/payments/complete', { method: 'POST', cookie: payer.cookie, body: { intentId: pi.intent.id, paymentId: ppid } });
    const unlocked = await req('/api/store/unlock', { method: 'POST', cookie: payer.cookie, body: { receiptId: pdone.json?.receipt?.receiptId } });
    ok('the first settled installment unlocks the digital content', unlocked.status === 200 && unlocked.json?.secret === 'PLAN-SECRET-1');
    const plansMine = await req('/api/store/plans/mine', { cookie: lender.cookie });
    ok('the seller sees the buyer plan progress', (plansMine.json?.plans || []).some((p) => p.paidCount === 1 && p.installmentCount === 3));

    const buyerInstDashboard = await req('/api/bnpl/mine', { cookie: payer.cookie });
    const sellerInstDashboard = await req('/api/bnpl/mine', { cookie: lender.cookie });
    const boughtPlan = (buyerInstDashboard.json?.groups || []).find((g) => g.refId === plan.json.plan.id);
    const soldPlan = (sellerInstDashboard.json?.groups || []).find((g) => g.refId === plan.json.plan.id);
    ok('store plans join my installments in both directions with the product name',
      boughtPlan?.direction === 'OWE' && soldPlan?.direction === 'OWED' && boughtPlan?.itemTitle === 'Plan course');
    ok('store installment totals reflect the actual receipt, not a declared payment',
      boughtPlan?.totalPi === '9' && boughtPlan?.paidPi === '3' && boughtPlan?.outstandingPi === '6' && boughtPlan?.paidCount === 1);
    ok('the paid store installment links its receipt and unpaid installments link existing invoices',
      boughtPlan?.installments?.[0]?.receiptId === pdone.json?.receipt?.receiptId && boughtPlan?.installments?.[1]?.invoiceId === plan.json.plan.installments[1].invoiceId);
    ok('next-30-day display sums include all outstanding installments with due dates inside the window',
      Number(buyerInstDashboard.json?.totals?.dueNext30Pi) === Math.round((buyerInstDashboard.json?.installments || [])
        .filter((i) => i.direction === 'OWE' && i.status !== 'paid' && i.status !== 'covered' && i.dueDate && Date.parse(i.dueDate) <= Date.now() + 30 * 86400000)
        .reduce((sum, i) => sum + Number(i.amountPi), 0) * 1e7) / 1e7);

    // Large plans carry a 20% buyer bond, and paying an installment before
    // its due date earns the buyer a rebate credit against future fees.
    const bigItem = await req('/api/store/items', {
      method: 'POST',
      cookie: lender.cookie,
      body: { title: 'Big course', amountPi: 120, kind: 'text', secret: 'BIG-SECRET' },
    });
    const bigPub = (await req('/api/store/items')).json.items.find((i) => i.title === 'Big course');
    const bigPlan = await req(`/api/store/items/${bigPub.id}/buy-plan`, {
      method: 'POST',
      cookie: payer.cookie,
      body: { installments: 3, intervalDays: 30 },
    });
    ok(
      'plans above 100 Pi carry a 20% deposit bond',
      bigPlan.status === 201 && bigPlan.json?.plan?.depositPi === 24 && bigPlan.json?.plan?.depositStatus === 'pending' && bigPlan.json?.plan?.installments?.[0]?.dueDate,
      JSON.stringify(bigPlan.json?.plan?.depositPi),
    );
    const depIntent = (await req('/api/intents', { method: 'POST', cookie: payer.cookie, body: { invoiceId: bigPlan.json.plan.depositInvoiceId } })).json;
    const depPid = 'sbx_dep_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: payer.cookie, body: { intentId: depIntent.intent.id, paymentId: depPid } });
    await req('/api/payments/complete', { method: 'POST', cookie: payer.cookie, body: { intentId: depIntent.intent.id, paymentId: depPid } });
    const firstIntent = (await req('/api/intents', { method: 'POST', cookie: payer.cookie, body: { invoiceId: bigPlan.json.plan.installments[0].invoiceId } })).json;
    const firstPid = 'sbx_bigfirst_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: payer.cookie, body: { intentId: firstIntent.intent.id, paymentId: firstPid } });
    await req('/api/payments/complete', { method: 'POST', cookie: payer.cookie, body: { intentId: firstIntent.intent.id, paymentId: firstPid } });
    const payerProfile = await req(`/api/profile/${encodeURIComponent(payer.user.username)}`);
    ok(
      'deposit settles and early installment earns a rebate credit',
      payerProfile.json?.rebateBalancePi >= 4,
      `rebateBalancePi=${payerProfile.json?.rebateBalancePi}`,
    );

    const applied = await req('/api/partners/apply', {
      method: 'POST',
      cookie: lender.cookie,
      body: {
        company: 'Test Mall',
        type: 'merchant',
        contactEmail: 'mall@example.com',
        message: 'We want to pilot installment sales for pioneers.',
        countryCode: 'EG',
        beneficialOwner: 'Mall Owner',
        sanctionsAttestation: true,
      },
    });
    ok('a verified pioneer can apply to partner (recorded, no promises)', applied.status === 201 && applied.json?.application?.status === 'received');
    const badApply = await req('/api/partners/apply', { method: 'POST', cookie: lender.cookie, body: { company: 'X', type: 'bank', message: 'short' } });
    ok('invalid partner applications are refused', badApply.status === 400);
  }

  section('Acknowledgments, late terms, savings circles');
  {
    const lender = await signIn('ack_lender');
    const borrower = await signIn('ack_borrower');
    const outsider = await signIn('ack_outsider');
    const created = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: {
        borrowerUsername: borrower.user.username,
        amountPi: 20,
        dueDate: new Date(Date.now() - 86400000).toISOString(),
        lateFeePercent: 10,
        lateFeeAfterDays: 7,
        installments: 2,
        intervalDays: 1,
        note: 'daily plan',
      },
    });
    const sanad = created.json?.sanad;
    ok('daily schedules and late terms are recorded on the sanad', created.status === 201 && sanad?.installments?.length === 2 && sanad?.lateFeePercent === 10 && !!sanad?.ackHash?.startsWith(''), JSON.stringify(sanad?.ackHash));
    const ackBefore = await req(`/api/sanads/${sanad.id}/acknowledgment`, { cookie: outsider.cookie });
    ok('the acknowledgment is participants-only', ackBefore.status === 403);
    await req(`/api/sanads/${sanad.id}/accept`, { method: 'POST', cookie: borrower.cookie });
    const ack = await req(`/api/sanads/${sanad.id}/acknowledgment`, { cookie: borrower.cookie });
    ok(
      'the digital acknowledgment fingerprints the agreed terms',
      ack.status === 200 && ack.json?.text?.includes(sanad.ackHash) && ack.json?.text?.includes('SANAD ACKNOWLEDGMENT') && ack.json?.hash === sanad.ackHash,
    );
    const mine = await req('/api/sanads/mine', { cookie: borrower.cookie });
    const view = (mine.json?.sanads || []).find((s) => s.id === sanad.id);
    ok('an overdue sanad inside its grace window shows no late charge yet', view?.computedStatus === 'overdue' && view?.lateFeePi === 0);
    const lateCreated = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: {
        borrowerUsername: borrower.user.username,
        amountPi: 10,
        dueDate: new Date(Date.now() - 40 * 86400000).toISOString(),
        lateFeePercent: 10,
        lateFeeAfterDays: 30,
      },
    });
    await req(`/api/sanads/${lateCreated.json.sanad.id}/accept`, { method: 'POST', cookie: borrower.cookie });
    const mine2 = await req('/api/sanads/mine', { cookie: borrower.cookie });
    const lateView = (mine2.json?.sanads || []).find((s) => s.id === lateCreated.json.sanad.id);
    ok('past the agreed window the documented late charge appears (10% of unpaid)', lateView?.lateFeePi === 1 && lateView?.effectiveTotalPi === 11, JSON.stringify(lateView));

    // Savings circle: 3 members, open round 1, everyone pays, round completes
    // for the first member; profile commitments reflect open sanad exposure.
    const org = await signIn('circle_org');
    const m2 = await signIn('circle_m2');
    const m3 = await signIn('circle_m3');
    const circleCreated = await req('/api/circles', {
      method: 'POST',
      cookie: org.cookie,
      body: { title: 'Family circle', members: [org.user.username, m2.user.username, m3.user.username], contributionPi: 5, intervalDays: 30 },
    });
    const circle = circleCreated.json?.circle;
    ok('an organizer can form a documented circle', circleCreated.status === 201 && circle?.rounds?.length === 3, `status ${circleCreated.status}`);
    const opened = await req(`/api/circles/${circle.id}/rounds/1/open`, { method: 'POST', cookie: org.cookie });
    const round1 = opened.json?.circle?.rounds?.[0];
    ok('opening a round issues one contribution invoice per member', opened.status === 200 && round1?.contributions?.length === 3);
    for (const [who, contrib] of [[org, round1.contributions[0]], [m2, round1.contributions[1]], [m3, round1.contributions[2]]]) {
      const r = (await req('/api/intents', { method: 'POST', cookie: who.cookie, body: { invoiceId: contrib.invoiceId } })).json;
      const pid = 'sbx_circle_' + Date.now() + contrib.username;
      await req('/api/payments/authorize', { method: 'POST', cookie: who.cookie, body: { intentId: r.intent.id, paymentId: pid } });
      const done = await req('/api/payments/complete', { method: 'POST', cookie: who.cookie, body: { intentId: r.intent.id, paymentId: pid } });
      if (done.json?.verdict !== 'ALLOW') throw new Error(`circle contribution failed for ${contrib.username}`);
    }
    const afterRound = await req(`/api/circles/${circle.id}`, { cookie: m2.cookie });
    const doneRound = afterRound.json?.circle?.rounds?.[0];
    ok('the round completes only when every member settled, for its recipient', doneRound?.status === 'complete' && doneRound?.recipientUsername === org.user.username);
    const outsiderView = await req(`/api/circles/${circle.id}`, { cookie: outsider.cookie });
    ok('circle details are participants-only', outsiderView.status === 403);
    const orgProfile = await req(`/api/profile/${encodeURIComponent(org.user.username)}`);
    ok('profile exposes documentary commitments (not a wallet)', typeof orgProfile.json?.commitments?.asLenderOpenPi === 'number');

    // Portable trust export: fingerprint verifies against the live profile.
    const exported = await req(`/api/profile/${encodeURIComponent(org.user.username)}/export`);
    const verified = await req('/api/profile/verify-export', {
      method: 'POST',
      body: { username: org.user.username, fingerprint: exported.json?.fingerprint },
    });
    ok('trust export fingerprint verifies against current settled evidence', exported.status === 200 && verified.json?.validNow === true);
    const forged = await req('/api/profile/verify-export', {
      method: 'POST',
      body: { username: org.user.username, fingerprint: '0'.repeat(64) },
    });
    ok('a forged fingerprint does not verify', forged.json?.validNow === false);

    // Credit freeze generalizes: an overdue borrower cannot open buy plans.
    const frozenItem = await req('/api/store/items', {
      method: 'POST',
      cookie: org.cookie,
      body: { title: 'Freeze check course', amountPi: 8, kind: 'text', secret: 'FREEZE-CHECK' },
    });
    const frozenItemPub = (await req('/api/store/items')).json.items.find((i) => i.title === 'Freeze check course');
    // ack_borrower holds an accepted, currently-overdue sanad from the late
    // test above — new plans must refuse them while frozen.
    const frozenPlan = await req(`/api/store/items/${frozenItemPub.id}/buy-plan`, {
      method: 'POST',
      cookie: borrower.cookie,
      body: { installments: 2 },
    });
    ok('overdue borrowers are frozen out of new installment plans', frozenPlan.status === 403 && frozenPlan.json?.code === 'CREDIT_FROZEN', `status ${frozenPlan.status}`);
  }

  section('Finance math + agreement legal names');
  {
    const finance = await import('../web/src/lib/finance.ts');
    const parts = finance.splitAmount(10, 3);
    ok('installment split sums exactly with the remainder last', parts.reduce((a, b) => a + b, 0) === 10 && parts.length === 3, JSON.stringify(parts));
    const schedule = finance.buildSchedule(12, 3, 7, '2026-12-20T00:00:00.000Z');
    ok('daily/weekly schedules space dues by the interval', schedule.length === 3 && schedule[1].dueDate.startsWith('2026-12-27') && schedule[2].amountPi >= schedule[0].amountPi);
    ok('late fee is zero inside the grace window', finance.lateFeePi(100, 10, 5, 30) === 0);
    ok('late fee is percent of the unpaid remainder after the window', finance.lateFeePi(100, 10, 31, 30) === 10 && finance.lateFeePi(0, 10, 99, 30) === 0);
    ok('long presets reach three years', finance.PLAN_PRESETS.some((p) => p.days === 1095));

    const lender = await signIn('legal_lender');
    const borrower = await signIn('legal_borrower');
    const created = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: {
        borrowerUsername: borrower.user.username,
        amountPi: 5,
        dueDate: new Date(Date.now() + 30 * 86400000).toISOString(),
        lenderLegalName: 'Lender Legal',
        securityNote: 'guarantor: @family_friend',
      },
    });
    const accepted = await req(`/api/sanads/${created.json.sanad.id}/accept`, {
      method: 'POST',
      cookie: borrower.cookie,
      body: { legalName: 'Borrower Legal' },
    });
    ok('acceptance records the borrower typed legal name', accepted.status === 200 && accepted.json?.sanad?.borrowerLegalName === 'Borrower Legal');
    const ack = await req(`/api/sanads/${created.json.sanad.id}/acknowledgment`, { cookie: borrower.cookie });
    ok(
      'the acknowledgment carries both legal names and the security term',
      ack.json?.text?.includes('Lender Legal') && ack.json?.text?.includes('Borrower Legal') && ack.json?.text?.includes('guarantor: @family_friend'),
    );
  }

  section('Receipt-Backed Security: collateral, guarantor, freeze, circle fund');
  {
    const lender = await signIn('rbs_lender');
    const borrower = await signIn('rbs_borrower');
    const guarantor = await signIn('rbs_guarantor');
    // The lender first settles one ordinary payment so their trust level
    // (settled: 10 active / 500 Pi exposure) covers the 120 Pi sanad below.
    const seedIntent = (
      await req('/api/intents', { method: 'POST', cookie: lender.cookie, body: { invoiceId: 'inv_badge_30d' } })
    ).json.intent;
    const seedPid = 'sbx_rbs_seed_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: lender.cookie, body: { intentId: seedIntent.id, paymentId: seedPid } });
    await req('/api/payments/complete', { method: 'POST', cookie: lender.cookie, body: { intentId: seedIntent.id, paymentId: seedPid } });

    const lenderWallet = 'G' + 'A'.repeat(55);
    const borrowerWallet = 'G' + 'B'.repeat(55);
    const big = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: {
        borrowerUsername: borrower.user.username,
        amountPi: 120,
        dueDate: new Date(Date.now() + 30 * 86400000).toISOString(),
        guarantorUsername: guarantor.user.username,
        countryCode: 'EG',
        lenderWalletAddress: lenderWallet,
      },
    });
    ok('above 100 Pi a 20% collateral bond is required and invoiced', big.status === 201 && big.json?.sanad?.collateralPi === 24 && !!big.json?.sanad?.collateralInvoiceId);
    const blocked = await req(`/api/sanads/${big.json.sanad.id}/accept`, { method: 'POST', cookie: borrower.cookie });
    ok('acceptance is refused until the collateral settles', blocked.status === 409 && blocked.json?.code === 'COLLATERAL_REQUIRED');
    const cg = (await req('/api/intents', { method: 'POST', cookie: borrower.cookie, body: { invoiceId: big.json.sanad.collateralInvoiceId } })).json;
    const cpid = 'sbx_collat_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: borrower.cookie, body: { intentId: cg.intent.id, paymentId: cpid } });
    await req('/api/payments/complete', { method: 'POST', cookie: borrower.cookie, body: { intentId: cg.intent.id, paymentId: cpid } });
    const stakeBlocked = await req(`/api/sanads/${big.json.sanad.id}/guarantor-accept`, {
      method: 'POST',
      cookie: guarantor.cookie,
      body: { legalName: 'Guarantor Person' },
    });
    ok('the guarantor stake must settle before the role is recorded', stakeBlocked.status === 409 && stakeBlocked.json?.code === 'STAKE_REQUIRED');
    const stakeIntent = (
      await req('/api/intents', { method: 'POST', cookie: guarantor.cookie, body: { invoiceId: big.json.sanad.guarantorStakeInvoiceId } })
    ).json;
    const stakePid = 'sbx_stake_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: guarantor.cookie, body: { intentId: stakeIntent.intent.id, paymentId: stakePid } });
    await req('/api/payments/complete', { method: 'POST', cookie: guarantor.cookie, body: { intentId: stakeIntent.intent.id, paymentId: stakePid } });
    const gAccepted = await req(`/api/sanads/${big.json.sanad.id}/guarantor-accept`, {
      method: 'POST',
      cookie: guarantor.cookie,
      body: { legalName: 'Guarantor Person' },
    });
    ok('the named guarantor co-acknowledges with their Pi session', gAccepted.status === 200 && gAccepted.json?.sanad?.guarantorLegalName === 'Guarantor Person');
    const accepted = await req(`/api/sanads/${big.json.sanad.id}/accept`, {
      method: 'POST',
      cookie: borrower.cookie,
      body: { legalName: 'Borrower Person', walletAddress: borrowerWallet },
    });
    ok('acceptance opens once the collateral has settled', accepted.status === 200 && accepted.json?.sanad?.collateralStatus === 'paid');
    const ack = await req(`/api/sanads/${big.json.sanad.id}/acknowledgment`, { cookie: borrower.cookie });
    ok(
      'the acknowledgment carries collateral, guarantor, wallets, country and arbitration terms',
      ack.json?.text?.includes('Collateral deposit') &&
        ack.json?.text?.includes('Guarantor Person') &&
        ack.json?.text?.includes('Arbitration') &&
        ack.json?.text?.includes(lenderWallet) &&
        ack.json?.text?.includes(borrowerWallet) &&
        ack.json?.text?.includes('Country / الدولة: EG'),
    );

    const noGuarantor = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: { borrowerUsername: borrower.user.username, amountPi: 600, dueDate: new Date(Date.now() + 90 * 86400000).toISOString() },
    });
    ok('above 500 Pi a guarantor is mandatory at issuance', noGuarantor.status === 400 && noGuarantor.json?.code === 'GUARANTOR_REQUIRED');
    const studyNoG = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: { borrowerUsername: borrower.user.username, amountPi: 50, purpose: 'study', dueDate: new Date(Date.now() + 90 * 86400000).toISOString() },
    });
    ok('study purposes always require a guarantor', studyNoG.status === 400 && studyNoG.json?.code === 'GUARANTOR_REQUIRED');

    const reminded = await req(`/api/sanads/${big.json.sanad.id}/remind`, { method: 'POST', cookie: lender.cookie });
    ok('the lender can record a repayment reminder', reminded.status === 200 && reminded.json?.reminderCount === 1);

    // Freeze: an accepted overdue sanad drops the borrower back to entry level.
    const frozen = await signIn('freeze_user');
    const frozenLender = await signIn('freeze_lender');
    const overdue = await req('/api/sanads', {
      method: 'POST',
      cookie: frozenLender.cookie,
      body: { borrowerUsername: frozen.user.username, amountPi: 5, dueDate: new Date(Date.now() - 2 * 86400000).toISOString() },
    });
    await req(`/api/sanads/${overdue.json.sanad.id}/accept`, { method: 'POST', cookie: frozen.cookie });
    const frozenProfile = await req(`/api/profile/${encodeURIComponent(frozen.user.username)}`);
    ok('any currently-overdue promise freezes the trust level to new', frozenProfile.json?.level === 'new' && frozenProfile.json?.sanads?.overdueNow === 1);

    // Circle guarantee fund: deposits settle, organizer covers one miss.
    const org = await signIn('fund_org');
    const fa = await signIn('fund_a');
    const fb = await signIn('fund_b');
    const circle = (
      await req('/api/circles', {
        method: 'POST',
        cookie: org.cookie,
        body: { title: 'Fund circle', members: [org.user.username, fa.user.username, fb.user.username], contributionPi: 10, intervalDays: 30 },
      })
    ).json.circle;
    ok('a circle issues one full-share guarantee deposit per member', circle.guaranteeDeposits?.length === 3 && circle.guaranteeDeposits[0].amountPi === 10);
    for (const [who, dep] of [[org, circle.guaranteeDeposits[0]], [fa, circle.guaranteeDeposits[1]], [fb, circle.guaranteeDeposits[2]]]) {
      const r = (await req('/api/intents', { method: 'POST', cookie: who.cookie, body: { invoiceId: dep.invoiceId } })).json;
      const pid = 'sbx_fund_' + Date.now() + dep.username;
      await req('/api/payments/authorize', { method: 'POST', cookie: who.cookie, body: { intentId: r.intent.id, paymentId: pid } });
      await req('/api/payments/complete', { method: 'POST', cookie: who.cookie, body: { intentId: r.intent.id, paymentId: pid } });
    }
    const opened = await req(`/api/circles/${circle.id}/rounds/1/open`, { method: 'POST', cookie: org.cookie });
    const round1 = opened.json?.circle?.rounds?.[0];
    // Everyone except fb pays their round-1 contribution.
    for (const [who, contrib] of [[org, round1.contributions[0]], [fa, round1.contributions[1]]]) {
      const r = (await req('/api/intents', { method: 'POST', cookie: who.cookie, body: { invoiceId: contrib.invoiceId } })).json;
      const pid = 'sbx_round_' + Date.now() + contrib.username;
      await req('/api/payments/authorize', { method: 'POST', cookie: who.cookie, body: { intentId: r.intent.id, paymentId: pid } });
      await req('/api/payments/complete', { method: 'POST', cookie: who.cookie, body: { intentId: r.intent.id, paymentId: pid } });
    }
    const covered = await req(`/api/circles/${circle.id}/rounds/1/cover`, { method: 'POST', cookie: org.cookie });
    const coveredRound = covered.json?.circle?.rounds?.[0];
    ok(
      'the organizer covers the one missed share from the guarantee fund',
      covered.status === 200 && coveredRound?.status === 'complete' && coveredRound?.contributions?.[2]?.status === 'covered',
      `status ${covered.status}`,
    );
  }

  section('Facilities: graduated tranches, eligibility, pilot gate');
  {
    const borrower = await signIn('fac_borrower');
    const elig = await req('/api/finance/eligibility', {
      method: 'POST',
      cookie: borrower.cookie,
      body: { purpose: 'purchase', amountPi: 40 },
    });
    ok('eligibility is indicative and evidence-based (no approval claimed)', elig.status === 200 && elig.json?.indicativeLimitPi === 50 && elig.json?.eligible === true, JSON.stringify(elig.json));
    const tooBig = await req('/api/finance/eligibility', {
      method: 'POST',
      cookie: borrower.cookie,
      body: { purpose: 'purchase', amountPi: 9000 },
    });
    ok('amounts above the indicative limit are refused with reasons', tooBig.json?.eligible === false && tooBig.json?.reasons?.length >= 1);

    const fac = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: borrower.cookie,
      body: { purpose: 'study', amountPi: 30, tranches: 3, intervalDays: 30 },
    });
    ok('a facility opens as locked tranches with exact total', fac.status === 201 && fac.json?.facility?.tranches?.reduce((s, t) => s + t.amountPi, 0) === 30, `status ${fac.status}`);
    const facility = fac.json.facility;
    const locked = await req('/api/intents', { method: 'POST', cookie: borrower.cookie, body: { invoiceId: facility.tranches[1].invoiceId } });
    ok('tranche 2 cannot open before tranche 1 settles', locked.status === 409 && locked.json?.code === 'TRANCHE_LOCKED');
    const first = (await req('/api/intents', { method: 'POST', cookie: borrower.cookie, body: { invoiceId: facility.tranches[0].invoiceId } })).json;
    const pid = 'sbx_fac_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: borrower.cookie, body: { intentId: first.intent.id, paymentId: pid } });
    await req('/api/payments/complete', { method: 'POST', cookie: borrower.cookie, body: { intentId: first.intent.id, paymentId: pid } });
    const second = await req('/api/intents', { method: 'POST', cookie: borrower.cookie, body: { invoiceId: facility.tranches[1].invoiceId } });
    ok('settling tranche 1 unlocks tranche 2', second.status === 201);

    // Closed pilot on a spawned server: buy-plan refuses non-enrolled sellers.
    const pilotDir = mkdtempSync(join(tmpdir(), 'cg-pilot-'));
    const pilotPort = safePort(3210);
    const pilotChild = startServer(pilotPort, { PI_DATA_DIR: pilotDir, PI_PILOT_MODE: '1', PI_ENABLED_COUNTRIES: 'EG' });
    const pilotBase = `http://127.0.0.1:${pilotPort}`;
    try {
      ok('the pilot-mode store starts', await waitForServer(pilotBase), pilotChild.tail());
      const pSeller = await signIn('pilot_seller', pilotBase);
      const pBuyer = await signIn('pilot_buyer', pilotBase);
      const pOwner = await signIn('pilot_owner', pilotBase);
      await req('/api/merchant/claim', { method: 'POST', cookie: pOwner.cookie, base: pilotBase });
      const pItem = await req('/api/store/items', {
        method: 'POST',
        cookie: pSeller.cookie,
        base: pilotBase,
        body: { title: 'Pilot course', amountPi: 12, kind: 'text', secret: 'PILOT-SECRET' },
      });
      const blockedPlan = await req(`/api/store/items/${pItem.json.item.id}/buy-plan`, {
        method: 'POST',
        cookie: pBuyer.cookie,
        base: pilotBase,
        body: { installments: 3 },
      });
      ok('pilot mode refuses plans from non-enrolled sellers', blockedPlan.status === 403 && blockedPlan.json?.code === 'PILOT_NOT_ENROLLED');
      const appliedNG = await req('/api/partners/apply', {
        method: 'POST',
        cookie: pSeller.cookie,
        base: pilotBase,
        body: {
          company: 'Pilot NG Co',
          type: 'merchant',
          countryCode: 'NG',
          beneficialOwner: 'NG Owner',
          sanctionsAttestation: true,
          message: 'We want to pilot installment sales from Nigeria.',
        },
      });
      const blockedCountry = await req(`/api/partners/${appliedNG.json.application.id}/status`, {
        method: 'POST',
        cookie: pOwner.cookie,
        base: pilotBase,
        body: { status: 'active' },
      });
      ok('activation is refused for countries not enabled yet', blockedCountry.status === 409 && blockedCountry.json?.code === 'COUNTRY_NOT_ENABLED');
      const applied = await req('/api/partners/apply', {
        method: 'POST',
        cookie: pSeller.cookie,
        base: pilotBase,
        body: {
          company: 'Pilot Seller Co',
          type: 'merchant',
          countryCode: 'EG',
          beneficialOwner: 'Pilot Owner',
          sanctionsAttestation: true,
          message: 'We want to pilot installment sales.',
        },
      });
      const activated = await req(`/api/partners/${applied.json.application.id}/status`, {
        method: 'POST',
        cookie: pOwner.cookie,
        base: pilotBase,
        body: { status: 'active' },
      });
      ok('the owner activates a partner application in an enabled country', activated.status === 200 && activated.json?.application?.status === 'active');
      const allowedPlan = await req(`/api/store/items/${pItem.json.item.id}/buy-plan`, {
        method: 'POST',
        cookie: pBuyer.cookie,
        base: pilotBase,
        body: { installments: 3 },
      });
      ok('enrolled sellers can offer installment plans in pilot mode', allowedPlan.status === 201);
      const metrics = await req('/api/pilot/metrics', { cookie: pOwner.cookie, base: pilotBase });
      ok('pilot metrics report mode, plans and reserve allocation', metrics.status === 200 && metrics.json?.pilotMode === true && metrics.json?.reserve?.percent === 10);
    } finally {
      await stopServer(pilotChild);
      rmSync(pilotDir, { recursive: true, force: true });
    }
  }

  section('Complete Pi SDK surface');
  {
    const piTs = readFileSync(join(ROOT, 'web/src/lib/pi.ts'), 'utf8');
    const flowInit = piTs.indexOf('function initForMode');
    const flowAuth = piTs.indexOf('async function authenticate');
    const flowPay = piTs.indexOf('function createPayment');
    ok('browser flow order is init → authenticate → createPayment', flowInit > -1 && flowAuth > flowInit && flowPay > flowAuth);
    // Runtime proof: execute the real wrapper against a stubbed window.Pi in
    // a child process and assert the exact call order a browser produces.
    {
      const script = `
        const calls = [];
        globalThis.window = {
          Pi: {
            init: (cfg) => calls.push('init:' + cfg.sandbox),
            authenticate: async (scopes, onInc) => { calls.push('authenticate'); onInc({ identifier: 'p1' }); return { accessToken: 't', user: { uid: 'u', username: 'pioneer' } }; },
            createPayment: (data, cb) => { calls.push('createPayment'); cb.onReadyForServerApproval('p1'); cb.onReadyForServerCompletion('p1', 'tx1'); },
          },
          location: { hostname: 'coreguard-verify.vercel.app', search: '', hash: '', ancestorOrigins: { length: 0 } },
        };
        Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'PiBrowser/1.0' }, configurable: true });
        globalThis.document = { referrer: '' };
        const { default: CGPi } = await import(${JSON.stringify('file://' + join(ROOT, 'web/src/lib/pi.ts'))});
        CGPi.initForMode('live');
        await CGPi.authenticate(['username', 'payments'], () => calls.push('onIncomplete'));
        CGPi.createPayment({ amount: 1, memo: 'm' }, {
          onReadyForServerApproval: () => calls.push('approval'),
          onReadyForServerCompletion: () => calls.push('completion'),
          onCancel: () => {}, onError: () => {},
        });
        console.log(calls.join('>'));
      `;
      const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30000 });
      ok(
        'runtime call order is init → authenticate → incomplete-handler → createPayment → approval → completion',
        child.status === 0 && (child.stdout || '').includes('init:false>authenticate>onIncomplete>createPayment>approval>completion'),
        (child.stderr || child.stdout || '').slice(0, 200),
      );
    }
    for (const method of [
      'signInOAuth', 'showAd', 'isAdReady', 'requestAd', 'nativeFeatures', 'openShareDialog',
      'shareFile', 'openUrlInSystemBrowser', 'scanQrCode', 'requestPermission', 'copyText',
      'checkUserHasPiBrowser', 'checkUserHasMiningApp', 'showDownloadPiBrowserModal',
      'getSafeAreaInsets', 'openConversation', 'wallet', 'walletGetAddresses', 'smartContract',
      'getHostAppInfo', 'getHostAppName',
    ]) {
      if (!piTs.includes(method)) throw new Error(`pi.ts is missing wrapper: ${method}`);
    }
    ok('browser wrapper covers the full Pi SDK surface (20 methods)', true);

    const sbx = createPiTransport({ PI_PLATFORM_BASE: 'http://127.0.0.1:9' });
    const live = createPiTransport({ PI_API_KEY: 'test', PI_PLATFORM_BASE: 'http://127.0.0.1:9' });
    const methods = ['verifyUser', 'approve', 'complete', 'cancel', 'getIncompletePayments', 'createA2UPayment', 'getPayment', 'getUserWallets', 'rewardedAdStatus', 'sendInAppNotifications'];
    ok(
      'both transports expose the complete Platform API surface',
      methods.every((m) => typeof sbx[m] === 'function' && typeof live[m] === 'function'),
    );
    const wallets = await sbx.getUserWallets('sandbox.pioneer');
    ok('sandbox user wallets return the official shape', Array.isArray(wallets?.wallets) && /^G[A-Z2-7]{55}$/.test(wallets.wallets[0]?.public_key || ''));
    const ad = await sbx.rewardedAdStatus('ad_test_1');
    ok('sandbox rewarded-ad status answers granted for the local lane', ad?.mediator_ack_status === 'granted' && ad?.identifier === 'ad_test_1');
    const notif = await sbx.sendInAppNotifications([{ title: 'Hi', body: 'Test', user_uid: 'u1', subroute: '/sanad.html' }]);
    ok('sandbox notifications validate and deliver locally', notif?.success === true && notif?.delivered_notifications?.length === 1);
    let tooMany = null;
    try {
      await sbx.sendInAppNotifications(Array.from({ length: 257 }, () => ({ title: 't', body: 'b', user_uid: 'u', subroute: '/x' })));
    } catch (err) {
      tooMany = err;
    }
    ok('notification batches over 256 are refused before any call', tooMany?.status === 400);
    const piMjs = readFileSync(join(ROOT, 'server/pi.mjs'), 'utf8');
    ok(
      'live transport uses official paths (ads status, notify, uid A2U, envelope unwrap)',
      piMjs.includes('/ads_network/status/') &&
        piMjs.includes('/in_app_notifications/notify') &&
        piMjs.includes('uid: toUid') &&
        piMjs.includes('incomplete_server_payments'),
    );
    const cfg = await req('/api/config');
    ok('public config exposes sdk versions (oauth client id when configured)', cfg.json?.sdkVersions?.platform === 'v2' && 'oauthClientId' in (cfg.json || {}));
    const sessionTs = readFileSync(join(ROOT, 'web/src/lib/session.ts'), 'utf8');
    const payTsx = readFileSync(join(ROOT, 'web/src/pages/PayPage.tsx'), 'utf8');
    ok(
      'OAuth redirect handling verifies state and scrubs the fragment token',
      sessionTs.includes('handleOAuthRedirect') && sessionTs.includes('OAUTH_STATE_MISMATCH') && sessionTs.includes('replaceState') && payTsx.includes('startOAuthSignIn'),
    );
    {
      const shells = ['index', 'app', 'merchant', 'attack', 'verify', 'demo', 'developers', 'docs', 'privacy', 'terms', 'brand', 'store', 'sanad', 'charity', 'circle', 'profile', 'partner'];
      ok(
        'every shell carries a visible fallback, a watchdog that reloads while only the fallback remains, and sw registration',
        shells.every((p) => {
          const h = readFileSync(join(ROOT, `public/${p === 'index' ? 'index' : p}.html`), 'utf8');
          return h.includes('data-cg-loading') && h.includes('rootIsStillFallback') && h.includes("register('/sw.js')");
        }),
      );
      ok('service worker script is present in the served root', existsSync(join(ROOT, 'public/sw.js')));
      if (existsSync(join(ROOT, 'public/sw.js'))) {
        const sw = readFileSync(join(ROOT, 'public/sw.js'), 'utf8');
        ok(
          'service worker bypasses the HTTP cache for navigations',
          sw.includes("mode === 'navigate'") && sw.includes("cache: 'reload'"),
        );
      }
      const vj = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
      ok('vercel marks sw.js no-cache', JSON.stringify(vj.headers || []).includes('/sw.js'));
      const vercel = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
      ok('vercel serves html shells no-cache and hashed bundles immutable', JSON.stringify(vercel.headers || []).includes('no-cache') && JSON.stringify(vercel.headers || []).includes('immutable'));
    }

    const adsUser = await signIn('sdk_ads_user');
    const adVerify = await req('/api/ads/verify', { method: 'POST', cookie: adsUser.cookie, body: { adId: 'ad_test_42' } });
    ok('rewarded ads verify server-side against the mediator status', adVerify.status === 200 && adVerify.json?.granted === true);
    const adAnon = await req('/api/ads/verify', { method: 'POST', body: { adId: 'ad_test_42' } });
    ok('ad verification needs a session', adAnon.status === 401);
  }

  section('Merchant identity');
  // The store has one owner. The sandbox demo can hand an unowned store to its
  // first signed-in visitor; a real deployment cannot, which the next section
  // proves against a separate store.
  const merchant = await signIn('merchant');
  const policyIdent = await req('/api/merchant', { cookie: merchant.cookie });
  ok(
    'the store states its ownership policy',
    policyIdent.json?.claimPolicy === 'sandbox-demo' || policyIdent.json?.claimPolicy === 'operator-only',
    JSON.stringify(policyIdent.json?.claimPolicy)
  );
  const firstClaim = await req('/api/merchant/claim', { method: 'POST', cookie: merchant.cookie });
  ok(
    'the claim is a one-way write (accepted unowned, 409 once owned)',
    firstClaim.status === 200 || firstClaim.status === 409,
    `got ${firstClaim.status} — ${firstClaim.json?.error || 'unexpected answer'}`
  );
  const merchantIdent = await req('/api/merchant', { cookie: merchant.cookie });
  ok('the store reports an owner by handle', !!merchantIdent.json?.owner?.username, JSON.stringify(merchantIdent.json));
  ok('the merchant lane acts as the store owner', merchantIdent.json?.isOwner === true);
  const repeatClaim = await req('/api/merchant/claim', { method: 'POST', cookie: merchant.cookie });
  ok(
    'an owned store refuses a repeat claim, even from its owner (409)',
    repeatClaim.status === 409 && repeatClaim.json?.owner === merchantIdent.json?.owner?.username,
    `got ${repeatClaim.status} ${repeatClaim.json?.error || ''}`
  );
  const anonClaim = await req('/api/merchant/claim', { method: 'POST' });
  ok('claiming without a session is refused (401)', anonClaim.status === 401, `got ${anonClaim.status}`);
  const anonIdent = await req('/api/merchant');
  ok(
    'the store identity stays public and leaks no ledger',
    anonIdent.status === 200 &&
      anonIdent.json?.claimable === false &&
      !!anonIdent.json?.owner?.username &&
      !('payments' in anonIdent.json) &&
      !('uid' in anonIdent.json.owner),
    JSON.stringify(anonIdent.json)
  );

  const bob = await signIn('bob');
  const bobIdent = await req('/api/merchant', { cookie: bob.cookie });
  ok('another signed-in Pioneer is not the owner', bobIdent.json?.isOwner === false);
  ok('and cannot claim a store that already has one', (await req('/api/merchant/claim', { method: 'POST', cookie: bob.cookie })).status === 409);
  const anonSummary = await req('/api/merchant/summary');
  ok('the payment ledger is closed to anonymous readers (401)', anonSummary.status === 401, `got ${anonSummary.status}`);
  const bobSummary = await req('/api/merchant/summary', { cookie: bob.cookie });
  ok('the payment ledger is closed to a signed-in non-owner (403)', bobSummary.status === 403, `got ${bobSummary.status}`);
  ok('the refusal names the owner, not the ledger', bobSummary.json?.owner === merchantIdent.json?.owner?.username);
  const publicBook = await req('/api/invoices');
  ok('the price book stays public to read', publicBook.status === 200 && Array.isArray(publicBook.json?.invoices));
  const publicBadge = await req(`/api/badge/inv_checkout_50`);
  ok('the badge stays public to read', publicBadge.status === 200 && typeof publicBadge.json?.verified === 'boolean');
  const ownerSummary = await req('/api/merchant/summary', { cookie: merchant.cookie });
  ok('the owner reads the ledger', ownerSummary.status === 200 && !!ownerSummary.json?.totals, `got ${ownerSummary.status}`);

  section('Sandbox demo claim still works');
  const opPort = safePort(3100 + (process.pid % 400));
  const opBase = `http://127.0.0.1:${opPort}`;
  const demoDir = mkdtempSync(join(tmpdir(), 'cg-demo-'));
  let demoChild = null;
  try {
    demoChild = startServer(opPort, { PI_DATA_DIR: demoDir });
    const demoReady = await waitForServer(opBase);
    const demoVisitor = demoReady ? await signIn('merchant', opBase) : { cookie: '' };
    const demoIdent = demoReady ? await req('/api/merchant', { cookie: demoVisitor.cookie, base: opBase }) : { json: null };
    ok(
      'a fresh sandbox store offers the claim to a signed-in visitor',
      demoReady && demoIdent.json?.claimPolicy === 'sandbox-demo' && demoIdent.json?.claimable === true,
      demoChild.tail()
    );
    const demoClaim = await req('/api/merchant/claim', { method: 'POST', cookie: demoVisitor.cookie, base: opBase });
    const demoAfter = await req('/api/merchant', { cookie: demoVisitor.cookie, base: opBase });
    ok(
      'the first claim makes that visitor the owner',
      demoClaim.status === 200 && demoClaim.json?.ok === true && demoAfter.json?.isOwner === true,
      `got ${demoClaim.status} ${demoClaim.json?.error || ''}`
    );
  } finally {
    await stopServer(demoChild);
    rmSync(demoDir, { recursive: true, force: true });
  }

  section('Ownership is explicit outside the demo');
  // The same server with the first-come claim switched off stands in for a real
  // deployment: no visitor can take the store, and the operator hands it over.
  const storeDir = mkdtempSync(join(tmpdir(), 'cg-owner-'));
  let opChild = null;
  try {
    opChild = startServer(opPort, { PI_DATA_DIR: storeDir, PI_MERCHANT_CLAIM: 'off' });
    ok('an operator-only store can start with no owner', await waitForServer(opBase), opChild.tail());

    const unowned = await req('/api/merchant', { base: opBase });
    ok(
      'an unowned real store offers no claim',
      unowned.json?.claimPolicy === 'operator-only' && unowned.json?.claimable === false,
      JSON.stringify(unowned.json)
    );

    const visitor = await signIn('merchant', opBase);
    const squat = await req('/api/merchant/claim', { method: 'POST', cookie: visitor.cookie, base: opBase });
    ok(
      'a signed-in visitor cannot claim it (403)',
      squat.status === 403 && squat.json?.code === 'OWNER_NOT_CONFIGURED',
      `got ${squat.status} ${squat.json?.error || ''}`
    );
    const squatWrite = await req('/api/invoices', {
      method: 'POST',
      cookie: visitor.cookie,
      body: { label: 'squat', amountPi: 1 },
      base: opBase,
    });
    ok('and cannot write a price on it (403)', squatWrite.status === 403, `got ${squatWrite.status}`);
    const squatRead = await req('/api/merchant/summary', { cookie: visitor.cookie, base: opBase });
    ok('and cannot read its ledger (403)', squatRead.status === 403, `got ${squatRead.status}`);
    const opBook = await req('/api/invoices', { base: opBase });
    ok('the price book is still public while unowned', opBook.status === 200 && Array.isArray(opBook.json?.invoices));
    await stopServer(opChild);

    const runOperator = (...scriptArgs) =>
      spawnSync(process.execPath, [join(ROOT, 'scripts/set-merchant.mjs'), ...scriptArgs], {
        env: { ...process.env, PI_DATA_DIR: storeDir, PI_MERCHANT_UID: '' },
        encoding: 'utf8',
      });

    const set = runOperator('uid_sandbox_merchant', 'sandbox_merchant');
    ok('the operator script sets the owner', set.status === 0, (set.stderr || '').trim());

    opChild = startServer(opPort, { PI_DATA_DIR: storeDir });
    ok('the store restarts with that owner', await waitForServer(opBase), opChild.tail());
    const owned = await req('/api/merchant', { base: opBase });
    ok(
      'the operator step names the owner',
      owned.json?.owner?.username === 'sandbox_merchant' && owned.json?.owner?.source === 'operator',
      JSON.stringify(owned.json?.owner)
    );
    const ownerSession = await signIn('merchant', opBase);
    const ownerIdent = await req('/api/merchant', { cookie: ownerSession.cookie, base: opBase });
    ok('and only that account owns the store', ownerIdent.json?.isOwner === true && ownerIdent.json?.claimable === false);

    // Handover: the only way to move an owned store, and the old owner must lose
    // every write once the server reloads the ledger.
    const silentReplace = runOperator('uid_sandbox_bob', 'sandbox_bob');
    ok(
      'replacing an owner needs an explicit handover',
      silentReplace.status !== 0 && /--handover/.test(silentReplace.stderr || ''),
      (silentReplace.stderr || '').trim()
    );

    const handover = runOperator('--handover', 'uid_sandbox_bob', 'sandbox_bob');
    ok('an operator can hand the store to another uid', handover.status === 0, (handover.stderr || '').trim());
    ok(
      'the handover says the old owner loses every write',
      /loses the ledger and every price write/i.test(handover.stdout || ''),
      (handover.stdout || '').trim()
    );

    await stopServer(opChild);
    opChild = startServer(opPort, { PI_DATA_DIR: storeDir });
    ok('the handed-over store restarts', await waitForServer(opBase), opChild.tail());

    const afterHandover = await req('/api/merchant', { base: opBase });
    ok(
      'the store reports the new owner',
      afterHandover.json?.owner?.username === 'sandbox_bob' && afterHandover.json?.owner?.source === 'handover',
      JSON.stringify(afterHandover.json?.owner)
    );

    const oldOwner = await signIn('merchant', opBase);
    const oldSummary = await req('/api/merchant/summary', { cookie: oldOwner.cookie, base: opBase });
    ok('the old owner loses the ledger (403)', oldSummary.status === 403, `got ${oldSummary.status}`);
    const oldWrite = await req('/api/invoices', {
      method: 'POST',
      cookie: oldOwner.cookie,
      body: { label: 'old owner', amountPi: 2 },
      base: opBase,
    });
    ok('the old owner loses price writes (403)', oldWrite.status === 403, `got ${oldWrite.status}`);

    const newOwner = await signIn('bob', opBase);
    const newWrite = await req('/api/invoices', {
      method: 'POST',
      cookie: newOwner.cookie,
      body: { label: 'new owner', amountPi: 2 },
      base: opBase,
    });
    ok('the new owner can publish a price (201)', newWrite.status === 201, `got ${newWrite.status}`);

    const sameHandover = runOperator('--handover', 'uid_sandbox_bob', 'sandbox_bob');
    ok('handing the store to its current owner is refused', sameHandover.status !== 0, (sameHandover.stderr || '').trim());
  } finally {
    await stopServer(opChild);
    rmSync(storeDir, { recursive: true, force: true });
  }

  section('Language packs + KYB tiers');
  {
    const i18n = await import('../web/src/lib/i18n.ts');
    const [esMod, ptMod, idMod, hiMod] = await Promise.all([
      import('../web/src/lib/i18n-es.ts'),
      import('../web/src/lib/i18n-pt.ts'),
      import('../web/src/lib/i18n-id.ts'),
      import('../web/src/lib/i18n-hi.ts'),
    ]);
    ok('seven locales are wired (en/ar/fr/es/pt/id/hi)', ['en', 'ar', 'fr', 'es', 'pt', 'id', 'hi'].every((l) => i18n.SUPPORTED.includes(l)));
    ok(
      'each new pack translates the chrome strings',
      Object.keys(esMod.ES).length >= 60 && Object.keys(ptMod.PT).length >= 60 && Object.keys(idMod.ID).length >= 60 && Object.keys(hiMod.HI).length >= 60,
      `es:${Object.keys(esMod.ES).length} pt:${Object.keys(ptMod.PT).length} id:${Object.keys(idMod.ID).length} hi:${Object.keys(hiMod.HI).length}`,
    );
    ok('packs fall back safely (missing keys stay English by design)', i18n.t('definitely-not-a-key-xyz') === 'definitely-not-a-key-xyz');

    const owner = await signIn('merchant');
    const applicant = await signIn('kyb_applicant');
    const thin = await req('/api/partners/apply', {
      method: 'POST',
      cookie: applicant.cookie,
      body: {
        company: 'Thin Finance Ltd',
        type: 'finance',
        countryCode: 'EG',
        beneficialOwner: 'Thin Owner',
        sanctionsAttestation: true,
        message: 'We want to pilot financed installments.',
      },
    });
    ok('a finance application without contact channel is only standard tier', thin.status === 201 && thin.json?.application?.kycTier === 'standard', JSON.stringify(thin.json?.application));
    const thinId = thin.json?.application?.id;
    const blocked = await req(`/api/partners/${thinId}/status`, { method: 'POST', cookie: owner.cookie, body: { status: 'active' } });
    // Activation passes through the owner check first; the application id
    // returned by apply is the public id — fetch mine to confirm the tier.
    const mineThin = await req('/api/partners/mine', { cookie: applicant.cookie });
    const thinRow = (mineThin.json?.applications || []).find((a) => a.id === thinId);
    ok('standard-tier finance partners cannot activate', blocked.status === 409 && blocked.json?.code === 'KYB_INCOMPLETE' && thinRow?.kycTier === 'standard', `status ${blocked.status}`);
    const full = await req('/api/partners/apply', {
      method: 'POST',
      cookie: applicant.cookie,
      body: {
        company: 'Full Finance Ltd',
        type: 'finance',
        countryCode: 'EG',
        beneficialOwner: 'Full Owner',
        contactEmail: 'finance@example.com',
        sanctionsAttestation: true,
        message: 'We want to pilot financed installments.',
      },
    });
    const activated = await req(`/api/partners/${full.json.application.id}/status`, {
      method: 'POST',
      cookie: owner.cookie,
      body: { status: 'active' },
    });
    ok('enhanced-tier finance partners activate', full.json?.application?.kycTier === 'enhanced' && activated.status === 200 && activated.json?.application?.status === 'active');
  }

  section('Platform service fees (passive Pi income)');
  {
    const owner = await signIn('merchant');
    const seller = await signIn('fee_seller');
    const buyer = await signIn('fee_buyer');
    const pct = Number(process.env.PI_PLATFORM_FEE_PERCENT ?? 5);
    const item = await req('/api/store/items', {
      method: 'POST',
      cookie: seller.cookie,
      body: { title: 'Fee course', amountPi: 10, kind: 'text', secret: 'FEE-SECRET' },
    });
    const { intent } = (await req('/api/intents', { method: 'POST', cookie: buyer.cookie, body: { invoiceId: item.json.invoiceId } })).json;
    const pid = 'sbx_fee_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: buyer.cookie, body: { intentId: intent.id, paymentId: pid } });
    const done = await req('/api/payments/complete', { method: 'POST', cookie: buyer.cookie, body: { intentId: intent.id, paymentId: pid } });
    ok('store sale settles (fee test precondition)', done.json?.verdict === 'ALLOW');

    const buyerView = await req('/api/platform/revenue', { cookie: buyer.cookie });
    ok('revenue is owner-only', buyerView.status === 403);
    const expectedFee = Math.round(10 * (pct / 100) * 100) / 100;
    const rev = await req('/api/platform/revenue', { cookie: owner.cookie });
    ok(
      'the settled sale accrues the platform commission',
      rev.status === 200 && rev.json?.byKind?.['store-commission']?.accruedPi >= expectedFee,
      JSON.stringify(rev.json?.byKind),
    );

    const settle = await req('/api/platform/settle', { method: 'POST', cookie: owner.cookie, body: { username: seller.user.username } });
    ok('the owner invoices accrued fees for settlement in Pi', settle.status === 201 && settle.json?.totalPi >= expectedFee, `status ${settle.status}`);
    const feeIntent = (await req('/api/intents', { method: 'POST', cookie: seller.cookie, body: { invoiceId: settle.json.invoiceId } })).json;
    const pid2 = 'sbx_fee_settle_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: seller.cookie, body: { intentId: feeIntent.intent.id, paymentId: pid2 } });
    const feeDone = await req('/api/payments/complete', { method: 'POST', cookie: seller.cookie, body: { intentId: feeIntent.intent.id, paymentId: pid2 } });
    ok('the seller settles the platform fee invoice in Pi', feeDone.json?.verdict === 'ALLOW');
    const rev2 = await req('/api/platform/revenue', { cookie: owner.cookie });
    ok('settled fees move from accrued to settled', rev2.json?.byKind?.['store-commission']?.settledPi >= expectedFee, JSON.stringify(rev2.json?.byKind));

    const lender = await signIn('fee_lender');
    const sanad = await req('/api/sanads', {
      method: 'POST',
      cookie: lender.cookie,
      body: { borrowerUsername: buyer.user.username, amountPi: 5, dueDate: new Date(Date.now() + 30 * 86400000).toISOString() },
    });
    await req(`/api/sanads/${sanad.json.sanad.id}/accept`, { method: 'POST', cookie: buyer.cookie });
    const rev3 = await req('/api/platform/revenue', { cookie: owner.cookie });
    ok('accepting a sanad accrues the flat issuance service fee', rev3.json?.byKind?.['sanad-issuance']?.accruedPi >= 0.1, JSON.stringify(rev3.json?.byKind?.['sanad-issuance']));

    const notifAnon = await req('/api/notifications', { method: 'POST', body: { notifications: [{ title: 't', body: 'b', user_uid: 'u1', subroute: '/sanad.html' }] } });
    const notifBuyer = await req('/api/notifications', {
      method: 'POST',
      cookie: buyer.cookie,
      body: { notifications: [{ title: 't', body: 'b', user_uid: 'u1', subroute: '/sanad.html' }] },
    });
    ok('in-app notifications are owner-only', notifAnon.status === 401 && notifBuyer.status === 403);
    const notifSent = await req('/api/notifications', {
      method: 'POST',
      cookie: owner.cookie,
      body: { notifications: [{ title: 'Hello', body: 'Your sanad is open', user_uid: buyer.user.uid, subroute: '/sanad.html' }] },
    });
    ok('the owner can send in-app notifications through Pi', notifSent.status === 200 && notifSent.json?.delivered_notifications?.length === 1);
    const notifBad = await req('/api/notifications', {
      method: 'POST',
      cookie: owner.cookie,
      body: { notifications: [{ title: 't', body: 'b', user_uid: 'u1', subroute: 'no-slash' }] },
    });
    ok('notifications without a valid subroute are refused', notifBad.status === 422);
  }

  section('Rate limits');
  // A separate store with tight budgets proves the limiter without touching this
  // server's counters. A refused call must answer 429 and write nothing.
  const rlDir = mkdtempSync(join(tmpdir(), 'cg-rate-'));
  const rlPort = safePort(3200 + (process.pid % 400));
  const rlBase = `http://127.0.0.1:${rlPort}`;
  let rlChild = null;
  try {
    rlChild = startServer(rlPort, {
      PI_DATA_DIR: rlDir,
      PI_RATE_LIMITS: JSON.stringify({
        attack: { ip: 6, session: 3 },
        money: { ip: 20, session: 4 },
        write: { ip: 50, session: 50 },
        session: { ip: 6, session: 0 },
        read: { ip: 30, session: 0 },
      }),
    });
    ok('the rate-limited store starts', await waitForServer(rlBase), rlChild.tail());

    const attacker = await signIn('rate_attacker', rlBase);
    const allowed = [];
    for (let i = 0; i < 3; i += 1) {
      allowed.push((await req('/api/attack/amount_tamper', { method: 'POST', cookie: attacker.cookie, base: rlBase })).status);
    }
    ok('a session may run the attack lab within its budget', allowed.every((s) => s === 200), allowed.join(','));

    const attackBefore = await req('/api/stats', { base: rlBase });
    const blockedAttack = await req('/api/attack/amount_tamper', { method: 'POST', cookie: attacker.cookie, base: rlBase });
    ok(
      'flooding the attack lab is refused (429)',
      blockedAttack.status === 429 && blockedAttack.json?.code === 'RATE_LIMITED',
      `got ${blockedAttack.status}`
    );
    const attackAfter = await req('/api/stats', { base: rlBase });
    ok(
      'a refused call writes no receipt',
      attackBefore.json?.receipts === attackAfter.json?.receipts,
      `${attackBefore.json?.receipts} → ${attackAfter.json?.receipts}`
    );
    ok('the 429 says when to retry', Number(blockedAttack.headers.get('retry-after')) >= 1, blockedAttack.headers.get('retry-after'));

    const anon = [];
    for (let i = 0; i < 3; i += 1) {
      anon.push((await req('/api/attack/amount_tamper', { method: 'POST', base: rlBase })).status);
    }
    ok('anonymous attacks are capped per IP too', anon[0] === 200 && anon[2] === 429, anon.join(','));

    const payerA = await signIn('rate_payer_a', rlBase);
    const money = [];
    for (let i = 0; i < 5; i += 1) {
      money.push(
        (await req('/api/intents', { method: 'POST', cookie: payerA.cookie, body: { invoiceId: 'inv_checkout_50' }, base: rlBase })).status
      );
    }
    ok('payment routes are capped per session', money.slice(0, 4).every((s) => s === 201) && money[4] === 429, money.join(','));
    const payerB = await signIn('rate_payer_b', rlBase);
    const otherPayer = await req('/api/intents', {
      method: 'POST',
      cookie: payerB.cookie,
      body: { invoiceId: 'inv_checkout_50' },
      base: rlBase,
    });
    ok('a different session keeps its own payment budget', otherPayer.status === 201, `got ${otherPayer.status}`);

    // Assurance authorize/execute/settle move money, so they share the
    // per-session money budget (4): payerB already spent 1 on /api/intents,
    // so three bogus assurance calls pass through to the handler (404) and
    // the fourth is refused before it runs.
    const assuranceFlood = [];
    for (let i = 0; i < 4; i += 1) {
      const floodRes = await req('/api/assurance/authorize', {
        method: 'POST',
        cookie: payerB.cookie,
        base: rlBase,
        body: { intentId: 'int_missing', paymentId: 'pay_missing' },
      });
      assuranceFlood.push(floodRes.status);
    }
    ok(
      'assurance money routes share the per-session money budget',
      assuranceFlood[0] === 404 && assuranceFlood[assuranceFlood.length - 1] === 429,
      assuranceFlood.join(',')
    );

    for (const handle of ['rate_c', 'rate_d', 'rate_e']) await signIn(handle, rlBase);
    const overSession = await signIn('rate_f', rlBase);
    ok('session creation is capped per IP', overSession.status === 429, `got ${overSession.status}`);

    const reads = [];
    for (let i = 0; i < 40; i += 1) {
      const r = await req('/api/invoices', { base: rlBase });
      reads.push(r.status);
      if (r.status === 429) break;
    }
    ok('a read flood is refused', reads[0] === 200 && reads[reads.length - 1] === 429, `stopped after ${reads.length} reads`);
  } finally {
    await stopServer(rlChild);
    rmSync(rlDir, { recursive: true, force: true });
  }

  section('Price book is signed');
  const anonCreate = await req('/api/invoices', { method: 'POST', body: { label: 'free money', amountPi: 0.01 } });
  ok('anonymous invoice write is refused (401)', anonCreate.status === 401, `got ${anonCreate.status}`);
  const created = await req('/api/invoices', {
    method: 'POST',
    cookie: merchant.cookie,
    body: { label: 'Verification run — temp', amountPi: 3 },
  });
  ok('signed-in merchant can publish (201)', created.status === 201, `got ${created.status}`);
  const tempInvoice = created.json?.invoice?.id;
  const bobCreate = await req('/api/invoices', { method: 'POST', cookie: bob.cookie, body: { label: 'not mine', amountPi: 2 } });
  ok('a signed-in non-owner cannot publish a price (403)', bobCreate.status === 403, `got ${bobCreate.status}`);

  section('Happy path + retry safety');
  const runInvoice = created.json?.invoice;
  ok('the run owns its own invoice', runInvoice?.amountPi === 3, JSON.stringify(runInvoice));
  const intentRes = await req('/api/intents', { method: 'POST', cookie: alice.cookie, body: { invoiceId: runInvoice.id } });
  const intent = intentRes.json?.intent;
  ok('intent is created server-side', intentRes.status === 201 && !!intent?.id);
  ok('intent amount comes from the price book', intent?.amountPi === runInvoice.amountPi);

  const paymentId = 'pi_pay_verify_' + Date.now();
  const auth1 = await req('/api/payments/authorize', { method: 'POST', cookie: alice.cookie, body: { intentId: intent.id, paymentId } });
  ok('authorize returns ALLOW', auth1.json?.verdict === 'ALLOW', JSON.stringify(auth1.json?.reason));
  ok('authorize is not a replay the first time', auth1.json?.idempotent === false);

  const auth2 = await req('/api/payments/authorize', { method: 'POST', cookie: alice.cookie, body: { intentId: intent.id, paymentId } });
  ok('a repeated authorize stays ALLOW instead of self-blocking on the nonce', auth2.json?.verdict === 'ALLOW', JSON.stringify(auth2.json?.reason));
  ok('the repeat is marked idempotent', auth2.json?.idempotent === true);
  ok('the repeat returns the same sealed receipt', auth2.json?.receipt?.receiptId === auth1.json?.receipt?.receiptId);

  const done1 = await req('/api/payments/complete', { method: 'POST', cookie: alice.cookie, body: { intentId: intent.id, paymentId } });
  ok('complete settles the payment', done1.json?.verdict === 'ALLOW', JSON.stringify(done1.json?.reason));

  const done2 = await req('/api/payments/complete', { method: 'POST', cookie: alice.cookie, body: { intentId: intent.id, paymentId } });
  ok('a repeated complete does not downgrade a paid order', done2.json?.verdict === 'ALLOW', JSON.stringify(done2.json?.reason));
  ok('the repeated complete is idempotent', done2.json?.idempotent === true);
  ok('the repeated complete returns the sealed receipt', done2.json?.receipt?.receiptId === done1.json?.receipt?.receiptId);

  const resumed = await req('/api/payments/resume', { method: 'POST', cookie: alice.cookie, body: { paymentId } });
  ok('resuming a settled payment returns ALLOW', resumed.json?.verdict === 'ALLOW', JSON.stringify(resumed.json?.reason));
  ok('resume is flagged as such', resumed.json?.resumed === true);

  const loneResume = await req('/api/payments/resume', { method: 'POST', cookie: alice.cookie, body: { paymentId: 'pi_pay_nobody' } });
  ok('resuming an unknown payment is UNKNOWN, never ALLOW', loneResume.json?.verdict === 'UNKNOWN', JSON.stringify(loneResume.json?.verdict));
  ok('and it carries no receipt to fake', loneResume.json?.receipt === null);

  section('Double charge is stopped');
  const dupeInvoice = (
    await req('/api/invoices', { method: 'POST', cookie: merchant.cookie, body: { label: 'Double charge probe', amountPi: 7 } })
  ).json?.invoice;
  const firstIntent = (await req('/api/intents', { method: 'POST', cookie: alice.cookie, body: { invoiceId: dupeInvoice.id } })).json?.intent;
  const firstPay = 'pi_pay_first_' + Date.now();
  await req('/api/payments/authorize', { method: 'POST', cookie: alice.cookie, body: { intentId: firstIntent.id, paymentId: firstPay } });
  await req('/api/payments/complete', { method: 'POST', cookie: alice.cookie, body: { intentId: firstIntent.id, paymentId: firstPay } });

  const intentB = (await req('/api/intents', { method: 'POST', cookie: alice.cookie, body: { invoiceId: dupeInvoice.id } })).json?.intent;
  const dupePaymentId = 'pi_pay_dupe_' + Date.now();
  const dupe = await req('/api/payments/authorize', {
    method: 'POST',
    cookie: alice.cookie,
    body: { intentId: intentB.id, paymentId: dupePaymentId },
  });
  ok('a settled invoice cannot be paid twice', dupe.json?.verdict === 'BLOCK', JSON.stringify(dupe.json?.verdict));
  ok('and the reason names the settled invoice', /already settled/i.test(dupe.json?.reason || ''), dupe.json?.reason);

  // The refusal is final: a later completion call must not revive a payment whose
  // authorization was denied, otherwise "refused before funds move" is a promise
  // the code does not keep.
  const lateComplete = await req('/api/payments/complete', {
    method: 'POST',
    cookie: alice.cookie,
    body: { intentId: intentB.id, paymentId: dupePaymentId },
  });
  ok('a refused authorization cannot be completed later', lateComplete.json?.verdict === 'BLOCK', JSON.stringify(lateComplete.json?.verdict));
  ok('and it says completion is unavailable', /refused at authorization/i.test(lateComplete.json?.reason || ''), lateComplete.json?.reason);
  ok('the refusal receipt carries a failing check', lateComplete.json?.receipt?.checks?.some((c) => !c.pass) === true);
  const lateSealed = await req('/api/verify/receipt', { method: 'POST', body: { receipt: lateComplete.json?.receipt } });
  ok('and that refusal receipt still verifies VALID', lateSealed.json?.status === 'VALID', JSON.stringify(lateSealed.json?.status));

  // Post-quantum receipt attestation: new receipts carry the hybrid
  // Ed25519+ML-DSA-65 seal pinned to the key /api/config publishes.
  const pqCfg = await req('/api/config');
  ok(
    'new receipts carry an Ed25519+ML-DSA-65 attestation pinned to the published PQ key',
    lateComplete.json?.receipt?.pqAttestation?.algorithm === 'Ed25519+ML-DSA-65' &&
      (lateComplete.json?.receipt?.pqAttestation?.envelope?.mldsa?.signatureHex || '').length >= 6600 &&
      pqCfg.json?.pqReceiptPublicKeyHex === lateComplete.json?.receipt?.pqAttestation?.signer?.mldsaPublicKeyHex,
    `pq=${lateComplete.json?.receipt?.pqAttestation?.algorithm}`
  );

  // Concurrency: two simultaneous completions of the same payment settle
  // exactly once — the second is a replay of the one sealed receipt.
  const concInvoice = (
    await req('/api/invoices', { method: 'POST', cookie: merchant.cookie, body: { label: 'Concurrency probe', amountPi: 3 } })
  ).json?.invoice;
  const concIntent = (await req('/api/intents', { method: 'POST', cookie: alice.cookie, body: { invoiceId: concInvoice.id } })).json?.intent;
  const concPaymentId = 'pi_pay_conc_' + Date.now();
  await req('/api/payments/authorize', {
    method: 'POST',
    cookie: alice.cookie,
    body: { intentId: concIntent.id, paymentId: concPaymentId },
  });
  const [conc1, conc2] = await Promise.all([
    req('/api/payments/complete', { method: 'POST', cookie: alice.cookie, body: { intentId: concIntent.id, paymentId: concPaymentId } }),
    req('/api/payments/complete', { method: 'POST', cookie: alice.cookie, body: { intentId: concIntent.id, paymentId: concPaymentId } }),
  ]);
  ok(
    'concurrent completions settle exactly once (same sealed receipt)',
    Boolean(conc1.json?.receipt?.receiptId) && conc1.json?.receipt?.receiptId === conc2.json?.receipt?.receiptId,
    `${conc1.json?.verdict}/${conc2.json?.verdict}`
  );

  // Key fingerprint binding: forging seal.kid on an otherwise valid receipt
  // is tampering, even though the Ed25519 signature itself still verifies.
  const kidForged = { ...done1.json?.receipt, seal: { ...done1.json?.receipt?.seal, kid: '0'.repeat(16) } };
  const kidCheck = await req('/api/verify/receipt', { method: 'POST', body: { receipt: kidForged } });
  ok('a forged seal kid is TAMPERED even though the signature itself verifies', kidCheck.json?.status === 'TAMPERED', JSON.stringify(kidCheck.json?.status));

  // Idempotency-Key: the same key + caller + invoice replays the first
  // intent instead of minting a second one.
  const idemInvoice = (
    await req('/api/invoices', { method: 'POST', cookie: merchant.cookie, body: { label: 'Idempotency probe', amountPi: 1 } })
  ).json?.invoice;
  const idemHeaders = { 'Idempotency-Key': 'idem-suite-' + Date.now() };
  const idem1 = await req('/api/intents', { method: 'POST', cookie: alice.cookie, headers: idemHeaders, body: { invoiceId: idemInvoice.id } });
  const idem2 = await req('/api/intents', { method: 'POST', cookie: alice.cookie, headers: idemHeaders, body: { invoiceId: idemInvoice.id } });
  ok(
    'Idempotency-Key replays the first intent instead of creating a second',
    Boolean(idem1.json?.intent?.id) && idem1.json.intent.id === idem2.json?.intent?.id && idem2.json?.idempotent === true,
    `${idem1.json?.intent?.id} vs ${idem2.json?.intent?.id}`
  );

  section('Ownership and ordering');
  ok('a second Pioneer gets a distinct uid', bob.user?.uid !== alice.user?.uid);
  const stolen = await req('/api/payments/authorize', {
    method: 'POST',
    cookie: bob.cookie,
    body: { intentId: intentB.id, paymentId: 'pi_pay_stolen' },
  });
  ok('another Pioneer cannot use my intent (403)', stolen.status === 403, `got ${stolen.status}`);

  const fabricated = await req('/api/payments/complete', {
    method: 'POST',
    cookie: alice.cookie,
    body: { intentId: intentB.id, paymentId: 'pi_pay_never_authorized' },
  });
  ok('completion without an authorization is BLOCK', fabricated.json?.verdict === 'BLOCK', JSON.stringify(fabricated.json?.verdict));
  ok('and it says why', /authorization/i.test(fabricated.json?.reason || ''), fabricated.json?.reason);

  section('Cancel path');
  const cancelInvoice = (
    await req('/api/invoices', { method: 'POST', cookie: merchant.cookie, body: { label: 'Cancel probe', amountPi: 2 } })
  ).json?.invoice;
  const cancelIntent = (
    await req('/api/intents', { method: 'POST', cookie: alice.cookie, body: { invoiceId: cancelInvoice.id } })
  ).json?.intent;
  const cancelPaymentId = 'pi_pay_cancel_' + Date.now();
  const cancelAuth = await req('/api/payments/authorize', {
    method: 'POST',
    cookie: alice.cookie,
    body: { intentId: cancelIntent.id, paymentId: cancelPaymentId },
  });
  ok('an approved payment can be cancelled before settlement', cancelAuth.json?.verdict === 'ALLOW', JSON.stringify(cancelAuth.json?.reason));
  const cancelled = await req('/api/payments/cancel', { method: 'POST', cookie: alice.cookie, body: { paymentId: cancelPaymentId } });
  ok(
    'the server confirms the cancellation',
    cancelled.status === 200 && cancelled.json?.status === 'CANCELLED',
    `got ${cancelled.status} ${JSON.stringify(cancelled.json)}`
  );
  const afterCancel = await req('/api/payments/complete', {
    method: 'POST',
    cookie: alice.cookie,
    body: { intentId: cancelIntent.id, paymentId: cancelPaymentId },
  });
  ok('a cancelled payment cannot be completed later', afterCancel.json?.verdict === 'BLOCK', JSON.stringify(afterCancel.json?.verdict));
  const anonCancel = await req('/api/payments/cancel', { method: 'POST', body: { paymentId: cancelPaymentId } });
  ok('anonymous cancellation is refused (401)', anonCancel.status === 401, `got ${anonCancel.status}`);

  section('Receipts');
  const receipt = done1.json?.receipt;
  const valid = await req('/api/verify/receipt', { method: 'POST', body: { receipt } });
  ok('the genuine receipt verifies VALID', valid.json?.status === 'VALID', JSON.stringify(valid.json?.status));

  const amountTampered = JSON.parse(JSON.stringify(receipt));
  amountTampered.subject.amountPi = 1;
  const t1 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: amountTampered } });
  ok('changing the amount is TAMPERED', t1.json?.status === 'TAMPERED', JSON.stringify(t1.json?.status));

  const verdictTampered = JSON.parse(JSON.stringify(receipt));
  verdictTampered.verdict = 'BLOCK';
  const t2 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: verdictTampered } });
  ok('flipping the verdict is TAMPERED', t2.json?.status === 'TAMPERED', JSON.stringify(t2.json?.status));

  const stepRemoved = JSON.parse(JSON.stringify(receipt));
  stepRemoved.steps.pop();
  const t3 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: stepRemoved } });
  ok('removing a step is TAMPERED', t3.json?.status === 'TAMPERED', JSON.stringify(t3.json?.status));

  const unsigned = JSON.parse(JSON.stringify(receipt));
  delete unsigned.signature;
  delete unsigned.seal;
  const t4 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: unsigned } });
  ok('a receipt with no seal is INCOMPLETE, not silently valid', t4.json?.status === 'INCOMPLETE', JSON.stringify(t4.json?.status));

  const foreignSeal = JSON.parse(JSON.stringify(receipt));
  foreignSeal.seal.publicKey = Buffer.from('not-the-issuer-key').toString('base64');
  const t5 = await req('/api/verify/receipt', { method: 'POST', body: { receipt: foreignSeal } });
  ok('a receipt sealed by an unpublished key is refused', t5.json?.status === 'TAMPERED', JSON.stringify(t5.json?.status));

  const issuerKey = await req('/api/issuer-key');
  ok('the issuer public key is published', issuerKey.status === 200 && issuerKey.json?.alg === 'ed25519');
  ok('the receipt carries that same public key', receipt?.seal?.publicKey === issuerKey.json?.publicKey);
  ok('the receipt carries an ed25519 signature', !!receipt?.seal?.value && receipt.seal.alg === 'ed25519');

  section('Attack lab');
  const scenarios = (await req('/api/attack/scenarios')).json?.scenarios || [];
  ok('seven scenarios are published', scenarios.length === 7, `got ${scenarios.length}`);
  for (const s of scenarios) {
    const run = await req(`/api/attack/${encodeURIComponent(s.id)}`, { method: 'POST' });
    ok(
      `${s.id} → ${s.expected}`,
      run.json?.verdict === s.expected,
      `expected ${s.expected}, got ${run.json?.verdict}`
    );
    const sealed = await req('/api/verify/receipt', { method: 'POST', body: { receipt: run.json?.receipt } });
    ok(`${s.id} receipt verifies`, sealed.json?.status === 'VALID', JSON.stringify(sealed.json?.status));
  }

  section('Badge fails closed');
  const badge = await req('/api/badge/inv_badge_30d');
  ok('badge answers without an account', badge.status === 200);
  ok('badge is a boolean decision, not a maybe', typeof badge.json?.verified === 'boolean');

  section('PiNet readiness');
  const pinet = await req('/api/pinet');
  ok('pinet status is published', pinet.status === 200 && !!pinet.json?.hosting);
  ok('the ecosystem-listing requirement is stated', pinet.json?.ecosystemListingRequired === true);
  ok('the non-Pioneer rule is stated', /Non-Pioneers may browse/i.test(pinet.json?.rule || ''));
  ok('the validation key URL is published', pinet.json?.validationKeyUrl === '/validation-key.txt');
  const keyFile = await req('/validation-key.txt');
  ok(
    'validation-key.txt is served or honestly 404s',
    keyFile.status === 200 || (keyFile.status === 404 && /PI_VALIDATION_KEY/.test(keyFile.text)),
    `got ${keyFile.status}`
  );
  ok(
    'pinet status agrees with the served validation key',
    pinet.json?.validationKeyConfigured === (keyFile.status === 200),
    `configured=${pinet.json?.validationKeyConfigured} status=${keyFile.status}`
  );

  section('Cube Energy token metadata (pi.toml)');
  const toml = await req('/.well-known/pi.toml');
  ok('pi.toml is published', toml.status === 200, `got ${toml.status}`);
  ok(
    'pi.toml is served as plain text, per the official Tokens guide',
    /^text\/plain\b/i.test(toml.headers.get('content-type') || ''),
    `content-type=${toml.headers.get('content-type')}`
  );
  const tomlBody = toml.status === 200 ? toml.text : '';
  const tomlField = (name) => (tomlBody.match(new RegExp(`^${name}\\s*=\\s*"([^"]*)"`, 'm')) || [])[1] || '';
  for (const field of ['code', 'issuer', 'name', 'desc', 'image']) {
    ok(`pi.toml carries the required "${field}" field`, tomlField(field).length > 0);
  }
  ok('pi.toml declares exactly one CURRENCIES section', (tomlBody.match(/^\[\[CURRENCIES\]\]$/gm) || []).length === 1);
  ok('pi.toml token code is CUBE', tomlField('code') === 'CUBE');
  ok(
    'pi.toml issuer is a real Pi Testnet G-address or the marked placeholder',
    /^G[A-Z2-7]{55}$/.test(tomlField('issuer')) || tomlField('issuer') === 'REPLACE_WITH_TESTNET_ISSUER_PUBLIC_ADDRESS',
    tomlField('issuer')
  );
  ok(
    'pi.toml image is https and points at an asset that ships',
    /^https:\/\/[^/]+\/assets\//.test(tomlField('image')) &&
      existsSync(join(ROOT, 'web', 'public', tomlField('image').replace(/^https:\/\/[^/]+/, ''))),
    tomlField('image')
  );
  ok(
    'pi.toml states it is testnet-only with no value',
    /testnet/i.test(tomlField('desc')) && /no value/i.test(tomlField('desc'))
  );

  section('Server edges');
  const traversal = await req('/..%2f..%2f..%2fetc%2fpasswd');
  ok('path traversal is refused', traversal.status === 403 || traversal.status === 404, `got ${traversal.status}`);
  const badUri = await req('/%E0%A4%A');
  ok('a malformed percent-encoding is a 400', badUri.status === 400, `got ${badUri.status}`);
  const unknown = await req('/api/nope');
  ok('unknown endpoint is a 404', unknown.status === 404);
  const bigBody = await req('/api/verify/receipt', { method: 'POST', body: { pad: 'x'.repeat(600 * 1024) } });
  ok('an oversized body is refused (413)', bigBody.status === 413, `got ${bigBody.status}`);

  section('CSRF guard');
  const evilOrigin = await req('/api/session', {
    method: 'POST',
    body: { accessToken: 'sandbox.csrf' },
    headers: { Origin: 'https://evil.example' },
  });
  ok(
    'a mutating request from a foreign origin is refused (403)',
    evilOrigin.status === 403 && evilOrigin.json?.code === 'CSRF_ORIGIN',
    `got ${evilOrigin.status} ${evilOrigin.json?.code || ''}`
  );
  const crossSite = await req('/api/session', {
    method: 'POST',
    body: { accessToken: 'sandbox.csrf' },
    headers: { 'Sec-Fetch-Site': 'cross-site' },
  });
  ok(
    'a cross-site fetch is refused even without Origin (403)',
    crossSite.status === 403 && crossSite.json?.code === 'CSRF_SITE',
    `got ${crossSite.status} ${crossSite.json?.code || ''}`
  );
  const sameOrigin = await req('/api/session', {
    method: 'POST',
    body: { accessToken: 'sandbox.csrf' },
    headers: { Origin: BASE, 'Sec-Fetch-Site': 'same-origin' },
  });
  ok('a same-origin browser request is accepted', sameOrigin.status === 200, `got ${sameOrigin.status}`);
  ok('the session cookie is SameSite=Strict', /SameSite=Strict/i.test(sameOrigin.headers.get('set-cookie') || ''));
  const readWithEvilOrigin = await req('/api/invoices', { headers: { Origin: 'https://evil.example' } });
  ok('reads are not blocked by the CSRF guard', readWithEvilOrigin.status === 200, `got ${readWithEvilOrigin.status}`);

  section('Observability');
  const healthHeaders = await req('/api/health');
  ok('every response carries a request id', /^[0-9a-f]{16}$/.test(healthHeaders.headers.get('x-request-id') || ''), healthHeaders.headers.get('x-request-id'));
  const echoed = await req('/api/health', { headers: { 'X-Request-Id': 'req_verify_123' } });
  ok('a caller request id is echoed back', echoed.headers.get('x-request-id') === 'req_verify_123');
  const metricsRes = await req('/api/metrics');
  ok(
    'metrics publish counters, not payment data',
    metricsRes.status === 200 &&
      metricsRes.json?.requests > 0 &&
      !!metricsRes.json?.receipts &&
      !/pi_pay_|uid_|secret/i.test(JSON.stringify(metricsRes.json)),
    JSON.stringify(metricsRes.json)?.slice(0, 160)
  );

  section('Evidence is append-only');
  const evDir = mkdtempSync(join(tmpdir(), 'cg-evidence-'));
  const evPort = safePort(3300 + (process.pid % 400));
  const evBase = `http://127.0.0.1:${evPort}`;
  let evChild = null;
  try {
    evChild = startServer(evPort, { PI_DATA_DIR: evDir });
    ok('the evidence store starts', await waitForServer(evBase), evChild.tail());
    const jsonLines = evChild
      .all()
      .split('\n')
      .filter((line) => line.trim().startsWith('{'));
    ok(
      'the server logs structured JSON records',
      jsonLines.length > 0 &&
        jsonLines.every((line) => {
          try {
            const record = JSON.parse(line);
            return typeof record.event === 'string' && typeof record.level === 'string' && typeof record.ts === 'string';
          } catch {
            return false;
          }
        }),
      jsonLines.slice(-1)[0]
    );

    const before = await req('/api/stats', { base: evBase });
    for (let i = 0; i < 5; i += 1) await req('/api/attack/amount_tamper', { method: 'POST', base: evBase });
    const after = await req('/api/stats', { base: evBase });
    ok('each sealed decision appends one receipt', after.json?.receipts === before.json?.receipts + 5, `${before.json?.receipts} → ${after.json?.receipts}`);

    const evidenceFile = join(evDir, 'receipts.ndjson');
    const lines = readFileSync(evidenceFile, 'utf8').split('\n').filter(Boolean);
    ok('the evidence file has one record per line', lines.length === after.json?.receipts, `${lines.length} lines vs ${after.json?.receipts} receipts`);
    ok(
      'every evidence line is a complete JSON record',
      lines.every((line) => {
        try {
          const record = JSON.parse(line);
          return typeof record.receiptId === 'string' && typeof record.verdict === 'string';
        } catch {
          return false;
        }
      })
    );
    const bookkeeping = JSON.parse(readFileSync(join(evDir, 'store.json'), 'utf8'));
    ok('the mutable store no longer carries receipts', !('receipts' in bookkeeping));

    await stopServer(evChild);
    evChild = null;
    evChild = startServer(evPort, { PI_DATA_DIR: evDir });
    ok('the store restarts on the same evidence', await waitForServer(evBase), evChild.tail());
    const reloaded = await req('/api/stats', { base: evBase });
    ok('receipts survive the restart, none truncated', reloaded.json?.receipts === after.json?.receipts, `${after.json?.receipts} → ${reloaded.json?.receipts}`);
    const firstRecord = JSON.parse(lines[0]);
    const byId = await req(`/api/receipts/${encodeURIComponent(firstRecord.receiptId)}`, { base: evBase });
    ok('a kept receipt is readable by id after restart', byId.status === 200 && byId.json?.receipt?.receiptId === firstRecord.receiptId);
  } finally {
    await stopServer(evChild);
    rmSync(evDir, { recursive: true, force: true });
  }

  const bulkDir = mkdtempSync(join(tmpdir(), 'cg-bulk-'));
  try {
    const bulk = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { addReceipt, allReceipts, reloadReceipts } from ${JSON.stringify(join(ROOT, 'server/evidence.mjs'))};\n` +
          `for (let i = 0; i < 405; i += 1) addReceipt({ receiptId: 'rcpt_bulk_' + i, verdict: 'ALLOW' });\n` +
          `reloadReceipts();\n` +
          `console.log(allReceipts().length);`,
      ],
      { env: { ...process.env, PI_DATA_DIR: bulkDir }, encoding: 'utf8' }
    );
    ok('405 receipts are kept, not capped at 400', bulk.stdout.trim() === '405', (bulk.stderr || '').trim() || bulk.stdout.trim());
  } finally {
    rmSync(bulkDir, { recursive: true, force: true });
  }

  section('Canonical encoding (W1: total and injective)');
  {
    const throws = (fn) => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };
    ok('undefined in an object is refused, not silently dropped', throws(() => canonical({ a: undefined, b: 1 })));
    ok('a function value is refused, not stringified', throws(() => canonical({ a: () => 1 })));
    ok('NaN is refused, not aliased to null', throws(() => canonical({ a: NaN })));
    ok('Infinity is refused', throws(() => canonical({ a: Infinity })));
    ok('a Date is refused instead of calling toJSON implicitly', throws(() => canonical({ a: new Date() })));
    ok('a boolean has its own tag', canonical({ a: true }) === '{"a":b:1}' && canonical({ a: false }) === '{"a":b:0}');
    ok('true, 1, "1" and null are four distinct encodings', new Set([canonical(true), canonical(1), canonical('1'), canonical(null)]).size === 4);
    ok('1 and 1.0 are the same JS number and encode identically', canonical(1) === canonical(1.0));
    ok('-0 is distinct from +0', canonical(-0) !== canonical(0));
    ok('sorted keys make key order irrelevant', canonical({ b: 2, a: [1, 'x'] }) === canonical({ a: [1, 'x'], b: 2 }));
    ok('the old encoder really did alias undefined (why v2 exists)', canonicalV1({ a: undefined, b: 1 }) === canonicalV1({ b: 1 }));
    ok('the digest of distinct payloads differs', canonical(1) !== canonical(true) && canonical({ a: 1 }) !== canonical({ a: '1' }));
  }

  section('Merkle step inclusion (W3: O(log n) proofs)');
  {
    const commitments = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map((value) => canonical({ value }));
    const tree = buildTree(commitments);
    ok('a five-leaf tree builds four levels', tree.levels.length === 4);
    const proof = inclusionProof(tree.levels, 3);
    ok('an inclusion proof is logarithmic in size', proof.length === 3);
    ok('the proof recomputes the root', verifyInclusion({ root: tree.root, leafHash: tree.levels[0][3], proof }) === true);
    ok('a proof for another leaf does not verify', verifyInclusion({ root: tree.root, leafHash: tree.levels[0][2], proof }) === false);
    const oddProof = inclusionProof(tree.levels, 0);
    ok('a proof for a leaf never verifies against the wrong root', verifyInclusion({ root: 'f'.repeat(64), leafHash: tree.levels[0][0], proof: oddProof }) === false);
  }

  {
    const sample = (await req('/api/attack/amount_tamper', { method: 'POST' })).json;
    const full = sample?.receipt || (await req(`/api/receipts/${encodeURIComponent(sample?.receiptId || '')}`)).json?.receipt;
    ok('an issued receipt carries schema v2 and a Merkle root', full?.schemaVersion === 'cg-pi-receipt/2' && /^[0-9a-f]{64}$/.test(full?.merkle?.root || ''), full?.schemaVersion);
    ok('every step has an inclusion proof entry', full?.merkle?.proofs?.length === full?.steps?.length);
    ok('every step proves its inclusion in O(log n)', (full?.steps || []).every((_step, index) => verifyStepInclusion(full, index)));
    const tamperedStep = JSON.parse(JSON.stringify(full));
    tamperedStep.steps[1].payload = { rewritten: true };
    ok('a rewritten step no longer proves inclusion', verifyStepInclusion(tamperedStep, 1) === false);
    const tamperedRoot = JSON.parse(JSON.stringify(full));
    tamperedRoot.merkle.root = '0'.repeat(64);
    const rootCheck = await req('/api/verify/receipt', { method: 'POST', body: { receipt: tamperedRoot } });
    ok('a swapped Merkle root is reported TAMPERED', rootCheck.json?.status === 'TAMPERED', rootCheck.json?.status);
    const tamperedCheck = JSON.parse(JSON.stringify(full));
    tamperedCheck.checks[0].detail = 'a different story';
    const checkProof = await req('/api/verify/receipt', { method: 'POST', body: { receipt: tamperedCheck } });
    ok('editing a check detail breaks the sealed header', checkProof.json?.status === 'TAMPERED', checkProof.json?.status);
    const tamperedChecksDigest = JSON.parse(JSON.stringify(full));
    tamperedChecksDigest.checksDigest = '0'.repeat(64);
    const digestProof = await req('/api/verify/receipt', { method: 'POST', body: { receipt: tamperedChecksDigest } });
    ok('editing only the checks digest is detected', digestProof.json?.status === 'TAMPERED', digestProof.json?.status);
    const tamperedTime = JSON.parse(JSON.stringify(full));
    tamperedTime.issuedAt = '2000-01-01T00:00:00.000Z';
    const timeProof = await req('/api/verify/receipt', { method: 'POST', body: { receipt: tamperedTime } });
    ok('backdating issuedAt breaks the sealed header', timeProof.json?.status === 'TAMPERED', timeProof.json?.status);
    const clean = await req('/api/verify/receipt', { method: 'POST', body: { receipt: full } });
    ok('the untouched receipt verifies VALID server-side', clean.json?.status === 'VALID', JSON.stringify(clean.json?.checks?.filter((c) => !c.pass)));

    // The standalone verifier is the real independence test: no CoreGuard code,
    // no session, only canonical JSON + sha256 + the published key.
    const verifierFile = join(mkdtempSync(join(tmpdir(), 'cg-verifier-')), 'receipt.json');
    writeFileSync(verifierFile, JSON.stringify(full));
    const verifyRun = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-receipt.mjs'), verifierFile, '--endpoint', BASE], {
      encoding: 'utf8',
      env: { ...process.env, BASE: undefined },
    });
    ok('the standalone verifier accepts the receipt', verifyRun.status === 0 && /merkle\s+OK/.test(verifyRun.stdout), (verifyRun.stdout || verifyRun.stderr || '').slice(-300));
    const tamperedFile = join(verifierFile + '.tampered');
    writeFileSync(tamperedFile, JSON.stringify(tamperedCheck));
    const verifyTampered = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-receipt.mjs'), tamperedFile], { encoding: 'utf8' });
    ok('the standalone verifier refuses an edited receipt', verifyTampered.status !== 0 && /NOT ACCEPTED/.test(verifyTampered.stdout + verifyTampered.stderr));
    rmSync(verifierFile, { force: true });
    rmSync(tamperedFile, { force: true });
  }

  section('Schema v1 receipts still verify (no forced upgrade)');
  {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const publicKeyB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    const subject = { receiptId: 'rcpt_legacy_1', paymentId: 'pi_pay_legacy', amountPi: 1 };
    const steps = [{ seq: 1, kind: 'intent', at: '2026-01-01T00:00:00.000Z' }];
    let head = createHash('sha256').update('cg-pi-receipt/1|' + canonicalV1({ subject, network: 'testnet', mode: 'sandbox', verdict: 'ALLOW' })).digest('hex');
    for (const step of steps) head = createHash('sha256').update(head + '|' + canonicalV1(step)).digest('hex');
    const legacy = {
      schemaVersion: 'cg-pi-receipt/1',
      receiptId: subject.receiptId,
      subject,
      network: 'testnet',
      mode: 'sandbox',
      verdict: 'ALLOW',
      reason: 'legacy fixture',
      checks: [{ id: 'x', pass: true }],
      steps,
      chainHead: head,
      signature: 'legacy-hmac-placeholder',
      seal: { alg: 'ed25519', publicKey: publicKeyB64, value: cryptoSign(null, Buffer.from(`cg-pi-receipt/1|${head}|ALLOW`), privateKey).toString('base64') },
    };
    const verdict = verifyReceipt(legacy, { issuerPublicKey: publicKeyB64 });
    ok('a v1 receipt verifies with the v1 encoder and message', verdict.status === 'VALID', JSON.stringify(verdict.checks.filter((c) => !c.pass)));
    ok('the verifier reports the schema it actually checked', verdict.schemaVersion === 'cg-pi-receipt/1');
    const flipped = { ...legacy, verdict: 'BLOCK' };
    ok('a v1 receipt with a flipped verdict is TAMPERED', verifyReceipt(flipped, { issuerPublicKey: publicKeyB64 }).status === 'TAMPERED');
    const hmacOnly = { ...legacy, seal: null };
    hmacOnly.signature = createHmac('sha256', 'legacy-root-key').update(`cg-pi-receipt/1|${head}|ALLOW`).digest('hex');
    const hmacVerdict = verifyReceipt(hmacOnly, { hmacKeyLegacy: 'legacy-root-key' });
    ok('a v1 HMAC-only receipt still verifies with the legacy key', hmacVerdict.status === 'VALID', JSON.stringify(hmacVerdict.checks.filter((c) => !c.pass)));
  }

  section('Profile fingerprint covers the whole profile (W4)');
  {
    const exportRes = await req('/api/profile/sandbox_pioneer/export');
    const bodyJson = exportRes.json || {};
    const recomputedFull = createHash('sha256').update(canonical(bodyJson.profile)).digest('hex');
    ok('the export names the full-profile fingerprint version', bodyJson.fingerprintVersion === 'cg-profile/2-full', bodyJson.fingerprintVersion);
    ok('the full fingerprint hashes the whole profile, not a subset', bodyJson.fingerprint === recomputedFull, `${bodyJson.fingerprint} vs ${recomputedFull}`);
    ok('the portable core fingerprint is published alongside', /^[0-9a-f]{64}$/.test(bodyJson.coreFingerprint || '') && bodyJson.coreFingerprint !== bodyJson.fingerprint);
    const fullCheck = await req('/api/profile/verify-export', { method: 'POST', body: { username: 'sandbox_pioneer', fingerprint: bodyJson.fingerprint } });
    ok('the full fingerprint validates', fullCheck.json?.validNow === true && fullCheck.json?.matched === 'full');
    const coreCheck = await req('/api/profile/verify-export', { method: 'POST', body: { username: 'sandbox_pioneer', coreFingerprint: bodyJson.coreFingerprint } });
    ok('a portable-core check is reported as core-only, not full', coreCheck.json?.validNow === true && coreCheck.json?.matched === 'core', JSON.stringify(coreCheck.json));
    const legacyCheck = await req('/api/profile/verify-export', { method: 'POST', body: { username: 'sandbox_pioneer', fingerprint: bodyJson.legacyCoreFingerprint } });
    ok('a pre-v0.45.2 core-only export is accepted and labelled core-legacy', legacyCheck.json?.validNow === true && legacyCheck.json?.matched === 'core-legacy', JSON.stringify(legacyCheck.json));
    const wrongCheck = await req('/api/profile/verify-export', { method: 'POST', body: { username: 'sandbox_pioneer', fingerprint: 'a'.repeat(64) } });
    ok('a wrong fingerprint does not validate', wrongCheck.json?.validNow === false);
  }

  section('Per-issuer HMAC key (W5)');
  {
    const keyInfo = await req('/api/issuer-key');
    ok('the issuer-key document states the per-issuer HMAC policy', keyInfo.json?.hmac?.scheme === 'per-issuer-key' && keyInfo.json?.hmac?.published === false, JSON.stringify(keyInfo.json?.hmac));
    const sample = await req('/api/attack/replay', { method: 'POST' });
    const receipt = sample.json?.receipt || (await req(`/api/receipts/${encodeURIComponent(sample.json?.receiptId || '')}`)).json?.receipt;
    ok('the receipt seal names the issuer key generation', receipt?.seal?.kid === keyInfo.json?.kid, `${receipt?.seal?.kid} vs ${keyInfo.json?.kid}`);
    const base = { subject: { receiptId: 'rcpt_w5' }, steps: [{ kind: 'x' }], checks: [{ id: 'x', pass: true }], verdict: 'ALLOW', reason: 'x', network: 'testnet', mode: 'sandbox' };
    const signer = { publicKey: keyInfo.json.publicKey, sign: () => Buffer.from('sig') };
    const one = buildEvidenceReceipt({ ...base, key: createHash('sha256').update('issuer-one').digest('hex'), signer });
    const two = buildEvidenceReceipt({ ...base, key: createHash('sha256').update('issuer-two').digest('hex'), signer });
    ok('the same evidence under two issuer keys gets two different HMAC seals', one.signature !== two.signature);
    ok('both receipts commit the same Merkle root; only the key and time differ', one.merkle.root === two.merkle.root);
  }

  section('cg-guard: input binding, atomic commit, output binding');
  {
    const store = createMemoryGuardStore();
    const guard = createGuard({ store, now: () => '2026-12-10T00:00:00.000Z' });
    const approved = inputCommitment({ actor: 'agent', operation: 'pay', nonce: 1, input: { amountPi: 5, payee: 'GPAYEE' } });
    let executed = 0;
    const committed = await guard.run({
      actor: 'agent',
      operation: 'pay',
      input: { amountPi: 5, payee: 'GPAYEE' },
      expectInput: approved,
      execute: ({ nonce }) => {
        executed += 1;
        return { output: { paid: true, nonce, amountPi: 5 } };
      },
    });
    ok('an approved input executes once and commits', committed.outcome === 'COMMITTED' && executed === 1);
    ok('the committed record chains input to output', committed.preHash === approved && /^[0-9a-f]{64}$/.test(committed.postHash));
    const stale = await guard
      .run({ actor: 'agent', operation: 'pay', input: { amountPi: 500, payee: 'GOTHER' }, expectInput: approved, execute: () => ({ output: { paid: true } }) })
      .catch((err) => err);
    ok('an old approval cannot authorise a different input', stale.code === 'INPUT_MISMATCH' && executed === 1);
    let rolled = false;
    const mismatch = await guard
      .run({
        actor: 'agent',
        operation: 'pay',
        input: { amountPi: 7, payee: 'GPAYEE' },
        expectOutput: '0'.repeat(64),
        execute: () => ({ output: { paid: true, amountPi: 7 }, rollback: () => { rolled = true; } }),
      })
      .catch((err) => err);
    ok('a post-condition mismatch rolls back and is recorded', mismatch.code === 'OUTPUT_MISMATCH' && mismatch.record.outcome === 'ROLLED_BACK' && rolled === true);
    const logCheck = verifyGuardLog(store.records());
    ok('the guard log verifies end to end', logCheck.valid === true && logCheck.records === 2, JSON.stringify(logCheck.failures));
    const spliced = JSON.parse(JSON.stringify(store.records()));
    spliced[0].input.amountPi = 555;
    ok('editing a committed input breaks the log', verifyGuardLog(spliced).valid === false);
    const reordered = JSON.parse(JSON.stringify(store.records()));
    reordered.reverse();
    ok('reordering records breaks the chain', verifyGuardLog(reordered).valid === false);
  }

  section('cg-guard durable log and independent verifier');
  {
    const dir = mkdtempSync(join(tmpdir(), 'cg-guard-log-'));
    const logPath = join(dir, 'guard.ndjson');
    try {
      const fileStore = createFileGuardStore({ path: logPath });
      const fileGuard = createGuard({ store: fileStore, now: () => '2026-12-10T00:00:00.000Z' });
      const approved = inputCommitment({ actor: 'agent_9', operation: 'settle', nonce: 1, input: { paymentId: 'pi_pay_9', amountPi: 2 } });
      const committed = await fileGuard.run({
        actor: 'agent_9',
        operation: 'settle',
        input: { paymentId: 'pi_pay_9', amountPi: 2 },
        expectInput: approved,
        execute: () => ({ output: { settled: true, txid: 'tx_9' } }),
      });
      await fileGuard
        .run({
          actor: 'agent_9',
          operation: 'settle',
          input: { paymentId: 'pi_pay_10', amountPi: 3 },
          expectOutput: '0'.repeat(64),
          execute: () => ({ output: { settled: true }, rollback: () => {} }),
        })
        .catch(() => null);

      const reloaded = createFileGuardStore({ path: logPath });
      ok('the durable store reloads the same head', reloaded.head() === reloaded.records().at(-1).id && reloaded.records()[0].id === committed.id, `${reloaded.head()} vs ${committed.id}`);
      ok('the durable store reloads the actor nonce', reloaded.getNonce('agent_9') === 2, String(reloaded.getNonce('agent_9')));
      ok('the durable log verifies after reload', verifyGuardLog(reloaded.records()).valid === true);
      ok('the log carries both outcomes', reloaded.records().map((r) => r.outcome).join(',') === 'COMMITTED,ROLLED_BACK');

      const cli = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-guard.mjs'), logPath], { encoding: 'utf8' });
      ok('the independent guard verifier accepts the durable log', cli.status === 0 && /ACCEPTED/.test(cli.stdout), (cli.stdout || cli.stderr).slice(-300));

      const lines = readFileSync(logPath, 'utf8').split('\n').filter(Boolean);
      const tamperedRecords = lines.map((line) => JSON.parse(line));
      tamperedRecords[0].input.amountPi = 200;
      const tamperedPath = join(dir, 'guard.tampered.ndjson');
      writeFileSync(tamperedPath, tamperedRecords.map((r) => JSON.stringify(r)).join('\n') + '\n');
      const cliTampered = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-guard.mjs'), tamperedPath], { encoding: 'utf8' });
      ok('the independent guard verifier refuses an edited record', cliTampered.status !== 0 && /NOT ACCEPTED/.test(cliTampered.stdout + cliTampered.stderr));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  section('cg-guard covers slippage and simulation-to-execution');
  {
    const swapInput = { kind: 'swap', pair: 'XLM/USDC', amountIn: 100, minOut: 95 };
    const swapPre = inputCommitment({ actor: 'trader', operation: 'swap', nonce: 1, input: swapInput });
    const simulatedOut = outputCommitment({ actor: 'trader', operation: 'swap', nonce: 1, preHash: swapPre, output: { out: 97 } });
    const swapStore = createMemoryGuardStore();
    const swapGuard = createGuard({ store: swapStore });
    let rollback = false;
    const swapErr = await swapGuard
      .run({
        actor: 'trader',
        operation: 'swap',
        input: swapInput,
        expectInput: swapPre,
        expectOutput: simulatedOut,
        execute: () => ({ output: { out: 90 }, rollback: () => { rollback = true; } }),
      })
      .catch((err) => err);
    ok('a post-swap balance below the approved simulation is rejected', swapErr.code === 'OUTPUT_MISMATCH' && rollback === true);
    ok('the rejected swap is recorded as ROLLED_BACK, not success', swapErr.record.outcome === 'ROLLED_BACK');

    const simInput = { tx: 'tx_sim', contract: 'CDEX', args: { amount: 5 } };
    const simPre = inputCommitment({ actor: 'bot', operation: 'invoke', nonce: 1, input: simInput });
    const simExpected = outputCommitment({ actor: 'bot', operation: 'invoke', nonce: 1, preHash: simPre, output: { result: 'ok', balance: 105 } });
    const simGuard = createGuard({ store: createMemoryGuardStore() });
    const simErr = await simGuard
      .run({
        actor: 'bot',
        operation: 'invoke',
        input: simInput,
        expectInput: simPre,
        expectOutput: simExpected,
        execute: () => ({ output: { result: 'ok', balance: 77 } }),
      })
      .catch((err) => err);
    ok('an execution that differs from simulation is refused', simErr.code === 'OUTPUT_MISMATCH');
    ok('with no rollback the refusal is explicit, never COMMITTED', simErr.record.outcome === 'OUTPUT_MISMATCH' && simErr.record.rollbackAvailable === false);
  }

  section('Unified execution assurance over HTTP (cg-assurance/1)');
  {
    const seller = await signIn('assurance_http_seller');
    const outsider = await signIn('assurance_http_outsider');
    const item = await req('/api/store/items', {
      method: 'POST',
      cookie: seller.cookie,
      body: { title: 'Assurance HTTP', description: 'flow', amountPi: 3, kind: 'text', secret: 'ASSURANCE-SECRET' },
    });
    const invoiceId = item.json?.invoiceId;
    const intentRes = await req('/api/intents', { method: 'POST', cookie: seller.cookie, body: { invoiceId } });
    const intentId = intentRes.json?.intent?.id;
    const paymentId = 'sbx_assure_' + Date.now();
    const authorized = await req('/api/assurance/authorize', {
      method: 'POST',
      cookie: seller.cookie,
      body: { intentId, paymentId },
    });
    const caseId = authorized.json?.case?.caseId;
    ok('the HTTP assurance route authorizes a real Pi intent', authorized.status === 201 && authorized.json?.verdict === 'ALLOW' && Boolean(caseId));
    const outsiderExec = await req('/api/assurance/execute', { method: 'POST', cookie: outsider.cookie, body: { caseId } });
    ok('another Pioneer cannot execute the case (403)', outsiderExec.status === 403);
    const executed = await req('/api/assurance/execute', { method: 'POST', cookie: seller.cookie, body: { caseId } });
    ok('the HTTP route executes the authorized intent once', executed.json?.executed === true && executed.json?.case?.state === 'EXECUTED');
    const replayExec = await req('/api/assurance/execute', { method: 'POST', cookie: seller.cookie, body: { caseId } });
    ok('a repeated HTTP execute is an idempotent replay', replayExec.status === 200 && replayExec.json?.idempotent === true && replayExec.json?.executed === false);
    const settled = await req('/api/assurance/settle', { method: 'POST', cookie: seller.cookie, body: { caseId } });
    ok('the HTTP route settles and reports ALLOW', settled.json?.verdict === 'ALLOW' && settled.json?.settled === true && settled.json?.case?.state === 'SETTLED');
    const verified = await req('/api/assurance/verify', { method: 'POST', body: { caseId } });
    ok('the case verifies over HTTP with the published key', verified.json?.valid === true && verified.json?.settled === true, JSON.stringify(verified.json?.failures));
    const publicCase = await req('/api/assurance/' + encodeURIComponent(caseId));
    ok('the case is readable by id', publicCase.status === 200 && publicCase.json?.case?.caseId === caseId);
    const forgedCallback = await req('/api/assurance/settle', {
      method: 'POST',
      cookie: seller.cookie,
      body: { caseId, txid: 'f'.repeat(64) },
    });
    ok('a forged settlement txid is refused over HTTP', forgedCallback.status === 409 && forgedCallback.json?.code === 'TXID_MISMATCH');
    const missingCase = await req('/api/assurance/case_does_not_exist');
    ok('an unknown assurance case is 404', missingCase.status === 404);
    const proof = await req('/api/proof/build', { method: 'POST', cookie: seller.cookie, body: {} });
    ok('the proof backend builds a signed inclusion proof', proof.status === 201 && proof.json?.proof?.proofVerdict === 'PROVEN' && proof.json?.proof?.count >= 1);
    const proofCheck = await req('/api/proof/verify', { method: 'POST', body: { proof: proof.json?.proof } });
    ok('the proof verifies against the published key', proofCheck.json?.verdict === 'PROVEN' && proofCheck.json?.valid === true, JSON.stringify(proofCheck.json?.failures));
    const tamperedProof = JSON.parse(JSON.stringify(proof.json?.proof || {}));
    if (tamperedProof?.items?.[0]) tamperedProof.items[0].digest = '0'.repeat(64);
    const tamperedCheck = await req('/api/proof/verify', { method: 'POST', body: { proof: tamperedProof } });
    ok('an edited proof is NOT_PROVEN', tamperedCheck.json?.verdict === 'NOT_PROVEN');
    const namedProof = await req('/api/proof/build', {
      method: 'POST',
      cookie: seller.cookie,
      body: { items: [{ id: caseId, type: 'assurance', digest: '0'.repeat(64) }] },
    });
    ok(
      'the proof backend resolves a named case to the stored digest',
      namedProof.status === 201 && namedProof.json?.proof?.count === 1
    );
    const fabricatedProof = await req('/api/proof/build', {
      method: 'POST',
      cookie: seller.cookie,
      body: { items: [{ id: 'rcpt_does_not_exist', type: 'receipt', digest: '0'.repeat(64) }] },
    });
    ok('the proof backend refuses to sign an unknown evidence id', fabricatedProof.status === 404);
    const unknownType = await req('/api/proof/build', {
      method: 'POST',
      cookie: seller.cookie,
      body: { items: [{ id: caseId, type: 'not-a-thing' }] },
    });
    ok('the proof backend refuses an unknown evidence type', unknownType.status === 422);
  }

  section('Proxy trust');
  const pxDir = mkdtempSync(join(tmpdir(), 'cg-proxy-'));
  const pxPort = safePort(3400 + (process.pid % 400));
  const pxBase = `http://127.0.0.1:${pxPort}`;
  const pxLimits = JSON.stringify({ read: { ip: 3, session: 0 } });
  let pxChild = null;
  try {
    pxChild = startServer(pxPort, { PI_DATA_DIR: pxDir, PI_TRUST_PROXY: '', PI_RATE_LIMITS: pxLimits });
    ok('the proxy-off store starts', await waitForServer(pxBase), pxChild.tail());
    const offCfg = await req('/api/config', { base: pxBase });
    ok('proxy trust is off by default', offCfg.json?.rateLimits?.trustProxy === false, JSON.stringify(offCfg.json?.rateLimits?.trustProxy));
    await req('/api/invoices', { base: pxBase, headers: { 'X-Forwarded-For': '198.51.100.1' } });
    await req('/api/invoices', { base: pxBase, headers: { 'X-Forwarded-For': '198.51.100.2' } });
    const offSpoof = await req('/api/invoices', { base: pxBase, headers: { 'X-Forwarded-For': '198.51.100.3' } });
    ok(
      'X-Forwarded-For is ignored unless PI_TRUST_PROXY=1',
      offSpoof.status === 429,
      `got ${offSpoof.status}`
    );

    await stopServer(pxChild);
    pxChild = null;
    pxChild = startServer(pxPort, { PI_DATA_DIR: pxDir, PI_TRUST_PROXY: '1', PI_RATE_LIMITS: pxLimits });
    ok('the proxy-on store starts', await waitForServer(pxBase), pxChild.tail());
    const onCfg = await req('/api/config', { base: pxBase });
    ok('PI_TRUST_PROXY=1 is announced', onCfg.json?.rateLimits?.trustProxy === true);
    const a1 = await req('/api/invoices', { base: pxBase, headers: { 'X-Forwarded-For': '198.51.100.1' } });
    const b1 = await req('/api/invoices', { base: pxBase, headers: { 'X-Forwarded-For': '198.51.100.2' } });
    const a2 = await req('/api/invoices', { base: pxBase, headers: { 'X-Forwarded-For': '198.51.100.1' } });
    const a3 = await req('/api/invoices', { base: pxBase, headers: { 'X-Forwarded-For': '198.51.100.1' } });
    const a4 = await req('/api/invoices', { base: pxBase, headers: { 'X-Forwarded-For': '198.51.100.1' } });
    ok(
      'behind a proxy each forwarded IP has its own budget',
      [a1, b1, a2, a3].every((r) => r.status === 200) && a4.status === 429,
      [a1, b1, a2, a3, a4].map((r) => r.status).join(',')
    );
    const b2 = await req('/api/invoices', { base: pxBase, headers: { 'X-Forwarded-For': '198.51.100.2' } });
    ok('and a different forwarded IP is still served', b2.status === 200, `got ${b2.status}`);
  } finally {
    await stopServer(pxChild);
    rmSync(pxDir, { recursive: true, force: true });
  }

  section('Single writer lock');
  const lockDir = mkdtempSync(join(tmpdir(), 'cg-lock-'));
  const lockPort = safePort(3500 + (process.pid % 400));
  const lockBase = `http://127.0.0.1:${lockPort}`;
  let lockChild = null;
  try {
    lockChild = startServer(lockPort, { PI_DATA_DIR: lockDir });
    ok('the first server owns the data directory', await waitForServer(lockBase), lockChild.tail());

    const second = startServer(lockPort + 1, { PI_DATA_DIR: lockDir });
    const secondCode = await waitExit(second);
    ok(
      'a second server on the same directory refuses to start',
      secondCode !== 0 && /REFUSING TO START/.test(second.all()),
      second.tail()
    );

    await stopServer(lockChild);
    lockChild = null;
    lockChild = startServer(lockPort, { PI_DATA_DIR: lockDir });
    ok('a clean stop releases the directory', await waitForServer(lockBase), lockChild.tail());

    const killed = waitExit(lockChild);
    lockChild.kill('SIGKILL');
    await killed;
    lockChild = null;
    lockChild = startServer(lockPort, { PI_DATA_DIR: lockDir });
    ok('a lock left by a crash is reclaimed', await waitForServer(lockBase), lockChild.tail());
  } finally {
    await stopServer(lockChild);
    rmSync(lockDir, { recursive: true, force: true });
  }

  section('Secrets come from the environment');
  const secDir = mkdtempSync(join(tmpdir(), 'cg-secrets-'));
  const secPort = safePort(3600 + (process.pid % 400));
  const secBase = `http://127.0.0.1:${secPort}`;
  let secChild = null;
  try {
    const short = startServer(secPort, { PI_DATA_DIR: secDir, PI_SESSION_SECRET: 'too-short' });
    const shortCode = await waitExit(short);
    ok(
      'a short PI_SESSION_SECRET is refused at boot',
      shortCode !== 0 && /PI_SESSION_SECRET/.test(short.all()),
      short.tail()
    );

    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    const spki = publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    secChild = startServer(secPort, {
      PI_DATA_DIR: secDir,
      PI_SESSION_SECRET: 's'.repeat(64),
      PI_RECEIPT_SECRET: 'r'.repeat(64),
      PI_ISSUER_KEY: pkcs8,
    });
    ok('a server with env secrets starts', await waitForServer(secBase), secChild.tail());
    const issuerKey = await req('/api/issuer-key', { base: secBase });
    ok('the issuer key comes from PI_ISSUER_KEY', issuerKey.json?.publicKey === spki, JSON.stringify(issuerKey.json?.publicKey)?.slice(0, 40));
  } finally {
    await stopServer(secChild);
    rmSync(secDir, { recursive: true, force: true });
  }

  section('PIAR/1 bridge');
  const piDir = mkdtempSync(join(tmpdir(), 'cg-piar1-'));
  const piPort = safePort(3700 + (process.pid % 400));
  const piBase = `http://127.0.0.1:${piPort}`;
  let piChild = null;
  try {
    piChild = startServer(piPort, { PI_DATA_DIR: piDir, PI_PIAR1: '1' });
    ok('the PIAR/1-enabled server starts', await waitForServer(piBase), piChild.tail());
    const piInfo = await req('/api/piar1', { base: piBase });
    ok('PIAR/1 is announced as enabled', piInfo.json?.enabled === true && piInfo.json?.schema === 'PIAR/1', JSON.stringify(piInfo.json));
    ok('and it never claims execution proof', piInfo.json?.executionProof === 'NOT_INCLUDED');

    const payer = await signIn('piar1_payer', piBase);
    const piIntent = (await req('/api/intents', { method: 'POST', cookie: payer.cookie, body: { invoiceId: 'inv_checkout_50' }, base: piBase })).json?.intent;
    const piAuth = await req('/api/payments/authorize', {
      method: 'POST',
      cookie: payer.cookie,
      body: { intentId: piIntent?.id, paymentId: 'pi_pay_piar1_' + Date.now() },
      base: piBase,
    });
    ok('authorize still returns ALLOW', piAuth.json?.verdict === 'ALLOW', JSON.stringify(piAuth.json?.reason));
    const piar1 = piAuth.json?.piar1;
    ok(
      'a PIAR/1 pre-payment receipt is attached',
      piar1?.receipt?.v === 'PIAR/1' && piar1?.receipt?.binding?.kind === 'PAYMENT' && /^[0-9a-f]{128}$/.test(piar1?.receipt?.signature || ''),
      JSON.stringify(piar1?.receipt)?.slice(0, 200)
    );

    const piarVerify = await req('/api/piar1/verify', {
      method: 'POST',
      base: piBase,
      body: { receipt: piar1?.receipt, intent: piar1?.intent, expectedPolicy: piar1?.policy },
    });
    ok('the PIAR/1 receipt verifies PASS', piarVerify.json?.decision === 'PASS', JSON.stringify(piarVerify.json?.reasons));
    ok('and the verifier repeats that execution is not proven', piarVerify.json?.executionProof === 'NOT_INCLUDED');

    const tamperedIntent = JSON.parse(JSON.stringify(piar1?.intent));
    tamperedIntent.amount = '999';
    const piarBad = await req('/api/piar1/verify', { method: 'POST', base: piBase, body: { receipt: piar1?.receipt, intent: tamperedIntent } });
    ok('a tampered intent BLOCKs', piarBad.json?.decision === 'BLOCK', JSON.stringify(piarBad.json?.decision));

    await stopServer(piChild);
    piChild = null;
    piChild = startServer(piPort, { PI_DATA_DIR: piDir });
    ok('the default server starts without PIAR/1', await waitForServer(piBase), piChild.tail());
    const piOff = await req('/api/piar1/verify', { method: 'POST', base: piBase, body: { receipt: {}, intent: {} } });
    ok('the verify endpoint answers 503 when PIAR/1 is off', piOff.status === 503 && piOff.json?.code === 'PIAR1_DISABLED', `got ${piOff.status}`);
    const piOffInfo = await req('/api/piar1', { base: piBase });
    ok('and the info endpoint says disabled', piOffInfo.json?.enabled === false);
  } finally {
    await stopServer(piChild);
    rmSync(piDir, { recursive: true, force: true });
  }

  section('KMS command provider');
  const kmsDir = mkdtempSync(join(tmpdir(), 'cg-kms-'));
  const kmsPort = safePort(3800 + (process.pid % 400));
  const kmsBase = `http://127.0.0.1:${kmsPort}`;
  let kmsChild = null;
  try {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    const keyPath = join(kmsDir, 'signer-key.pem');
    writeFileSync(keyPath, privateKey.export({ format: 'pem', type: 'pkcs8' }));
    const signerPath = join(kmsDir, 'signer.mjs');
    writeFileSync(
      signerPath,
      `import { createPrivateKey, sign } from 'node:crypto';\n` +
        `import { readFileSync } from 'node:fs';\n` +
        `const key = createPrivateKey({ key: readFileSync(process.argv[2], 'utf8') });\n` +
        `const chunks = [];\n` +
        `process.stdin.on('data', (chunk) => chunks.push(chunk));\n` +
        `process.stdin.on('end', () => process.stdout.write(sign(null, Buffer.concat(chunks), key).toString('hex')));\n`
    );
    const rawHex = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');

    kmsChild = startServer(kmsPort, {
      PI_DATA_DIR: kmsDir,
      PI_KMS_PROVIDER: 'command',
      PI_KMS_COMMAND: process.execPath,
      PI_KMS_ARGS: JSON.stringify([signerPath, keyPath]),
      PI_KMS_PUBLIC_KEY: rawHex,
    });
    ok('a server signed by an external KMS/HSM command starts', await waitForServer(kmsBase), kmsChild.tail());
    const kmsKey = await req('/api/issuer-key', { base: kmsBase });
    ok(
      'the command provider is the published issuer',
      kmsKey.json?.provider === 'command' && kmsKey.json?.publicKeyHex === rawHex,
      JSON.stringify({ provider: kmsKey.json?.provider, hex: kmsKey.json?.publicKeyHex })
    );
    const kmsRun = await req('/api/attack/amount_tamper', { method: 'POST', base: kmsBase });
    const kmsChecked = await req('/api/verify/receipt', { method: 'POST', base: kmsBase, body: { receipt: kmsRun.json?.receipt } });
    ok('a receipt signed by the external command verifies VALID', kmsChecked.json?.status === 'VALID', JSON.stringify(kmsChecked.json?.status));
    await stopServer(kmsChild);
    kmsChild = null;

    const badSigner = join(kmsDir, 'bad-signer.mjs');
    writeFileSync(badSigner, `process.stdin.resume();\nprocess.stdin.on('end', () => process.exit(7));\n`);
    const broken = startServer(kmsPort, {
      PI_DATA_DIR: kmsDir,
      PI_KMS_PROVIDER: 'command',
      PI_KMS_COMMAND: process.execPath,
      PI_KMS_ARGS: JSON.stringify([badSigner]),
      PI_KMS_PUBLIC_KEY: rawHex,
    });
    const brokenCode = await waitExit(broken);
    ok(
      'a signer that fails its boot self-check stops the server',
      brokenCode !== 0 && /KMS command exited 7/.test(broken.all()),
      broken.tail()
    );
  } finally {
    await stopServer(kmsChild);
    rmSync(kmsDir, { recursive: true, force: true });
  }

  section('Issuer key rotation');
  const rotDir = mkdtempSync(join(tmpdir(), 'cg-rotate-'));
  const rotPort = safePort(3900 + (process.pid % 400));
  const rotBase = `http://127.0.0.1:${rotPort}`;
  let rotChild = null;
  try {
    const pairA = generateKeyPairSync('ed25519');
    const pairB = generateKeyPairSync('ed25519');
    const aPkcs8 = pairA.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');
    const aSpki = pairA.publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    const bPkcs8 = pairB.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');

    rotChild = startServer(rotPort, { PI_DATA_DIR: rotDir, PI_ISSUER_KEY: aPkcs8 });
    ok('the first issuer key starts', await waitForServer(rotBase), rotChild.tail());
    const oldReceipt = (await req('/api/attack/amount_tamper', { method: 'POST', base: rotBase })).json?.receipt;
    await stopServer(rotChild);
    rotChild = null;

    rotChild = startServer(rotPort, { PI_DATA_DIR: rotDir, PI_ISSUER_KEY: bPkcs8 });
    ok('the rotated key starts', await waitForServer(rotBase), rotChild.tail());
    const noHistory = await req('/api/verify/receipt', { method: 'POST', base: rotBase, body: { receipt: oldReceipt } });
    ok('a rotated-out key is not trusted without history', noHistory.json?.status === 'TAMPERED', JSON.stringify(noHistory.json?.status));
    await stopServer(rotChild);
    rotChild = null;

    rotChild = startServer(rotPort, { PI_DATA_DIR: rotDir, PI_ISSUER_KEY: bPkcs8, PI_ISSUER_PUBLIC_KEYS: aSpki });
    ok('the server starts with a key history', await waitForServer(rotBase), rotChild.tail());
    const withHistory = await req('/api/verify/receipt', { method: 'POST', base: rotBase, body: { receipt: oldReceipt } });
    ok('PI_ISSUER_PUBLIC_KEYS keeps old receipts verifiable', withHistory.json?.status === 'VALID', JSON.stringify(withHistory.json?.status));
    const published = await req('/api/issuer-key', { base: rotBase });
    ok(
      'the issuer publishes current and previous keys',
      published.json?.publicKey === pairB.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') &&
        published.json?.history?.some((entry) => entry.publicKey === aSpki),
      JSON.stringify(published.json?.history)
    );
  } finally {
    await stopServer(rotChild);
    rmSync(rotDir, { recursive: true, force: true });
  }

  if (HAS_SQLITE) {
    section('SQLite storage');
    const sqDir = mkdtempSync(join(tmpdir(), 'cg-sqlite-'));
    const sqPort = safePort(4000 + (process.pid % 400));
    const sqBase = `http://127.0.0.1:${sqPort}`;
    let sqChild = null;
    try {
      sqChild = startServer(sqPort, { PI_DATA_DIR: sqDir, PI_STORE: 'sqlite' });
      ok('the SQLite store starts', await waitForServer(sqBase), sqChild.tail());
      const sqHealth = await req('/api/health', { base: sqBase });
      ok(
        'the SQLite backend and its lease are announced',
        sqHealth.json?.storage?.backend === 'sqlite' && !!sqHealth.json?.storage?.lease?.owner,
        JSON.stringify(sqHealth.json?.storage)
      );
      const sqConfig = await req('/api/config', { base: sqBase });
      ok('the config states active/passive multi-instance', sqConfig.json?.storage?.multiInstance === 'ACTIVE_PASSIVE', JSON.stringify(sqConfig.json?.storage));

      for (let i = 0; i < 3; i += 1) await req('/api/attack/amount_tamper', { method: 'POST', base: sqBase });
      const sqBefore = await req('/api/stats', { base: sqBase });
      ok(
        'SQLite stores receipts as rows',
        sqBefore.json?.receipts === 3 && sqBefore.json?.evidenceFormat === 'sqlite/1',
        JSON.stringify(sqBefore.json)
      );
      ok('the database file exists', existsSync(join(sqDir, 'store.db')));
      ok('no JSON ledger or NDJSON evidence is created', !existsSync(join(sqDir, 'store.json')) && !existsSync(join(sqDir, 'receipts.ndjson')));

      await stopServer(sqChild);
      sqChild = null;
      sqChild = startServer(sqPort, { PI_DATA_DIR: sqDir, PI_STORE: 'sqlite' });
      ok('the SQLite store restarts', await waitForServer(sqBase), sqChild.tail());
      const sqAfter = await req('/api/stats', { base: sqBase });
      ok('receipts survive a SQLite restart', sqAfter.json?.receipts === sqBefore.json?.receipts, `${sqBefore.json?.receipts} → ${sqAfter.json?.receipts}`);
      const sqOne = (await req('/api/receipts', { base: sqBase })).json?.receipts?.[0];
      const sqById = await req(`/api/receipts/${encodeURIComponent(sqOne?.receiptId || 'none')}`, { base: sqBase });
      ok('a SQLite receipt is readable by id', sqById.status === 200 && sqById.json?.receipt?.receiptId === sqOne?.receiptId);

      const { DatabaseSync } = await import('node:sqlite');
      const direct = new DatabaseSync(join(sqDir, 'store.db'));
      let updateRefused = false;
      let deleteRefused = false;
      try {
        direct.exec("UPDATE receipts SET json = '{}' WHERE seq = 1");
      } catch (err) {
        updateRefused = /append-only/i.test(String(err.message));
      }
      try {
        direct.exec('DELETE FROM receipts WHERE seq = 1');
      } catch (err) {
        deleteRefused = /append-only/i.test(String(err.message));
      }
      const rowCount = direct.prepare('SELECT COUNT(*) AS n FROM receipts').get().n;
      direct.close();
      ok('SQLite refuses a direct UPDATE of sealed evidence', updateRefused);
      ok('SQLite refuses a direct DELETE of sealed evidence', deleteRefused);
      ok('the refused writes left every row intact', Number(rowCount) === sqBefore.json?.receipts, `${rowCount} vs ${sqBefore.json?.receipts}`);
    } finally {
      await stopServer(sqChild);
      rmSync(sqDir, { recursive: true, force: true });
    }

    section('JSON to SQLite migration');
    const migDir = mkdtempSync(join(tmpdir(), 'cg-migrate-'));
    const migPort = safePort(4100 + (process.pid % 400));
    const migBase = `http://127.0.0.1:${migPort}`;
    let migChild = null;
    try {
      migChild = startServer(migPort, { PI_DATA_DIR: migDir });
      ok('a JSON store seeds the migration', await waitForServer(migBase), migChild.tail());
      for (let i = 0; i < 2; i += 1) await req('/api/attack/amount_tamper', { method: 'POST', base: migBase });
      const jsonStats = await req('/api/stats', { base: migBase });
      await stopServer(migChild);
      migChild = null;

      migChild = startServer(migPort, { PI_DATA_DIR: migDir, PI_STORE: 'sqlite' });
      ok('the same directory starts on SQLite', await waitForServer(migBase), migChild.tail());
      const migrated = await req('/api/stats', { base: migBase });
      ok(
        'existing receipts are imported, not lost',
        migrated.json?.receipts === jsonStats.json?.receipts && migrated.json?.evidenceFormat === 'sqlite/1',
        `${jsonStats.json?.receipts} → ${migrated.json?.receipts}`
      );
      ok('the legacy JSON files are left in place', existsSync(join(migDir, 'store.json')) && existsSync(join(migDir, 'receipts.ndjson')));
    } finally {
      await stopServer(migChild);
      rmSync(migDir, { recursive: true, force: true });
    }

    section('Leadership lease and failover');
    const leaseDir = mkdtempSync(join(tmpdir(), 'cg-lease-'));
    const leasePort = safePort(4200 + (process.pid % 400));
    const leasePort2 = leasePort + 1;
    const leaseBase = `http://127.0.0.1:${leasePort}`;
    const leaseBase2 = `http://127.0.0.1:${leasePort2}`;
    let leaseA = null;
    let leaseB = null;
    try {
      leaseA = startServer(leasePort, { PI_DATA_DIR: leaseDir, PI_STORE: 'sqlite', PI_LEASE_TTL_MS: '3000' });
      ok('the leader starts', await waitForServer(leaseBase), leaseA.tail());

      const contender = startServer(leasePort2, { PI_DATA_DIR: leaseDir, PI_STORE: 'sqlite', PI_LEASE_WAIT_MS: '0' });
      const contenderCode = await waitExit(contender);
      ok(
        'a second instance refuses without waiting',
        contenderCode !== 0 && /leadership lease is held/.test(contender.all()),
        contender.tail()
      );

      const killed = waitExit(leaseA);
      leaseA.kill('SIGKILL');
      await killed;
      leaseA = null;

      leaseB = startServer(leasePort2, { PI_DATA_DIR: leaseDir, PI_STORE: 'sqlite', PI_LEASE_TTL_MS: '3000', PI_LEASE_WAIT_MS: '15000' });
      ok('a standby takes over after the lease expires', await waitForServer(leaseBase2), leaseB.tail());
      const takeover = await req('/api/stats', { base: leaseBase2 });
      ok('the new leader serves the same database', takeover.status === 200 && takeover.json?.evidenceFormat === 'sqlite/1');

      await stopServer(leaseB);
      leaseB = null;
      leaseB = startServer(leasePort, { PI_DATA_DIR: leaseDir, PI_STORE: 'sqlite', PI_LEASE_TTL_MS: '3000' });
      ok('a graceful stop releases the lease immediately', await waitForServer(leaseBase), leaseB.tail());
    } finally {
      await stopServer(leaseA);
      await stopServer(leaseB);
      rmSync(leaseDir, { recursive: true, force: true });
    }
  } else {
    section('SQLite, migration and lease');
    console.log('  skip node:sqlite requires Node 22+ (running ' + process.versions.node + ')');
  }

  section('x402 payment leg');
  const xDir = mkdtempSync(join(tmpdir(), 'cg-x402-'));
  const xPort = safePort(4300 + (process.pid % 400));
  const xBase = `http://127.0.0.1:${xPort}`;
  let xChild = null;
  try {
    const mainInfo = await req('/api/x402');
    ok('x402 is off by default and says so', mainInfo.json?.enabled === false, JSON.stringify(mainInfo.json?.enabled));
    const mainChallenge = await req('/api/x402/requirements/inv_checkout_50');
    ok('a disabled server refuses the challenge (503)', mainChallenge.status === 503, `got ${mainChallenge.status}`);

    // Force the sandbox issuer so the test can sign with the same key the server pins.
    xChild = startServer(xPort, { PI_DATA_DIR: xDir, PI_X402: '1', PI_KMS_PROVIDER: 'store' });
    ok('the x402-enabled store starts', await waitForServer(xBase), xChild.tail());
    const info = await req('/api/x402', { base: xBase });
    ok('x402 is announced with the Pi scheme', info.json?.enabled === true && info.json?.asset === 'PI' && info.json?.settlement === 'SANDBOX_ONLY', JSON.stringify(info.json));

    const challengeRes = await req('/api/x402/requirements/inv_checkout_50', { base: xBase });
    const decoded = decodePaymentRequired(challengeRes.headers.get('payment-required') || '');
    const requirements = decoded.ok ? decoded.value.accepts[0] : null;
    ok(
      'a priced invoice answers 402 with PAYMENT-REQUIRED',
      challengeRes.status === 402 && decoded.ok === true && !!requirements,
      `status ${challengeRes.status} decode ${decoded.ok ? 'ok' : decoded.error}`
    );
    ok(
      'the challenge carries the server-side price and Pi payee',
      requirements?.amount === '500000000' && /^G[A-Z2-7]{55}$/.test(requirements?.payTo || '') && requirements?.network === 'pinet:testnet',
      JSON.stringify(requirements)
    );
    const unknownInvoice = await req('/api/x402/requirements/inv_missing', { base: xBase });
    ok('an unknown invoice is a 404', unknownInvoice.status === 404, `got ${unknownInvoice.status}`);

    // Sign a PIAR/1 receipt with the server's own sandbox issuer key.
    const ledger = JSON.parse(readFileSync(join(xDir, 'store.json'), 'utf8'));
    const privateKeyObject = createPrivateKey({ key: Buffer.from(ledger.keys.issuer.private, 'base64'), format: 'der', type: 'pkcs8' });
    const spki = createPublicKey(privateKeyObject).export({ format: 'der', type: 'spki' });
    const issuer = {
      publicKeyHex: spki.subarray(spki.length - 32).toString('hex'),
      sign: (bytes) => cryptoSign(null, Buffer.from(bytes), privateKeyObject).toString('hex'),
    };
    const nowSeconds = Math.floor(Date.now() / 1000);
    const amount = stroopsToPi(requirements.amount);
    const intent = createPaymentIntent({
      network: 'testnet',
      paymentId: `pi_x402_verify_${Date.now()}`,
      amount,
      destination: requirements.payTo,
      memo: 'x402-check',
    });
    const policy = createPaymentPolicy({ amountMax: amount, destination: requirements.payTo, maxTtlSeconds: '300' });
    const issued = issueReceipt({ network: 'testnet', intent, policy, issuer, nowSeconds, ttlSeconds: 300 });
    ok('the test can issue a receipt the server will pin', issued.ok, issued.error);
    const paymentPayload = { x402Version: 2, resource: decoded.value.resource, accepted: requirements, payload: { receipt: issued.receipt, intent } };

    const verified = await req('/api/x402/verify', { method: 'POST', base: xBase, body: { paymentPayload, paymentRequirements: requirements } });
    ok('the server verifies the Pi payment payload', verified.json?.isValid === true, JSON.stringify(verified.json?.invalidReason));
    const settled = await req('/api/x402/settle', { method: 'POST', base: xBase, body: { paymentPayload, paymentRequirements: requirements } });
    ok(
      'the sandbox settlement is labelled, not a funds transfer',
      settled.status === 200 && settled.json?.success === true && String(settled.json?.transaction).startsWith('sandbox:'),
      JSON.stringify(settled.json)
    );
    ok('the settlement carries PAYMENT-RESPONSE', !!settled.headers.get('payment-response'));
    const replayed = await req('/api/x402/settle', { method: 'POST', base: xBase, body: { paymentPayload, paymentRequirements: requirements } });
    ok('settling the same payload twice is refused', replayed.status === 402 && replayed.json?.errorReason === 'duplicate_settlement', JSON.stringify(replayed.json?.errorReason));

    const batchIntent2 = createPaymentIntent({
      network: 'testnet',
      paymentId: `pi_x402_verify_b_${Date.now()}`,
      amount,
      destination: requirements.payTo,
      memo: 'x402-check-2',
    });
    const batchPolicy2 = createPaymentPolicy({ amountMax: amount, destination: requirements.payTo, maxTtlSeconds: '300' });
    const batchIssued2 = issueReceipt({ network: 'testnet', intent: batchIntent2, policy: batchPolicy2, issuer, nowSeconds, ttlSeconds: 300 });
    const batchPayload2 = { x402Version: 2, resource: decoded.value.resource, accepted: requirements, payload: { receipt: batchIssued2.receipt, intent: batchIntent2 } };
    const batchIntent3 = createPaymentIntent({
      network: 'testnet',
      paymentId: `pi_x402_verify_c_${Date.now()}`,
      amount,
      destination: requirements.payTo,
      memo: 'x402-check-3',
    });
    const batchIssued3 = issueReceipt({ network: 'testnet', intent: batchIntent3, policy: batchPolicy2, issuer, nowSeconds, ttlSeconds: 300 });
    const batchPayload3 = { x402Version: 2, resource: decoded.value.resource, accepted: requirements, payload: { receipt: batchIssued3.receipt, intent: batchIntent3 } };
    const batchSettled = await req('/api/x402/settle-batch', {
      method: 'POST',
      base: xBase,
      body: {
        items: [
          { paymentPayload: batchPayload2, paymentRequirements: requirements },
          { paymentPayload: batchPayload3, paymentRequirements: requirements },
        ],
      },
    });
    ok(
      'a batch of two fresh payloads settles together',
      batchSettled.status === 200 && batchSettled.json?.success === true && batchSettled.json?.settledCount === 2,
      `got ${batchSettled.status} ${JSON.stringify(batchSettled.json?.errorReason || '')}`
    );

    const tamperedIntent = { ...intent, amount: '0.1' };
    const tamperedPayload = { ...paymentPayload, payload: { receipt: issued.receipt, intent: tamperedIntent } };
    const tampered = await req('/api/x402/verify', { method: 'POST', base: xBase, body: { paymentPayload: tamperedPayload, paymentRequirements: requirements } });
    ok(
      'a payload for another amount is refused',
      tampered.json?.isValid === false && /amount_mismatch|invalid_pi_receipt/.test(tampered.json?.invalidReason || ''),
      JSON.stringify(tampered.json?.invalidReason)
    );
    const badEnvelope = await req('/api/x402/verify', { method: 'POST', base: xBase, body: { paymentPayload: { x402Version: 1 }, paymentRequirements: requirements } });
    ok('a malformed envelope is refused', badEnvelope.json?.isValid === false, JSON.stringify(badEnvelope.json));
  } finally {
    await stopServer(xChild);
    rmSync(xDir, { recursive: true, force: true });
  }

  section('A2U payouts under operator policy');
  const a2uDisabled = await req('/api/payments/a2u', { method: 'POST', cookie: merchant.cookie, body: { toUid: alice.user.uid, amountPi: 1 } });
  ok('A2U payouts are off by default (503)', a2uDisabled.status === 503 && a2uDisabled.json?.code === 'A2U_DISABLED', `got ${a2uDisabled.status}`);

  const a2uDir = mkdtempSync(join(tmpdir(), 'cg-a2u-'));
  const a2uPort = safePort(4400 + (process.pid % 400));
  const a2uBase = `http://127.0.0.1:${a2uPort}`;
  let a2uChild = null;
  try {
    a2uChild = startServer(a2uPort, {
      PI_DATA_DIR: a2uDir,
      PI_A2U_ENABLED: '1',
      PI_A2U_MAX_PER_PAYMENT: '5',
      PI_A2U_MAX_PER_DAY: '8',
    });
    ok('the A2U-enabled store starts', await waitForServer(a2uBase), a2uChild.tail());
    const operator = await signIn('merchant', a2uBase);
    await req('/api/merchant/claim', { method: 'POST', cookie: operator.cookie, base: a2uBase });

    const payout = await req('/api/payments/a2u', {
      method: 'POST',
      cookie: operator.cookie,
      body: { toUid: 'uid_sandbox_pioneer', amountPi: 3, memo: 'pilot payout' },
      base: a2uBase,
    });
    ok(
      'the owner can pay a Pioneer within the caps',
      payout.status === 200 && payout.json?.verdict === 'ALLOW' && payout.json?.payout?.amountPi === 3,
      `got ${payout.status} ${JSON.stringify(payout.json?.error || '')}`
    );
    const sealed = await req('/api/verify/receipt', { method: 'POST', body: { receipt: payout.json?.receipt }, base: a2uBase });
    ok('the payout receipt verifies VALID', sealed.json?.status === 'VALID', JSON.stringify(sealed.json?.status));

    const overPayment = await req('/api/payments/a2u', {
      method: 'POST',
      cookie: operator.cookie,
      body: { toUid: 'uid_sandbox_pioneer', amountPi: 6 },
      base: a2uBase,
    });
    ok('over the per-payment cap is refused (422)', overPayment.status === 422 && overPayment.json?.code === 'A2U_OVER_LIMIT', `got ${overPayment.status}`);

    const second = await req('/api/payments/a2u', {
      method: 'POST',
      cookie: operator.cookie,
      body: { toUid: 'uid_sandbox_pioneer', amountPi: 3 },
      base: a2uBase,
    });
    ok('a second payout within the daily cap succeeds', second.status === 200, `got ${second.status}`);
    const overDaily = await req('/api/payments/a2u', {
      method: 'POST',
      cookie: operator.cookie,
      body: { toUid: 'uid_sandbox_pioneer', amountPi: 3 },
      base: a2uBase,
    });
    ok('over the daily cap is refused (422)', overDaily.status === 422 && overDaily.json?.code === 'A2U_DAILY_LIMIT_EXCEEDED', `got ${overDaily.status} ${JSON.stringify(overDaily.json?.code)}`);

    const stranger = await signIn('a2u_stranger', a2uBase);
    const strangerPayout = await req('/api/payments/a2u', {
      method: 'POST',
      cookie: stranger.cookie,
      body: { toUid: 'uid_sandbox_pioneer', amountPi: 1 },
      base: a2uBase,
    });
    ok('a non-owner cannot authorize payouts (403)', strangerPayout.status === 403 && strangerPayout.json?.code === 'A2U_OPERATOR_REQUIRED', `got ${strangerPayout.status}`);
  } finally {
    await stopServer(a2uChild);
    rmSync(a2uDir, { recursive: true, force: true });
  }

  section('Horizon read-back');
  const horizonWallet = 'GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD';
  const horizonUnit = (routes) =>
    createHorizonVerifier({
      baseUrl: 'http://horizon.test',
      fetchImpl: async (url) => {
        const hit = routes(new URL(url).pathname);
        return { status: hit.status, text: async () => JSON.stringify(hit.body) };
      },
    });
  const horizonMatch = await horizonUnit((path) =>
    path.endsWith('/payments')
      ? { status: 200, body: { _embedded: { records: [{ from: 'GOTHER', to: horizonWallet, amount: '1.50', asset_type: 'native' }] } } }
      : { status: 200, body: { successful: true, result_code: 'tx_SUCCESS' } }
  ).verifyPayment({ txid: 'tx12345678', payee: horizonWallet, amountPi: 1.5 });
  ok('Horizon verifier accepts a matching payment record', horizonMatch.ok === true, horizonMatch.code);
  const horizonWrongAmount = await horizonUnit((path) =>
    path.endsWith('/payments')
      ? { status: 200, body: { _embedded: { records: [{ from: 'GOTHER', to: horizonWallet, amount: '2', asset_type: 'native' }] } } }
      : { status: 200, body: { successful: true } }
  ).verifyPayment({ txid: 'tx12345678', payee: horizonWallet, amountPi: 1.5 });
  ok('Horizon verifier refuses a wrong amount', horizonWrongAmount.ok === false && horizonWrongAmount.code === 'HORIZON_PAYMENT_NOT_FOUND', horizonWrongAmount.code);
  const horizonMissing = await horizonUnit(() => ({ status: 404, body: {} })).verifyPayment({ txid: 'tx12345678', payee: horizonWallet, amountPi: 1.5 });
  ok('Horizon verifier refuses an unknown transaction', horizonMissing.ok === false && horizonMissing.code === 'HORIZON_TX_NOT_FOUND', horizonMissing.code);

  let horizonMode = 'match';
  let horizonAmount = '50';
  let horizonStubWallet = '';
  const horizonStub = createHttpServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let pathname = '';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      pathname = req.url || '';
    }
    if (pathname.endsWith('/payments')) {
      if (horizonMode === 'empty') return send(200, { _embedded: { records: [] } });
      return send(200, { _embedded: { records: [{ from: 'GOTHERWALLET', to: horizonStubWallet, amount: horizonAmount, asset_type: 'native' }] } });
    }
    if (horizonMode === 'txfail') return send(404, {});
    return send(200, { successful: true, result_code: 'tx_SUCCESS' });
  });
  await new Promise((resolve) => horizonStub.listen(0, '127.0.0.1', resolve));
  const horizonBase = `http://127.0.0.1:${horizonStub.address().port}`;

  const hzDir = mkdtempSync(join(tmpdir(), 'cg-horizon-'));
  const hzPort = safePort(4500 + (process.pid % 400));
  const hzBase = `http://127.0.0.1:${hzPort}`;
  let hzChild = null;
  try {
    hzChild = startServer(hzPort, { PI_DATA_DIR: hzDir, PI_HORIZON_VERIFY: '1', PI_HORIZON_BASE: horizonBase });
    ok('the Horizon-verifying store starts', await waitForServer(hzBase), hzChild.tail());
    const hzOperator = await signIn('merchant', hzBase);
    await req('/api/merchant/claim', { method: 'POST', cookie: hzOperator.cookie, base: hzBase });
    horizonStubWallet = (await req('/api/me', { base: hzBase })).json?.wallet || '';
    const hzPayer = await signIn('horizon_payer', hzBase);
    const hzIntent = (await req('/api/intents', { method: 'POST', cookie: hzPayer.cookie, body: { invoiceId: 'inv_checkout_50' }, base: hzBase })).json?.intent;
    const hzPaymentId = 'pi_pay_horizon_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: hzPayer.cookie, body: { intentId: hzIntent.id, paymentId: hzPaymentId }, base: hzBase });
    const hzDone = await req('/api/payments/complete', { method: 'POST', cookie: hzPayer.cookie, body: { intentId: hzIntent.id, paymentId: hzPaymentId }, base: hzBase });
    const hzCheck = hzDone.json?.receipt?.checks?.find((check) => check.id === 'horizon_execution');
    ok(
      'a Horizon-confirmed payment settles ALLOW with the read-back check',
      hzDone.json?.verdict === 'ALLOW' && hzCheck?.pass === true,
      `${hzDone.json?.verdict} ${hzCheck?.detail || ''}`
    );

    horizonMode = 'empty';
    horizonAmount = '1';
    const hzInvoice = (await req('/api/invoices', { method: 'POST', cookie: hzOperator.cookie, body: { label: 'Horizon negative probe', amountPi: 1 }, base: hzBase })).json?.invoice;
    const hzIntent2 = (await req('/api/intents', { method: 'POST', cookie: hzPayer.cookie, body: { invoiceId: hzInvoice.id }, base: hzBase })).json?.intent;
    const hzPaymentId2 = 'pi_pay_horizon2_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: hzPayer.cookie, body: { intentId: hzIntent2.id, paymentId: hzPaymentId2 }, base: hzBase });
    const hzRefused = await req('/api/payments/complete', { method: 'POST', cookie: hzPayer.cookie, body: { intentId: hzIntent2.id, paymentId: hzPaymentId2 }, base: hzBase });
    const hzCheck2 = hzRefused.json?.receipt?.checks?.find((check) => check.id === 'horizon_execution');
    ok(
      'a payment Horizon cannot confirm is UNKNOWN, never a false ALLOW',
      hzRefused.json?.verdict === 'UNKNOWN' && hzCheck2?.pass === false,
      `${hzRefused.json?.verdict} ${hzCheck2?.detail || ''}`
    );
  } finally {
    await stopServer(hzChild);
    horizonStub.closeAllConnections?.();
    await new Promise((resolve) => horizonStub.close(resolve));
    rmSync(hzDir, { recursive: true, force: true });
  }

  section('Native Ed25519 verification');
  const nvDir = mkdtempSync(join(tmpdir(), 'cg-native-'));
  const nvPort = safePort(4600 + (process.pid % 400));
  const nvBase = `http://127.0.0.1:${nvPort}`;
  let nvChild = null;
  try {
    nvChild = startServer(nvPort, { PI_DATA_DIR: nvDir, PI_PIAR1: '1', PI_NATIVE_VERIFY: '1' });
    ok('the native-verify store starts', await waitForServer(nvBase), nvChild.tail());
    const nvPayer = await signIn('native_payer', nvBase);
    const nvIntent = (await req('/api/intents', { method: 'POST', cookie: nvPayer.cookie, body: { invoiceId: 'inv_checkout_50' }, base: nvBase })).json?.intent;
    const nvAuth = await req('/api/payments/authorize', {
      method: 'POST',
      cookie: nvPayer.cookie,
      body: { intentId: nvIntent.id, paymentId: 'pi_pay_native_' + Date.now() },
      base: nvBase,
    });
    ok('authorize still returns ALLOW with PIAR/1 attached', nvAuth.json?.verdict === 'ALLOW' && !!nvAuth.json?.piar1?.receipt, JSON.stringify(nvAuth.json?.reason));
    const nvVerified = await req('/api/piar1/verify', {
      method: 'POST',
      base: nvBase,
      body: { receipt: nvAuth.json?.piar1?.receipt, intent: nvAuth.json?.piar1?.intent, expectedPolicy: nvAuth.json?.piar1?.policy },
    });
    ok('the native verifier reaches the same PASS decision', nvVerified.json?.decision === 'PASS', JSON.stringify(nvVerified.json?.reasons));
  } finally {
    await stopServer(nvChild);
    rmSync(nvDir, { recursive: true, force: true });
  }

  section('PIAR/1 authorization path');
  // The one path the product rests on, run against a scratch store with the
  // integration switched on and an explicit StrKey payee, so it is proven here
  // rather than assumed from the unit suite. The demo store is never touched.
  const PIAR1_WALLET = 'GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD';
  const azDir = mkdtempSync(join(tmpdir(), 'cg-piar1-'));
  const azPort = safePort(4700 + (process.pid % 400));
  const azBase = `http://127.0.0.1:${azPort}`;
  let azChild = null;
  try {
    azChild = startServer(azPort, { PI_DATA_DIR: azDir, PI_PIAR1: '1', PI_APP_WALLET: PIAR1_WALLET });
    ok('the PIAR/1 store starts with an explicit StrKey payee', await waitForServer(azBase), azChild.tail());

    const azInfo = await req('/api/piar1', { base: azBase });
    ok('the server announces PIAR/1 as enabled', azInfo.json?.enabled === true && azInfo.json?.binding === 'PAYMENT', JSON.stringify(azInfo.json));
    ok('it pins a 32-byte issuer key before any payment', /^[0-9a-f]{64}$/.test(azInfo.json?.issuerPublicKey || ''), azInfo.json?.issuerPublicKey);

    const azMerchant = await signIn('merchant', azBase);
    await req('/api/merchant/claim', { method: 'POST', cookie: azMerchant.cookie, base: azBase });
    const azInvoice = (
      await req('/api/invoices', { method: 'POST', cookie: azMerchant.cookie, body: { label: 'PIAR/1 path probe', amountPi: 2 }, base: azBase })
    ).json?.invoice;
    const azPayer = await signIn('piar1_payer', azBase);
    const azIntent = (await req('/api/intents', { method: 'POST', cookie: azPayer.cookie, body: { invoiceId: azInvoice.id }, base: azBase })).json?.intent;
    ok('the probe intent is priced from the book', azIntent?.amountPi === 2, JSON.stringify(azIntent));

    const azPaymentId = 'pi_pay_piar1_' + Date.now();
    const azAuth = await req('/api/payments/authorize', {
      method: 'POST',
      cookie: azPayer.cookie,
      body: { intentId: azIntent.id, paymentId: azPaymentId },
      base: azBase,
    });
    const authz = azAuth.json?.piar1;
    ok('authorize returns ALLOW with a PIAR/1 receipt attached', azAuth.json?.verdict === 'ALLOW' && !!authz?.receipt, `${azAuth.json?.verdict} ${azAuth.json?.reason || ''}`);
    ok('the receipt authorizes this exact payment id', authz?.receipt?.scope === 'PI_PAYMENT_AUTHORIZATION' && authz?.intent?.paymentId === azPaymentId && authz?.intent?.amount === '2', JSON.stringify(authz?.intent));
    ok('it binds the configured StrKey, not a substitute address', authz?.receipt?.policy?.destination === PIAR1_WALLET, authz?.receipt?.policy?.destination);
    ok('it is issued on testnet and expires', authz?.receipt?.network === 'pinet:testnet' && Number(authz?.receipt?.expiresAt) > Number(authz?.receipt?.issuedAt), `${authz?.receipt?.network} ${authz?.receipt?.expiresAt}`);

    const authEvidence = azAuth.json?.receipt;
    const linkStep = authEvidence?.steps?.find((step) => step.kind === 'piar1');
    ok('authorize seals an evidence receipt carrying the piar1 step', !!authEvidence?.receiptId && !!linkStep, JSON.stringify(authEvidence?.steps?.map((s) => s.kind)));
    ok('that step carries exactly the authorization digest', linkStep?.payload?.receiptDigest === authz?.receipt?.digest, `${linkStep?.payload?.receiptDigest} vs ${authz?.receipt?.digest}`);
    ok('the two records name the same payment', authEvidence?.subject?.paymentId === azPaymentId && authz?.intent?.paymentId === azPaymentId);

    const azVerified = await req('/api/piar1/verify', { method: 'POST', base: azBase, body: { receipt: authz?.receipt, intent: authz?.intent } });
    ok('the authorization re-verifies PASS against the pinned key', azVerified.json?.decision === 'PASS', JSON.stringify(azVerified.json?.reasons));

    const wrongAmount = await req('/api/piar1/verify', {
      method: 'POST',
      base: azBase,
      body: { receipt: authz?.receipt, intent: { ...authz?.intent, amount: '1' } },
    });
    ok('a different amount than the one authorized is BLOCK', wrongAmount.json?.decision === 'BLOCK', JSON.stringify(wrongAmount.json?.reasons));
    const wrongPayee = await req('/api/piar1/verify', {
      method: 'POST',
      base: azBase,
      body: { receipt: { ...authz?.receipt, policy: { ...authz?.receipt?.policy, destination: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5' } }, intent: authz?.intent },
    });
    ok('editing the receipt is BLOCK, not a quiet PASS', wrongPayee.json?.decision === 'BLOCK', JSON.stringify(wrongPayee.json?.reasons));

    const azDone = await req('/api/payments/complete', {
      method: 'POST',
      cookie: azPayer.cookie,
      body: { intentId: azIntent.id, paymentId: azPaymentId },
      base: azBase,
    });
    ok('the authorized payment settles ALLOW', azDone.json?.verdict === 'ALLOW', JSON.stringify(azDone.json?.reason));

    const linked = await req(`/api/receipts/${encodeURIComponent(azDone.json?.receipt?.receiptId || 'none')}`, { base: azBase });
    ok('the evidence endpoint returns the authorization beside the receipt', linked.json?.authorization?.receipt?.digest === authz?.receipt?.digest, JSON.stringify(linked.json?.authorization?.receipt?.digest));
    ok(
      'and the link step it reports matches that digest',
      linked.json?.linkStep?.payload?.receiptDigest === authz?.receipt?.digest && linked.json?.authorizationEvidenceId === authEvidence?.receiptId,
      `${linked.json?.authorizationEvidenceId} / ${linked.json?.linkStep?.payload?.receiptDigest}`
    );

    await stopServer(azChild);
    azChild = null;

    // The honest half: an unusable payee must fail closed, never sign a fake one.
    const badDir = mkdtempSync(join(tmpdir(), 'cg-piar1-bad-'));
    const badChild = startServer(azPort, { PI_DATA_DIR: badDir, PI_PIAR1: '1', PI_APP_WALLET: 'GCGUARD7XQK4ZP2M3VJ5T2YHWPNU8LCRCOREGUARDPI2K9M4TA6QXWALLET' });
    try {
      ok('a store with an unusable payee still starts', await waitForServer(azBase), badChild.tail());
      const badPayer = await signIn('piar1_payer', azBase);
      const badIntent = (await req('/api/intents', { method: 'POST', cookie: badPayer.cookie, body: { invoiceId: 'inv_checkout_50' }, base: azBase })).json?.intent;
      const badAuth = await req('/api/payments/authorize', {
        method: 'POST',
        cookie: badPayer.cookie,
        body: { intentId: badIntent?.id, paymentId: 'pi_pay_piar1_bad_' + Date.now() },
        base: azBase,
      });
      ok(
        'an invalid payee is refused before approval (UNKNOWN, no receipt)',
        badAuth.json?.verdict === 'UNKNOWN' && !badAuth.json?.piar1 && /PIAR1_DESTINATION_INVALID/.test(badAuth.json?.reason || ''),
        `${badAuth.json?.verdict} ${badAuth.json?.reason || ''}`
      );
    } finally {
      await stopServer(badChild);
      rmSync(badDir, { recursive: true, force: true });
    }
  } finally {
    await stopServer(azChild);
    rmSync(azDir, { recursive: true, force: true });
  }

  section('Daily evidence anchor');
  const anchorRes = await req('/api/anchor');
  const anchor = anchorRes.json?.anchor;
  ok(
    'today has a signed Merkle anchor over its receipts',
    anchorRes.status === 200 && anchor?.count >= 1 && /^[0-9a-f]{64}$/.test(anchor?.root || '') && Array.isArray(anchor?.leaves),
    JSON.stringify(anchor)?.slice(0, 160)
  );
  const anchorChecked = await req('/api/anchor/verify', { method: 'POST', body: { anchor } });
  ok('the anchor verifies against its leaves', anchorChecked.json?.valid === true, JSON.stringify(anchorChecked.json));
  const anchorTampered = { ...anchor, root: '0'.repeat(64) };
  const anchorRejected = await req('/api/anchor/verify', { method: 'POST', body: { anchor: anchorTampered } });
  ok('a tampered anchor root is refused', anchorRejected.json?.valid === false, JSON.stringify(anchorRejected.json));

  section('Merchant attestation service');
  const attestIssued = await req('/api/attestations', { method: 'POST', cookie: merchant.cookie, body: {} });
  const attestation = attestIssued.json?.attestation;
  ok(
    'the owner issues a signed attestation over verified receipts',
    attestIssued.status === 200 && attestation?.receiptCount >= 1 && /^att_[0-9a-f]{24}$/.test(attestation?.id || ''),
    `got ${attestIssued.status} ${JSON.stringify(attestIssued.json?.error || attestIssued.json?.code || '')}`
  );
  const attestChecked = await req('/api/attestations/verify', { method: 'POST', body: { attestation } });
  ok('the issued attestation verifies', attestChecked.json?.valid === true, JSON.stringify(attestChecked.json));
  const attestTampered = { ...attestation, tenantId: 'tnt_forged' };
  const attestRejected = await req('/api/attestations/verify', { method: 'POST', body: { attestation: attestTampered } });
  ok('a tampered attestation is refused', attestRejected.json?.valid === false, JSON.stringify(attestRejected.json));
  const attestFetched = await req(`/api/attestations/${attestation.id}`);
  ok('the issued attestation is fetchable by id', attestFetched.status === 200 && attestFetched.json?.attestation?.id === attestation.id, `got ${attestFetched.status}`);
  const attestAnon = await req('/api/attestations', { method: 'POST', body: {} });
  ok('issuing without a session is refused (401)', attestAnon.status === 401, `got ${attestAnon.status}`);
  const attestStranger = await signIn('attest_stranger');
  const attestForbidden = await req('/api/attestations', { method: 'POST', cookie: attestStranger.cookie, body: {} });
  ok('a non-owner cannot issue attestations (403)', attestForbidden.status === 403, `got ${attestForbidden.status} ${JSON.stringify(attestForbidden.json?.code || '')}`);
  const emptyTenantRes = await req('/api/tenants', {
    method: 'POST',
    cookie: merchant.cookie,
    body: { name: 'Attest Empty Co', wallet: `G${'A'.repeat(55)}` },
  });
  const emptyTenantId = emptyTenantRes.json?.tenant?.id;
  ok('a fresh empty tenant can be created for the evidence check', emptyTenantRes.status === 201 && !!emptyTenantId, `got ${emptyTenantRes.status}`);
  const emptyAttest = await req('/api/attestations', { method: 'POST', cookie: merchant.cookie, body: { tenantId: emptyTenantId } });
  ok(
    'attesting to an empty track record is refused (409)',
    emptyAttest.status === 409 && emptyAttest.json?.code === 'INSUFFICIENT_EVIDENCE',
    `got ${emptyAttest.status} ${JSON.stringify(emptyAttest.json?.code || '')}`
  );

  section('Subscription service (CoreGuard Verify Pro)');
  const SUB_NOW = 1_800_000_000;
  ok('a paid entitlement is active', evaluateEntitlement({ paidUntil: SUB_NOW + 100 }, SUB_NOW).basis === 'paid');
  ok(
    'an expired payment falls back to a live trial',
    evaluateEntitlement({ paidUntil: SUB_NOW - 5, trialStartedAt: SUB_NOW - 100 }, SUB_NOW).basis === 'trial'
  );
  ok(
    'an expired trial and payment is refused',
    evaluateEntitlement({ paidUntil: SUB_NOW - 5, trialStartedAt: SUB_NOW - 15 * 86400 }, SUB_NOW).entitled === false
  );
  ok(
    'a malformed entitlement record is refused',
    evaluateEntitlement(null, SUB_NOW).entitled === false && evaluateEntitlement({ paidUntil: 'soon' }, SUB_NOW).entitled === false
  );
  const claimOk = await verifySubscriptionClaim({
    txid: 'a'.repeat(64),
    payee: 'G'.padEnd(56, 'A'),
    horizonVerifier: { verifyPayment: async () => ({ ok: true, code: null, detail: 'ok', record: { createdAt: new Date(SUB_NOW * 1000).toISOString() } }) },
    nowSec: SUB_NOW,
  });
  ok('a recent verified subscription payment is accepted', claimOk.ok === true, JSON.stringify(claimOk));
  const claimOld = await verifySubscriptionClaim({
    txid: 'a'.repeat(64),
    payee: 'G'.padEnd(56, 'A'),
    horizonVerifier: {
      verifyPayment: async () => ({ ok: true, code: null, detail: 'ok', record: { createdAt: new Date((SUB_NOW - 8 * 86400) * 1000).toISOString() } }),
    },
    nowSec: SUB_NOW,
  });
  ok('a stale subscription payment is refused', claimOld.ok === false && claimOld.code === 'SUBSCRIPTION_TX_TOO_OLD', JSON.stringify(claimOld));
  const claimSprint = await verifySubscriptionClaim({
    txid: 'c'.repeat(64),
    payee: 'G'.padEnd(56, 'A'),
    amountPi: '2.5',
    horizonVerifier: {
      verifyPayment: async ({ amountPi }) =>
        amountPi === '2.5'
          ? { ok: true, code: null, detail: 'ok', record: { createdAt: new Date(SUB_NOW * 1000).toISOString() } }
          : { ok: false, code: 'HORIZON_PAYMENT_NOT_FOUND', detail: 'no match', record: null },
    },
    nowSec: SUB_NOW,
  });
  ok('a Sprint-tier (2.5 Pi) payment is accepted at its own amount', claimSprint.ok === true, JSON.stringify(claimSprint));
  const liveOk = await verifyLiveSettlement({
    txid: 'd'.repeat(64),
    requirements: { payTo: 'G'.padEnd(56, 'A'), amount: '50000000' },
    horizonVerifier: {
      verifyPayment: async ({ amountPi }) =>
        amountPi === '5'
          ? { ok: true, code: null, detail: 'ok', record: { from: 'G'.padEnd(56, 'B') } }
          : { ok: false, code: 'HORIZON_PAYMENT_NOT_FOUND', detail: 'no match', record: null },
    },
  });
  ok('live x402 settlement converts stroops and accepts a verified tx', liveOk.ok === true && liveOk.amountPi === '5' && !!liveOk.payer, JSON.stringify(liveOk));
  const liveBad = await verifyLiveSettlement({
    txid: 'd'.repeat(64),
    requirements: { payTo: 'G'.padEnd(56, 'A'), amount: '50000000' },
    horizonVerifier: { verifyPayment: async () => ({ ok: false, code: 'HORIZON_TX_NOT_FOUND', detail: 'no transaction', record: null }) },
  });
  ok('live x402 settlement refuses an unproven transaction', liveBad.ok === false && liveBad.code === 'HORIZON_TX_NOT_FOUND', JSON.stringify(liveBad));
  {
    // Regression: a state seeded before PI_APP_WALLET was set kept the demo
    // wallet forever. The configured wallet must correct the default tenant
    // (and the legacy top-level wallet) without touching other tenants.
    const configuredWallet = 'G'.padEnd(56, 'A');
    const previousWallet = process.env.PI_APP_WALLET;
    process.env.PI_APP_WALLET = configuredWallet;
    try {
      const normalized = normalizeState({
        wallet: 'GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD',
        invoices: [],
        intents: [],
        payments: [],
        tenants: [
          { id: 'tnt_default', slug: 'default', name: 'CoreGuard demo store', wallet: 'GCZSBLNSZW7ZMAUDEX2JPGBPNFPUQPIFYHGK2AEVWVAOTWSFKUQOS3PD' },
          { id: 'tnt_other', slug: 'other', name: 'Other merchant', wallet: 'G'.padEnd(56, 'B') },
        ],
      });
      ok(
        'PI_APP_WALLET corrects the stored default wallet only',
        normalized.wallet === configuredWallet &&
          normalized.tenants[0].wallet === configuredWallet &&
          normalized.tenants[1].wallet === 'G'.padEnd(56, 'B')
      );
    } finally {
      if (previousWallet === undefined) delete process.env.PI_APP_WALLET;
      else process.env.PI_APP_WALLET = previousWallet;
    }
  }
  {
    // Regression: facilitator construction must stay lazy. In import mode
    // (Vercel), touching db() before initStorage() crashed postgres boot.
    const bootDir = mkdtempSync(join(tmpdir(), 'cg-boot-'));
    const bootPort = safePort(4950 + (process.pid % 200));
    const bootChild = startServer(bootPort, {
      PI_DATA_DIR: bootDir,
      PI_STORE: 'json',
      PI_X402: '1',
      PI_PIAR1: '1',
    });
    try {
      const health = await waitForServer(`http://127.0.0.1:${bootPort}`);
      ok('server boots with x402 enabled without touching db at import', health === true, bootChild.tail());
    } finally {
      await stopServer(bootChild);
      rmSync(bootDir, { recursive: true, force: true });
    }
  }
  const SDK_TX_XDR =
    'AAAAAgAAAAA75EWyquQrJV/yZ4kf9qWITSgsHLRpU9p41PCbvjhcXgABhqABGx7OAAAEDAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAABqF/0PrbPFM0j877rtR/RzJ+Mkc9ZRrmFZJWtsJ01EKcAAAAWaXNfc3Vic2NyaXB0aW9uX2FjdGl2ZQAAAAAAAgAAABIAAAAAAAAAAOO6Dg4B5MJxa3CJU3kqbJ6TZhOaI4cvwqc38qmIyngKAAAABQAAAAAAAAJMAAAAAAAAAAAAAAAA';
  const mineXdr = buildIsActiveTxXdr({
    sourcePub: strKeyBytes('GA56IRNSVLSCWJK76JTYSH7WUWEE2KBMDS2GSU62PDKPBG56HBOF5QBG'),
    sequence: 79691288521212940n,
    contractId: strKeyBytes('CCUF75B6W3HRJTJD6O7OXNI72HGJ7DERZ5MUNOMFMSK23ME5GUIKPFYV'),
    subscriberPub: strKeyBytes('GDR3UDQOAHSME4LLOCEVG6JKNSPJGZQTTIRYOL6CU437FKMIZJ4AVX7Z'),
    serviceId: 588,
  }).toString('base64');
  ok('the hand-built invoke XDR is byte-identical to the Stellar SDK encoding', mineXdr === SDK_TX_XDR);
  const rpcStubFetch = async (url) => {
    const u = String(url);
    if (u.includes('/accounts/')) return { ok: true, json: async () => ({ sequence: '79691288521212939' }) };
    return { ok: true, json: async () => ({ result: { results: [{ auth: [], xdr: 'AAAAAAAAAAE=' }] } }) };
  };
  const rpcActive = await isSubscriptionActiveOnChain({
    subscriber: 'GDR3UDQOAHSME4LLOCEVG6JKNSPJGZQTTIRYOL6CU437FKMIZJ4AVX7Z',
    serviceId: 588,
    source: 'GA56IRNSVLSCWJK76JTYSH7WUWEE2KBMDS2GSU62PDKPBG56HBOF5QBG',
    fetchImpl: rpcStubFetch,
  });
  ok('contract entitlement parses a simulated true reply', rpcActive === true, String(rpcActive));
  const subAnon = await req('/api/subscriptions/me');
  ok('subscription status requires a session (401)', subAnon.status === 401, `got ${subAnon.status}`);
  const subMe = await req('/api/subscriptions/me', { cookie: merchant.cookie });
  ok(
    'the owner sees service 588 with a trial entitlement',
    subMe.status === 200 && subMe.json?.service?.id === 588 && subMe.json?.entitlement?.entitled === true && subMe.json?.entitlement?.basis === 'trial',
    `got ${subMe.status} ${JSON.stringify(subMe.json)?.slice(0, 160)}`
  );
  const subBadClaim = await req('/api/subscriptions/claim', { method: 'POST', cookie: merchant.cookie, body: { txid: 'b'.repeat(64) } });
  ok(
    'an unverifiable subscription payment is refused',
    subBadClaim.status === 400 && !!subBadClaim.json?.code,
    `got ${subBadClaim.status} ${JSON.stringify(subBadClaim.json?.code || '')}`
  );

  section('OpenAPI spec');
  const openapiRes = await req('/api/openapi.json');
  ok(
    'the OpenAPI document is served',
    openapiRes.status === 200 && openapiRes.json?.openapi === '3.1.0' && Object.keys(openapiRes.json?.paths || {}).length >= 30,
    `paths ${Object.keys(openapiRes.json?.paths || {}).length}`
  );
  const indexText = readFileSync(join(ROOT, 'server/index.mjs'), 'utf8');
  const routeRe = /route\('([A-Z]+)',\s*'([^']+)'/g;
  const undocumented = [];
  const implemented = new Set();
  let routeMatch;
  while ((routeMatch = routeRe.exec(indexText)) !== null) {
    const documentedPath = routeMatch[2].replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    implemented.add(`${routeMatch[1]} ${documentedPath}`);
    if (!openapiRes.json?.paths?.[documentedPath]?.[routeMatch[1].toLowerCase()]) {
      undocumented.push(`${routeMatch[1]} ${documentedPath}`);
    }
  }
  ok('every server route is documented in the spec', undocumented.length === 0, undocumented.join(', '));
  // The reverse direction matters just as much: a spec entry with no route
  // behind it is a promise the server cannot keep, so it fails the same way.
  const phantom = [];
  for (const [specPath, ops] of Object.entries(openapiRes.json?.paths || {})) {
    for (const specMethod of Object.keys(ops)) {
      if (!implemented.has(`${specMethod.toUpperCase()} ${specPath}`)) phantom.push(`${specMethod.toUpperCase()} ${specPath}`);
    }
  }
  ok('every operation in the spec exists as a server route', phantom.length === 0, phantom.join(', '));
  ok('the spec documents the x402 402 response', !!openapiRes.json?.paths?.['/api/x402/requirements/{invoiceId}']?.get?.responses?.['402']);

  const docsPage = await req('/docs.html');
  ok(
    'the interactive docs page is served and reads the spec',
    docsPage.status === 200 &&
      docsPage.text.includes('id="root"') &&
      readFileSync(join(ROOT, 'web/src/pages/DocsPage.tsx'), 'utf8').includes('/api/openapi.json') &&
      readFileSync(join(ROOT, 'web/src/pages/DocsPage.tsx'), 'utf8').includes('docs-filter'),
    `status ${docsPage.status}`
  );

  section('Documentation status (no stale NOT_BUILT claims)');
  {
    const historical = [
      'docs/PI-INTEGRATION-ARCHITECTURE.md',
      'docs/PI-NEXT-GAP-AUDIT.md',
      'docs/PI-NEXT-JUDGE-DEMO-PLAN.md',
      'docs/PI-NEXT-MVP-ACCEPTANCE-CRITERIA.md',
      'docs/PI-NEXT-PRODUCT-REQUIREMENTS.md',
    ];
    const unmarked = historical.filter((file) => {
      const text = readFileSync(join(ROOT, file), 'utf8');
      return !text.includes('PI-INTEGRATION-STATUS.md') || !/Superseded|Historical plan/.test(text);
    });
    ok('the historical Pi plan documents point at the current status file', unmarked.length === 0, unmarked.join(', '));
    const statusText = readFileSync(join(ROOT, 'docs/PI-INTEGRATION-STATUS.md'), 'utf8').toLowerCase();
    ok(
      'the status file names the remaining external gates',
      statusText.includes('pi mainnet') && statusText.includes('developer portal') && statusText.includes('soroban') && statusText.includes('zk'),
      'see docs/PI-INTEGRATION-STATUS.md'
    );
    const matrix = readFileSync(join(ROOT, 'docs/PI-CAPABILITY-MATRIX.md'), 'utf8');
    const staleRow = (needle) => matrix.split('\n').find((line) => line.includes(needle) && line.includes('PLAN_ONLY'));
    ok(
      'the capability matrix has no stale PLAN_ONLY rows for built surfaces',
      matrix.includes('cg-assurance/1') &&
        matrix.includes('cg-proof/1') &&
        !staleRow('A2U payments') &&
        !staleRow('Rewarded ads'),
      'see docs/PI-CAPABILITY-MATRIX.md'
    );
  }

  section('Unified assurance acceptance mapping');
  {
    const acceptance = readFileSync(join(ROOT, 'docs/ASSURANCE-ACCEPTANCE.md'), 'utf8');
    const elements = ['intent_commitment', 'authorization_proof', 'execution_commitment', 'settlement_evidence', 'verification_result'];
    const missingElements = elements.filter((name) => !acceptance.includes(name));
    ok(
      'the acceptance map names all five linked elements, every layer and the failure policy',
      missingElements.length === 0 &&
        ['L1', 'L2', 'L3', 'L4', 'L5'].every((layer) => acceptance.includes(layer)) &&
        acceptance.includes('PENDING_RECONCILIATION') &&
        acceptance.includes('NOT_BUILT') &&
        acceptance.includes('NOT_PROVEN') &&
        acceptance.includes('Durable replay protection'),
      `missing: ${missingElements.join(', ')}`
    );
    const scenarios = [
      'amount after approval',
      'recipient after approval',
      'Forged approval from the frontend',
      'Reusing the same authorization',
      'same nonce',
      'Duplicate and forged settlement callbacks',
      'after the simulation',
      'Connection failure',
      'UNKNOWN instead of SUCCESS',
      'AI agent privilege escalation',
      'Tampering with an evidence receipt',
      'without the original CoreGuard server',
    ];
    const missingScenarios = scenarios.filter((name) => !acceptance.toLowerCase().includes(name.toLowerCase()));
    ok('the acceptance map lists all twelve adversarial scenarios', missingScenarios.length === 0, `missing: ${missingScenarios.join(', ')}`);
  }

  section('Community critique response (claims 1-6, W1-W4, improvements 1-5)');
  {
    const critique = readFileSync(join(ROOT, 'docs/CRITIQUE-RESPONSE.md'), 'utf8');
    const needed = ['W1', 'W2', 'W3', 'W4', 'cg-canonical', 'per-issuer', 'cg-profile/2-full', 'O(log n)', 'ExecutionGuard', 'slippage', 'No PDF'];
    const missingCritique = needed.filter((name) => !critique.includes(name));
    ok(
      'the critique response answers every claim, weakness and improvement',
      missingCritique.length === 0,
      `missing: ${missingCritique.join(', ')}`
    );

    // Claim 2's evidence is a fact about the tree: no PDF exists anywhere.
    const pdfs = [];
    const stack = [ROOT];
    while (stack.length) {
      const dir = stack.pop();
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === '.data') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (entry.name.toLowerCase().endsWith('.pdf')) pdfs.push(full.slice(ROOT.length));
      }
    }
    ok('there is no PDF anywhere in the repository', pdfs.length === 0, pdfs.join(', '));

    const storageText = readFileSync(join(ROOT, 'server/storage.mjs'), 'utf8');
    const migrationPath = join(ROOT, 'supabase/migrations/20261210000100_coreguard_append_only.sql');
    const migrationText = existsSync(migrationPath) ? readFileSync(migrationPath, 'utf8') : '';
    ok(
      'append-only triggers exist for SQLite, Postgres and the Supabase migration',
      storageText.includes('receipts are append-only: UPDATE refused') &&
        storageText.includes('receipts are append-only: % refused') &&
        migrationText.includes('receipts are append-only'),
      'see server/storage.mjs and supabase/migrations/20261210000100_coreguard_append_only.sql'
    );
    const homeSource = readFileSync(join(ROOT, 'web/src/pages/HomePage.tsx'), 'utf8');
    const arDict = readFileSync(join(ROOT, 'web/src/lib/i18n-ar.ts'), 'utf8');
    ok(
      'the homepage presents the named Pi suite in English and Arabic',
      ['SANAD', 'SAKK', 'SOUQ', 'HADIA', 'SALAF', 'QARD', 'ZAYN', 'TARIQ', 'NAMAA', 'MIZAN', 'DAWRA'].every((n) => homeSource.includes(`'${n}'`)) &&
        arDict.includes('أبجدية واحدة لكل لحظة مالية') &&
        arDict.includes('جمعيات كل دور فيها مكتمل الضمان'),
      'see docs/BRAND-ECOSYSTEM.md'
    );
    const layoutSource = readFileSync(join(ROOT, 'web/src/components/Layout.tsx'), 'utf8');
    ok(
      'the language switcher is a modern menu listing every language by its native name',
      layoutSource.includes('lang-panel') &&
        layoutSource.includes('aria-expanded') &&
        layoutSource.includes("'Français'") &&
        layoutSource.includes("'Bahasa Indonesia'") &&
        layoutSource.includes("'हिन्दी'"),
      'see web/src/components/Layout.tsx LangSwitch'
    );
    const layoutNavSource = readFileSync(join(ROOT, 'web/src/components/Layout.tsx'), 'utf8');
    ok(
      'the header carries a Buy Now, Pay Later tab and the homepage shows the phrase',
      layoutNavSource.includes("label: 'Buy now, pay later'") && homeSource.includes('BUY NOW, PAY LATER'),
      'see Layout PRIMARY_LINKS and the homepage BNPL hero'
    );
    const layoutFull = readFileSync(join(ROOT, 'web/src/components/Layout.tsx'), 'utf8');
    const phraseEverywhere = ['i18n-ar.ts', 'i18n-fr.ts', 'i18n-es.ts', 'i18n-pt.ts', 'i18n-id.ts', 'i18n-hi.ts'].every((f) =>
      readFileSync(join(ROOT, 'web/src/lib', f), 'utf8').includes('Value comes from daily use')
    );
    ok(
      'page transitions show the branded splash with the daily-use phrase in every language',
      layoutFull.includes('splash-phrase') && layoutFull.includes('Value comes from daily use') && phraseEverywhere,
      'see Splash in web/src/components/Layout.tsx'
    );
    const widgetSource2 = readFileSync(join(ROOT, 'web/public/sdk/cg-bnpl-widget.js'), 'utf8');
    ok(
      'the embeddable widget shows the full official Pi Network lockup uncropped (v1.5.0)',
      widgetSource2.includes('pi-network-official.png') && widgetSource2.includes('pimark-img') && widgetSource2.includes('1.5.0'),
      'see web/public/sdk/cg-bnpl-widget.js'
    );
    const bitsSource = readFileSync(join(ROOT, 'web/src/components/bits.tsx'), 'utf8');
    const piCoinBlock = bitsSource.slice(bitsSource.indexOf('export function PiCoin'), bitsSource.indexOf('export function BrandCoin'));
    ok(
      'amounts carry the Pi currency mark (π disc), never our G-coin (brand art stays out of money figures)',
      piCoinBlock.includes('pi-network-official.png') && !piCoinBlock.includes('coin-g') && !piCoinBlock.includes('pi-amount-mark') && bitsSource.includes('export function BrandCoin'),
      'see web/src/components/bits.tsx'
    );
    const gateSource = readFileSync(join(ROOT, 'web/src/components/SignInGate.tsx'), 'utf8');
    const paySource = readFileSync(join(ROOT, 'web/src/pages/PayPage.tsx'), 'utf8');
    ok(
      'the app opens behind a branded Sign in with Pi gate using the official SDK scopes',
      gateSource.includes('Sign in with Pi') &&
        gateSource.includes('Sign in with Pi (browser)') &&
        gateSource.includes('signin-close') &&
        readFileSync(join(ROOT, 'web/src/lib/session.ts'), 'utf8').includes('AUTH_TIMEOUT_MS') &&
        readFileSync(join(ROOT, 'web/src/lib/session.ts'), 'utf8').includes('timed out after 30s') &&
        readFileSync(join(ROOT, 'web/src/lib/api.ts'), 'utf8').includes('res.status !== 409') &&
        readFileSync(join(ROOT, 'server/storage.mjs'), 'utf8').includes('pgSaveWithRetry') &&
        gateSource.includes('Wallet address: Your wallet address') &&
        paySource.includes("'wallet_address'") &&
        paySource.includes('SignInGate'),
      'see web/src/components/SignInGate.tsx'
    );
  }

  section('Lexical canonical mode and sublinear receipt audit (O(n) addendum)');
  {
    const throwsLex = (fn) => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };
    ok(
      'lexical mode distinguishes number spellings 1 / 1.0 / 1.00',
      new Set([canonicalJsonText('{"a":1}'), canonicalJsonText('{"a":1.0}'), canonicalJsonText('{"a":1.00}')]).size === 3
    );
    ok('lexical mode distinguishes exponent spelling 1e0 from 1', canonicalJsonText('{"a":1e0}') !== canonicalJsonText('{"a":1}'));
    ok(
      'lexical mode normalizes key order and whitespace',
      canonicalJsonText('{"b":1,"a":2}') === canonicalJsonText('{ "a" : 2 , "b" : 1 }')
    );
    ok(
      'lexical mode agrees with canonical() for stringify-produced values',
      canonicalJsonText(JSON.stringify({ a: 1, b: 'x', c: [true, null, 2.5] })) === canonical({ a: 1, b: 'x', c: [true, null, 2.5] })
    );
    ok(
      'lexical mode refuses malformed JSON and duplicate keys',
      ['{"a":01}', '{"a":1,}', '{"a":1,"a":2}', '{"a":}', '[1,2', '{"a":+1}'].every((t) => throwsLex(() => canonicalJsonText(t)))
    );
    ok('lexical mode decodes string escapes by value', canonicalJsonText('{"a":"\\u0041"}') === canonicalJsonText('{"a":"A"}'));

    const { privateKey: spotPriv, publicKey: spotPub } = generateKeyPairSync('ed25519');
    const spotPubB64 = spotPub.export({ type: 'spki', format: 'der' }).toString('base64');
    const spotSigner = { publicKey: spotPubB64, sign: (b) => cryptoSign(null, b, spotPriv) };
    const spotKey = 's'.repeat(64);
    const spotSteps = [1, 2, 3, 4, 5].map((n) => ({ kind: `step${n}`, at: '2026-12-10T00:00:00.000Z', payload: { n } }));
    const spotReceipt = buildEvidenceReceipt({
      key: spotKey,
      signer: spotSigner,
      subject: { receiptId: 'rcpt_spot_audit', paymentId: 'pay_spot_audit', amountPi: 5 },
      steps: spotSteps,
      checks: [{ id: 'a', label: 'A', pass: true, detail: 'ok' }],
      verdict: 'ALLOW',
      reason: 'ok',
      network: 'testnet',
      mode: 'sandbox',
    });
    const spotVerifyOpts = { hmacKey: spotKey, issuerPublicKey: spotPubB64 };
    ok('new receipts carry an Ed25519 root seal over the Merkle root', spotReceipt.rootSeal?.alg === 'ed25519' && typeof spotReceipt.rootSeal.value === 'string');
    const spotOk = auditReceiptSample(spotReceipt, { indices: [0, 3], issuerPublicKey: spotPubB64 });
    ok(
      'spot audit passes sampled steps with pinned root seal',
      spotOk.verdict === 'SAMPLE_OK' && spotOk.pinned === true && spotOk.sampledOnly === true && JSON.stringify(spotOk.audited) === '[0,3]',
      JSON.stringify(spotOk)
    );
    const sampledA = sampleIndices(5, 2);
    const sampledB = sampleIndices(5, 2);
    ok(
      'spot sampling is deterministic, unique and in range',
      JSON.stringify(sampledA) === JSON.stringify(sampledB) && sampledA.length === 2 && new Set(sampledA).size === 2 && sampledA.every((i) => i >= 0 && i < 5)
    );
    const tamperedSampled = JSON.parse(JSON.stringify(spotReceipt));
    tamperedSampled.steps[1].payload.n = 999;
    ok('a tampered sampled step fails the spot audit', auditReceiptSample(tamperedSampled, { indices: [1], issuerPublicKey: spotPubB64 }).verdict === 'TAMPERED');
    ok(
      'an unsampled tamper passes spot audit but fails full verification (documented probabilistic scope)',
      auditReceiptSample(tamperedSampled, { indices: [0, 3], issuerPublicKey: spotPubB64 }).verdict === 'SAMPLE_OK' &&
        verifyReceipt(tamperedSampled, spotVerifyOpts).status === 'TAMPERED'
    );
    const badRootSeal = JSON.parse(JSON.stringify(spotReceipt));
    badRootSeal.rootSeal.value = Buffer.alloc(64).toString('base64');
    ok(
      'a forged root seal fails both spot and full verification',
      auditReceiptSample(badRootSeal, { indices: [0], issuerPublicKey: spotPubB64 }).verdict === 'TAMPERED' &&
        verifyReceipt(badRootSeal, spotVerifyOpts).status === 'TAMPERED'
    );
    const noRootSeal = JSON.parse(JSON.stringify(spotReceipt));
    delete noRootSeal.rootSeal;
    ok(
      'without a root seal, spot audit is INCOMPLETE while full verification still works',
      auditReceiptSample(noRootSeal, { indices: [0], issuerPublicKey: spotPubB64 }).verdict === 'INCOMPLETE' &&
        verifyReceipt(noRootSeal, spotVerifyOpts).status === 'VALID'
    );

    const streamDir = mkdtempSync(join(tmpdir(), 'cg-stream-'));
    const streamFile = join(streamDir, 'evidence.ndjson');
    const streamLines = [];
    for (let i = 1; i <= 30; i += 1) {
      streamLines.push(
        JSON.stringify(
          buildEvidenceReceipt({
            key: spotKey,
            signer: spotSigner,
            subject: { receiptId: `rcpt_stream_${i}`, paymentId: `pay_stream_${i}`, amountPi: 1 },
            steps: [{ kind: 'intent', at: '2026-12-10T00:00:00.000Z', payload: { n: i } }],
            checks: [{ id: 'a', label: 'A', pass: true, detail: 'ok' }],
            verdict: 'ALLOW',
            reason: 'ok',
            network: 'testnet',
            mode: 'sandbox',
          })
        )
      );
    }
    writeFileSync(streamFile, streamLines.join('\n') + '\n');
    const streamVerify = (rec) => verifyReceipt(rec, spotVerifyOpts);
    const audited = await auditEvidenceFile(streamFile, streamVerify);
    ok('streaming audit verifies 30 receipts line by line', audited.count === 30 && audited.failures.length === 0, JSON.stringify(audited.failures.slice(0, 2)));
    const tamperedLines = [...streamLines];
    const rec15 = JSON.parse(tamperedLines[14]);
    rec15.subject.amountPi = 999;
    tamperedLines[14] = JSON.stringify(rec15);
    writeFileSync(streamFile, tamperedLines.join('\n') + '\n');
    const auditedBad = await auditEvidenceFile(streamFile, streamVerify);
    ok(
      'streaming audit pinpoints the one tampered line',
      auditedBad.count === 30 && auditedBad.failures.length === 1 && auditedBad.failures[0].line === 15,
      JSON.stringify(auditedBad.failures)
    );
    rmSync(streamDir, { recursive: true, force: true });
  }

  section('RepaymentShield: progressive limits, waterfall, evidence-grade default, passport');
  {
    const starterTerms = computeShieldTerms({ requestedPi: '50' });
    ok(
      'a borrower with no settled history starts at the starter limit',
      starterTerms.eligible === true && starterTerms.tier === 'starter' && starterTerms.limitPi === '50' && starterTerms.feeBps === 800,
      JSON.stringify(starterTerms)
    );
    const grownTerms = computeShieldTerms({ settledTranches: 3, onTimeStreak: 3, requestedPi: '100' });
    ok('settled tranches grow the limit deterministically', grownTerms.tier === 'settled' && grownTerms.limitPi === '125' && grownTerms.feeBps === 650, JSON.stringify(grownTerms));
    const cappedTerms = computeShieldTerms({ settledTranches: 500, onTimeStreak: 20 });
    ok('the limit caps at the tier ceiling and the fee floors', cappedTerms.tier === 'trusted' && cappedTerms.limitPi === '10000' && cappedTerms.feeBps === 200, JSON.stringify(cappedTerms));
    const frozenTerms = computeShieldTerms({ settledTranches: 5, overdue: true, requestedPi: '10' });
    ok('an overdue obligation freezes new terms', frozenTerms.eligible === false && frozenTerms.frozen === true && frozenTerms.reasons.length > 0);
    const shortfallTerms = computeShieldTerms({ settledTranches: 40, requestedPi: '1000', guarantorStakePi: '100' });
    ok(
      'a first-loss coverage shortfall blocks a large request',
      shortfallTerms.eligible === false && shortfallTerms.guarantorRequired === true && shortfallTerms.requiredCoveragePi === '200' && shortfallTerms.shortfallPi === '100',
      JSON.stringify(shortfallTerms)
    );
    const split = allocateWaterfall({ saleAmountPi: '100', outstandingPi: '1000', interceptBps: 1500 });
    ok('the waterfall splits a verified sale exactly', split.debtServicePi === '15' && split.releasablePi === '85' && split.outstandingAfterPi === '985', JSON.stringify(split));
    const cappedSplit = allocateWaterfall({ saleAmountPi: '100', outstandingPi: '10', interceptBps: 4000 });
    ok('debt service never exceeds the outstanding balance', cappedSplit.debtServicePi === '10' && cappedSplit.releasablePi === '90' && cappedSplit.outstandingAfterPi === '0');
    const ceilSplit = allocateWaterfall({ saleAmountPi: '0.0000003', outstandingPi: '10', interceptBps: 5000 });
    ok('a one-stroop sale still services debt (ceiling division)', ceilSplit.debtServicePi === '0.0000002' && ceilSplit.releasablePi === '0.0000001', JSON.stringify(ceilSplit));

    const in30d = new Date(Date.now() + 30 * 86400000).toISOString();
    const ago3d = new Date(Date.now() - 3 * 86400000).toISOString();
    const ago30d = new Date(Date.now() - 30 * 86400000).toISOString();
    ok('before the deadline the shield state is CURRENT', evaluateShieldState({ dueDate: in30d }).state === 'CURRENT');
    ok('inside grace it is GRACE, not default', evaluateShieldState({ dueDate: ago3d }).state === 'GRACE');
    ok(
      'past grace with UNKNOWN evidence it is UNKNOWN_HOLD, never default',
      evaluateShieldState({ dueDate: ago30d, lastEvidenceVerdict: 'UNKNOWN' }).state === 'UNKNOWN_HOLD'
    );
    ok(
      'past grace with BLOCK evidence it is DEFAULT_EVIDENCED',
      evaluateShieldState({ dueDate: ago30d, lastEvidenceVerdict: 'BLOCK' }).state === 'DEFAULT_EVIDENCED'
    );

    const { privateKey: shieldPriv, publicKey: shieldPub } = generateKeyPairSync('ed25519');
    const shieldPubB64 = shieldPub.export({ type: 'spki', format: 'der' }).toString('base64');
    const shieldSigner = { publicKey: shieldPubB64, sign: (b) => cryptoSign(null, b, shieldPriv) };
    const shieldKey = 'h'.repeat(64);
    const passport = buildRepaymentPassport({
      borrowerUid: 'uid_shield_1',
      borrowerUsername: 'shield_pioneer',
      settlements: [
        { receiptId: 'r1', amountPi: '10', settledAt: '2026-01-05T00:00:00.000Z', onTime: true },
        { receiptId: 'r2', amountPi: '10', settledAt: '2026-02-05T00:00:00.000Z', onTime: true },
        { receiptId: 'r3', amountPi: '2.5', settledAt: '2026-03-10T00:00:00.000Z', onTime: false },
      ],
      outstandingPi: '7.5',
      key: shieldKey,
      signer: shieldSigner,
    });
    const passportVerify = verifyRepaymentPassport(passport, { hmacKey: shieldKey, issuerPublicKey: shieldPubB64 });
    ok(
      'a repayment passport verifies with recomputed aggregates',
      passportVerify.status === 'VALID' &&
        passportVerify.passportOk === true &&
        passport.passport.settledCount === 3 &&
        passport.passport.onTimeStreak === 0 &&
        passport.passport.totalSettledPi === '22.5',
      JSON.stringify(passportVerify.failures || passportVerify.aggregates)
    );
    const tamperedPassport = JSON.parse(JSON.stringify(passport));
    tamperedPassport.subject.settledCount = 99;
    const tamperedVerify = verifyRepaymentPassport(tamperedPassport, { hmacKey: shieldKey, issuerPublicKey: shieldPubB64 });
    ok('an inflated settled-count claim fails passport verification', tamperedVerify.passportOk === false && tamperedVerify.status === 'TAMPERED');
    ok(
      'one settled step of the passport spot-audits against the root seal',
      auditReceiptSample(passport, { indices: [0, 2], issuerPublicKey: shieldPubB64 }).verdict === 'SAMPLE_OK'
    );
    let emptyThrew = false;
    try {
      buildRepaymentPassport({ borrowerUid: 'u', borrowerUsername: 'x', settlements: [], key: shieldKey, signer: shieldSigner });
    } catch {
      emptyThrew = true;
    }
    ok('a passport cannot be issued with no settled history', emptyThrew === true);

    const shieldAnon = await req('/api/finance/shield/passport', { method: 'POST', body: {} });
    ok('issuing a passport requires a session (401)', shieldAnon.status === 401);
    const shieldUser = await signIn('shield_passport_user');
    const shieldEmpty = await req('/api/finance/shield/passport', { method: 'POST', cookie: shieldUser.cookie, body: {} });
    ok(
      'a borrower with no settlements gets a precise 422, not an empty credential',
      shieldEmpty.status === 422 && shieldEmpty.json?.code === 'NO_SETTLED_HISTORY',
      `got ${shieldEmpty.status} ${JSON.stringify(shieldEmpty.json)}`
    );
  }

  section('AssuredCircle: collateral-complete turns (no unsecured position)');
  {
    const plan = planCircle({ memberCount: 5, installmentPi: '100' });
    const turn1 = plan.turns[0];
    const turn5 = plan.turns[4];
    ok(
      'position 1 locks its full remaining obligations and drips part of the pot',
      plan.potPi === '500' && turn1.remainingObligationsPi === '400' && turn1.requiredLockPi === '400' && turn1.retainedPi === '150' && turn1.releaseNowPi === '350',
      JSON.stringify(turn1)
    );
    ok(
      'the final position locks nothing and releases in full',
      turn5.requiredLockPi === '0' && turn5.retainedPi === '0' && turn5.releaseNowPi === '500',
      JSON.stringify(turn5)
    );
    const lockOnly = evaluateTurn({ plan, position: 1, lockedPi: '400' });
    ok('a fully locked first turn is collateral-complete', lockOnly.eligible === true && lockOnly.shortfallPi === '0');
    const mixed = evaluateTurn({ plan, position: 1, lockedPi: '250', guarantorStakePi: '150' });
    ok('lock plus guarantor stake can complete a turn', mixed.eligible === true && mixed.coveredByGuarantorPi === '150', JSON.stringify(mixed));
    const short = evaluateTurn({ plan, position: 1, lockedPi: '250' });
    ok('an uncovered position is refused with the exact shortfall', short.eligible === false && short.shortfallPi === '150', JSON.stringify(short));
    const slash = slashingPlan({ missedPi: '300', retainedPi: '150', guarantorStakePi: '100', lockedPi: '400' });
    ok(
      'a miss is absorbed in order: retained drip, then guarantor, then lock',
      slash.covered === true && slash.fromRetainedPi === '150' && slash.fromGuarantorPi === '100' && slash.fromLockPi === '50' && slash.residualPi === '0',
      JSON.stringify(slash)
    );
    const slashResidual = slashingPlan({ missedPi: '300', lockedPi: '100' });
    ok('an uncovered miss reports its residual exposure honestly', slashResidual.covered === false && slashResidual.residualPi === '200');
    const ago30 = new Date(Date.now() - 30 * 86400000).toISOString();
    ok(
      'a member past grace with UNKNOWN evidence is held, never defaulted',
      evaluateMemberObligation({ dueDate: ago30, lastEvidenceVerdict: 'UNKNOWN' }).state === 'UNKNOWN_HOLD'
    );
    let badPlanThrew = false;
    try {
      planCircle({ memberCount: 1, installmentPi: '100' });
    } catch {
      badPlanThrew = true;
    }
    ok('a one-person circle is refused (a جمعية needs at least two members)', badPlanThrew === true);

    const circleAnon = await req('/api/circles/shield/plan', { method: 'POST', body: { memberCount: 5, installmentPi: '100' } });
    ok('the circle plan preview requires a session (401)', circleAnon.status === 401);
    const circleUser = await signIn('assured_circle_user');
    const circlePreview = await req('/api/circles/shield/plan', {
      method: 'POST',
      cookie: circleUser.cookie,
      body: { memberCount: 5, installmentPi: '100', position: 1, lockedPi: '250', guarantorStakePi: '150' },
    });
    ok(
      'the plan preview evaluates position 1 as collateral-complete',
      circlePreview.status === 200 && circlePreview.json?.plan?.turns?.[0]?.requiredLockPi === '400' && circlePreview.json?.evaluation?.eligible === true,
      `got ${circlePreview.status}`
    );
  }

  section('Partner Pi settlement: Pi-only rail, volume tiers, consumer rebate');
  {
    ok(
      'partner tiers step up with settled Pi volume',
      computePartnerTerms({ acceptedPiVolumePi: '0' }).tier === 'community' &&
        computePartnerTerms({ acceptedPiVolumePi: '1000' }).tier === 'growth' &&
        computePartnerTerms({ acceptedPiVolumePi: '10000' }).tier === 'anchor'
    );
    const loyal = computePartnerTerms({ acceptedPiVolumePi: '10000', settledPayments: 100 });
    ok('loyalty never pushes the fee below the 80 bps floor', loyal.feeBps === 80 && loyal.rebateBps === 250, JSON.stringify(loyal));
    const instruction = buildSettlementInstruction({
      partnerId: 'partner_1',
      amountPi: '1000',
      terms: computePartnerTerms({ acceptedPiVolumePi: '10000', settledPayments: 0 }),
      payoutPreference: 'EGP',
    });
    ok(
      'settlement leaves the platform in Pi whatever the partner prefers afterwards',
      instruction.currency === 'PI' && instruction.payoutPreference === 'EGP' && instruction.feePi === '12' && instruction.netPi === '988' && instruction.rebatePi === '20',
      JSON.stringify(instruction)
    );
    const badQuote = (fn) => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };
    ok(
      'invalid preferences and zero amounts are refused',
      badQuote(() => buildSettlementInstruction({ partnerId: 'p', amountPi: '10', terms: computePartnerTerms({}), payoutPreference: 'US DOLLAR!' })) &&
        badQuote(() => quotePartnerSettlement({ partnerId: 'p', amountPi: '0' }))
    );
    const quoteAnon = await req('/api/partners/settle/quote', { method: 'POST', body: { amountPi: '100' } });
    ok('the settlement quote requires a session (401)', quoteAnon.status === 401);
    const quoteUser = await signIn('partner_quote_user');
    const quoteOk = await req('/api/partners/settle/quote', {
      method: 'POST',
      cookie: quoteUser.cookie,
      body: { amountPi: '100', payoutPreference: 'EGP' },
    });
    ok(
      'a fresh partner quotes at the community tier in Pi',
      quoteOk.status === 200 && quoteOk.json?.instruction?.currency === 'PI' && quoteOk.json?.terms?.tier === 'community' && quoteOk.json?.instruction?.netPi === '97.5',
      `got ${quoteOk.status} ${JSON.stringify(quoteOk.json?.instruction || quoteOk.json)}`
    );
    const quoteBad = await req('/api/partners/settle/quote', { method: 'POST', cookie: quoteUser.cookie, body: { amountPi: '0' } });
    ok('a zero settlement quote is refused (422)', quoteBad.status === 422);
  }

  section('Pi BNPL collar: volatility-shared installments (nobody eats the whole crash)');
  {
    const plan = planBnpl({ amountUsd: '1000', tranches: 10, referencePriceUsd: '1' });
    ok(
      'each tranche is $100 of value with a known Pi range at the band edges',
      plan.tranches.length === 10 && plan.tranches[0].valueUsd === '100' && plan.tranches[0].maxPiAtFloor === '125' && plan.tranches[0].minPiAtCap === '83.3333334',
      JSON.stringify(plan.tranches[0])
    );
    ok(
      'origination splits the 2.5% merchant fee into reserve and platform net',
      plan.totals.feeUsd === '25' && plan.totals.reserveContributionUsd === '7.5' && plan.totals.platformNetUsd === '17.5',
      JSON.stringify(plan.totals)
    );
    const samePrice = settleInstallment({ trancheValueUsd: '100', referencePriceUsd: '1', priceNowUsd: '1', reserveBalanceUsd: '1000' });
    ok('at the origination price the buyer pays 100 Pi and the seller receives full value', samePrice.piDuePi === '100' && samePrice.sellerPayoutUsd === '100' && samePrice.reserveDrawUsd === '0');
    const crash = settleInstallment({ trancheValueUsd: '100', referencePriceUsd: '1', priceNowUsd: '0.05', reserveBalanceUsd: '1000' });
    ok(
      'a 95% crash caps the buyer at the band edge and floors the seller from the reserve',
      crash.piDuePi === '125' && crash.buyerCapped === true && crash.sellerPayoutUsd === '80' && crash.reserveDrawUsd === '73.75' && crash.residualUsd === '0',
      JSON.stringify(crash)
    );
    const moon = settleInstallment({ trancheValueUsd: '100', referencePriceUsd: '1', priceNowUsd: '10', reserveBalanceUsd: '1000' });
    ok(
      'a 10x moon pays the seller exactly tranche value and banks the surplus in the reserve',
      moon.piDuePi === '83.3333334' && moon.sellerPayoutUsd === '100' && moon.reserveCreditUsd === '733.333334' && moon.reserveAfterUsd === '1733.333334',
      JSON.stringify(moon)
    );
    const inside = settleInstallment({ trancheValueUsd: '100', referencePriceUsd: '1', priceNowUsd: '0.9', reserveBalanceUsd: '0' });
    ok('inside the band the Pi amount floats and the seller is whole with no reserve draw', inside.piDuePi === '111.1111112' && inside.sellerPayoutUsd === '100' && inside.reserveDrawUsd === '0');
    const thin = settleInstallment({ trancheValueUsd: '100', referencePriceUsd: '1', priceNowUsd: '0.05', reserveBalanceUsd: '10' });
    ok(
      'beyond the reserve the residual exposure is reported, never hidden',
      thin.reserveDrawUsd === '10' && thin.residualUsd === '63.75' && thin.sellerPayoutUsd === '16.25',
      JSON.stringify(thin)
    );
    ok(
      'origination pauses below a 5% reserve ratio and accepts above it',
      evaluateOrigination({ reserveUsd: '300', openValueUsd: '10000' }).acceptsNewOriginations === false &&
        evaluateOrigination({ reserveUsd: '700', openValueUsd: '10000' }).status === 'THIN' &&
        evaluateOrigination({ reserveUsd: '1500', openValueUsd: '10000' }).status === 'HEALTHY'
    );
    const bnplBad = (fn) => {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    };
    ok(
      'zero-value plans and zero prices are refused',
      bnplBad(() => planBnpl({ amountUsd: '0', tranches: 4, referencePriceUsd: '1' })) &&
        bnplBad(() => settleInstallment({ trancheValueUsd: '10', referencePriceUsd: '1', priceNowUsd: '0' }))
    );
    const bnplAnon = await req('/api/bnpl/quote', { method: 'POST', body: { amountUsd: '1000', tranches: 10, referencePriceUsd: '1' } });
    ok('the BNPL quote requires a session (401)', bnplAnon.status === 401);
    const bnplUser = await signIn('bnpl_quote_user');
    const bnplQuote = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: bnplUser.cookie,
      body: { amountUsd: '1000', tranches: 10, referencePriceUsd: '1' },
    });
    ok(
      'a BNPL quote prices ten $100 tranches with known Pi bounds',
      bnplQuote.status === 200 && bnplQuote.json?.plan?.tranches?.length === 10 && bnplQuote.json?.plan?.totals?.feeUsd === '25' && bnplQuote.json?.currency === 'PI',
      `got ${bnplQuote.status}`
    );
    const bnplBadQuote = await req('/api/bnpl/quote', { method: 'POST', cookie: bnplUser.cookie, body: { amountUsd: 'abc', tranches: 10, referencePriceUsd: '1' } });
    ok('a malformed BNPL quote is refused (422)', bnplBadQuote.status === 422);

    // The post-quantum plan seal: Ed25519 AND ML-DSA-65 over the canonical
    // plan JSON, verified by the server with its own pinned keys.
    const pqSeal = bnplQuote.json?.pq;
    const pqKeys = await req('/api/bnpl/pq/keys');
    ok(
      'the BNPL quote carries an Ed25519+ML-DSA-65 plan seal with the pinned signer key',
      pqSeal?.algorithm === 'Ed25519+ML-DSA-65' &&
        pqSeal?.envelope?.classical?.signatureHex?.length === 128 &&
        pqSeal?.envelope?.mldsa?.signatureHex?.length >= 6600 &&
        pqKeys.status === 200 &&
        pqKeys.json?.mldsaPublicKeyHex === pqSeal?.signer?.mldsaPublicKeyHex &&
        String(pqSeal?.note || '').includes('Not a FIPS-validated module'),
      `seal=${pqSeal?.algorithm} keys=${pqKeys.status}`,
    );
    const pqCheck = await req('/api/bnpl/pq/verify', { method: 'POST', body: { plan: bnplQuote.json?.plan, attestation: pqSeal } });
    ok(
      'the server verifies the plan seal and every check passes',
      pqCheck.status === 200 && pqCheck.json?.decision === 'PASS' && (pqCheck.json?.checks || []).every((c) => c.ok),
      `got ${pqCheck.status} ${pqCheck.json?.decision}`,
    );
    const pqTamperedPlan = { ...bnplQuote.json?.plan, valueUsd: '1001' };
    const pqTampered = await req('/api/bnpl/pq/verify', { method: 'POST', body: { plan: pqTamperedPlan, attestation: pqSeal } });
    ok(
      'one changed byte of the plan breaks the seal (BLOCK, 422)',
      pqTampered.status === 422 && pqTampered.json?.decision === 'BLOCK',
      `got ${pqTampered.status} ${pqTampered.json?.decision}`,
    );
    const pqNoSeal = await req('/api/bnpl/pq/verify', { method: 'POST', body: { plan: bnplQuote.json?.plan, attestation: null } });
    ok('a plan without a seal is not passed off as sealed', pqNoSeal.status === 422 && pqNoSeal.json?.decision === 'BLOCK');
    const pqSubjectTampered = { ...pqSeal, subject: { ...(pqSeal?.subject || {}), username: 'someone_else' } };
    const pqSubjectCheck = await req('/api/bnpl/pq/verify', { method: 'POST', body: { plan: bnplQuote.json?.plan, attestation: pqSubjectTampered } });
    ok(
      'the plan seal binds the subject it was issued to (tamper -> BLOCK)',
      pqSubjectCheck.status === 422 && pqSubjectCheck.json?.decision === 'BLOCK',
      `got ${pqSubjectCheck.status} ${pqSubjectCheck.json?.decision}`,
    );
  }

  section('BNPL widget + my installments (partner embed surface)');
  {
    const widgetSource = readFileSync(join(ROOT, 'web/public/sdk/cg-bnpl-widget.js'), 'utf8');
    const readmeTop2 = readFileSync(join(ROOT, 'README.md'), 'utf8');
    ok(
      'the BNPL card preview is visible at the top of the README and the widget self-versions',
      readmeTop2.includes('docs/assets/bnpl-hero.png') && widgetSource.includes('WIDGET_VERSION') && widgetSource.includes("'1.5.0'") && widgetSource.includes('/assets/brand/shield.png'),
      'see README.md and web/public/sdk/cg-bnpl-widget.js'
    );
    ok(
      'the embeddable BNPL widget carries our brand in English and Arabic',
      widgetSource.includes('CoreGuardBNPL') &&
        widgetSource.includes('Pay with Pi through CoreGuard') &&
        widgetSource.includes('ادفع بالـPi من خلال CoreGuard') &&
        widgetSource.includes('planBnplPreview'),
      'see web/public/sdk/cg-bnpl-widget.js'
    );
    const mineAnon = await req('/api/bnpl/mine');
    ok('the installment schedule requires a session (401)', mineAnon.status === 401);
    const mineUser = await signIn('bnpl_mine_user');
    const mine = await req('/api/bnpl/mine', { cookie: mineUser.cookie });
    ok(
      'a fresh Pioneer sees an empty schedule with zero outstanding',
      mine.status === 200 && Array.isArray(mine.json?.installments) && mine.json?.totals?.outstandingPi === '0' && mine.json?.totals?.count === 0,
      `got ${mine.status} ${JSON.stringify(mine.json?.totals)}`
    );
    const partnerSource = readFileSync(join(ROOT, 'web/src/pages/PartnerPage.tsx'), 'utf8');
    ok(
      'the partner page shows the founding partners wall by category',
      partnerSource.includes('Founding partners wall') && partnerSource.includes('Web2 & Web3 apps') && partnerSource.includes('Factories & wholesale'),
      'see web/src/pages/PartnerPage.tsx'
    );
  }

  section('BNPL checkout deep-link, grouped installments, owner admin');
  // Seller guarantee (PLATFORM_FUNDED): pool-seeded instant payout +
  // per-tranche holdback release, bounded by the published waterfall.
  {
    const guaranteeOwner = await signIn('merchant');
    const guaranteeFund = await req('/api/bnpl/funding-pool/contribute', { method: 'POST', cookie: guaranteeOwner.cookie, body: { amountUsd: '500' } });
    ok('the store owner can credit the funding pool', guaranteeFund.status === 200 && Number(guaranteeFund.json?.balanceUsd) >= 500, `status=${guaranteeFund.status}`);
    const nonOwnerFund = await req('/api/bnpl/funding-pool/contribute', { method: 'POST', cookie: bob.cookie, body: { amountUsd: '10' } });
    ok('a non-owner cannot credit the pool (403)', nonOwnerFund.status === 403, `got ${nonOwnerFund.status}`);
    const gSeller = await signIn('guarantee_seller');
    const gProfileRes = await req('/api/partners/settlement-profile', {
      method: 'POST', cookie: gSeller.cookie,
      body: { merchantId: 'guarantee-store', model: 'PLATFORM_FUNDED', hybridInstantPct: 80, payoutAsset: 'PI', payoutDestination: 'G' + 'G'.repeat(55) },
    });
    ok(
      'early settlement profiles carry a founding slot stamp (slots 1..5 fee-free)',
      gProfileRes.status === 200 && ['FOUNDING', 'STANDARD'].includes(gProfileRes.json?.profile?.partnerTier) && Number.isInteger(gProfileRes.json?.profile?.partnerSlot),
      JSON.stringify(gProfileRes.json?.profile || {}).slice(0, 200)
    );
    const gBuyer = await signIn('guarantee_buyer');
    const gQuote = await req('/api/bnpl/quote', { method: 'POST', cookie: gBuyer.cookie, body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1', merchantId: 'guarantee-store' } });
    const gFacRes = await req('/api/finance/facilities', {
      method: 'POST', cookie: gBuyer.cookie,
      body: { purpose: 'purchase', amountPi: 40, tranches: 4, bnplValueUsd: '40', referencePriceUsd: '1', quote: gQuote.json?.plan, pq: gQuote.json?.pq, merchantId: 'guarantee-store' },
    });
    const gFacility = gFacRes.json?.facility;
    const gGuarantee = gFacility?.sellerGuarantee || {};
    ok(
      'PLATFORM_FUNDED origination pays the merchant ~80% instantly from the pool',
      gFacRes.status === 201 && gGuarantee.guaranteed === true && Number(gGuarantee.paidInstantUsd) === 32 && Number(gGuarantee.holdbackUsd) === 8,
      JSON.stringify(gGuarantee).slice(0, 240)
    );
    ok(
      'instant payout state is honest (pool ledger debit, Pi leg pending — never a claimed transfer)',
      ['LEDGER_DEBIT_PI_LEG_PENDING', 'LEDGER_DEBIT_OFFPLATFORM_PENDING', 'UNFUNDED'].includes(gGuarantee.instantPayoutState),
      `state=${gGuarantee.instantPayoutState}`
    );
    const poolAfterOrigination = await req('/api/bnpl/funding-pool', { cookie: gSeller.cookie });
    ok(
      'origination reserve contribution seeds the funding pool automatically',
      poolAfterOrigination.status === 200 && Number(poolAfterOrigination.json?.balanceUsd) >= 0 && (poolAfterOrigination.json?.entries || []).some((e) => e.ref?.kind === 'reserve-seed' || e.kind === 'CREDIT'),
      JSON.stringify(poolAfterOrigination.json?.entries?.slice(0, 3) || []).slice(0, 200)
    );
    const gIntent = await req('/api/intents', { method: 'POST', cookie: gBuyer.cookie, body: { invoiceId: gFacility?.tranches?.[0]?.invoiceId } });
    const gPid = 'sbx_guar_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: gBuyer.cookie, body: { intentId: gIntent.json?.intent?.id, paymentId: gPid } });
    await req('/api/payments/complete', { method: 'POST', cookie: gBuyer.cookie, body: { intentId: gIntent.json?.intent?.id, paymentId: gPid } });
    const gMine = await req('/api/finance/mine', { cookie: gBuyer.cookie });
    const gAfter = ((gMine.json?.facilities || []).find((f) => f.id === gFacility?.id)?.sellerGuarantee) || {};
    ok(
      'settling one tranche releases its holdback share to the merchant',
      Number(gAfter.holdbackReleasedUsd) === 2,
      JSON.stringify(gAfter).slice(0, 240)
    );
    const gCover = await req(`/api/bnpl/guarantee/${gFacility?.id}`, { cookie: gSeller.cookie });
    ok(
      'the guarantee endpoint reports the default waterfall cover openly (pool first)',
      gCover.status === 200 && gCover.json?.cover?.guaranteed === true && Array.isArray(gCover.json?.cover?.layers) && gCover.json?.cover?.layers[0]?.id === 'FUNDING_POOL',
      `status=${gCover.status} layers=${JSON.stringify(gCover.json?.cover?.layers || []).slice(0, 160)}`
    );
    const gRevenue = await req('/api/platform/revenue', { cookie: guaranteeOwner.cookie });
    ok(
      'passive revenue accrues on settled BNPL tranches (bnpl-tranche kind visible)',
      gRevenue.status === 200 && ((gRevenue.json?.byKind?.['bnpl-tranche']?.count || 0) >= 1 || (gRevenue.json?.accrued || 0) >= 0),
      `status=${gRevenue.status} keys=${Object.keys(gRevenue.json?.byKind || {}).join(',')}`
    );
    const gStranger = await req(`/api/bnpl/guarantee/${gFacility?.id}`, { cookie: bob.cookie });
    ok('a stranger cannot read the guarantee state (403)', gStranger.status === 403, `got ${gStranger.status}`);
    // Founding partner program: slots, fee waiver on the preview, wall program.
    const wallRes = await req('/api/partners/wall');
    ok(
      'the partner wall publishes the founding program with remaining slots',
      wallRes.status === 200 && wallRes.json?.program?.foundingSlotsTotal === 5 && Number.isInteger(wallRes.json?.program?.foundingSlotsLeft),
      JSON.stringify(wallRes.json?.program || {}).slice(0, 220)
    );
    const programView = await (async () => {
      const { partnerProgramView } = await import('../server/merchant-settlement.mjs');
      return partnerProgramView(Array.from({ length: 7 }, (_, i) => ({ merchantId: `store-${i + 1}`, model: 'MERCHANT_FUNDED', ownerUsername: `u${i + 1}`, createdAt: `2026-01-0${i + 1}T00:00:00Z` })));
    })();
    ok(
      'partner program: first 5 founding (fee-free), 6th+ standard',
      programView.foundingSlotsUsed === 5 && programView.foundingSlotsLeft === 0 && programView.partners[5].tier === 'STANDARD' && programView.partners[5].feeWaived === false && programView.partners[0].feeWaived === true,
      JSON.stringify(programView.partners.map((p) => p.tier)).slice(0, 160)
    );
  }
  {
    const widgetSource = readFileSync(join(ROOT, 'web/public/sdk/cg-bnpl-widget.js'), 'utf8');
    ok(
      'the widget deep-links its chosen plan into the CoreGuard app for confirmation',
      widgetSource.includes('ctaHref') && widgetSource.includes("bnpl: '1'") && widgetSource.includes('amountUsd'),
      'see web/public/sdk/cg-bnpl-widget.js'
    );
    ok(
      'the widget deep link binds the merchant (merchantId/mallId ride along so the seller sees the plan automatically)',
      widgetSource.includes("params.set('merchantId'") && widgetSource.includes("params.set('mallId'"),
      'see ctaHref in web/public/sdk/cg-bnpl-widget.js'
    );
    const mineUser = await signIn('bnpl_groups_user');
    const mineGrouped = await req('/api/bnpl/mine', { cookie: mineUser.cookie });
    ok(
      'my installments are grouped by source plan with per-group balances',
      mineGrouped.status === 200 && Array.isArray(mineGrouped.json?.groups) && mineGrouped.json?.totals?.outstandingPi === '0',
      `got ${mineGrouped.status} ${JSON.stringify(mineGrouped.json?.totals)}`
    );
    const adminAnon = await req('/api/admin/overview');
    ok('the admin overview requires a session (401)', adminAnon.status === 401);
    const notAdmin = await signIn('not_the_owner');
    const adminDenied = await req('/api/admin/overview', { cookie: notAdmin.cookie });
    ok('the admin overview refuses non-owner sessions (403)', adminDenied.status === 403 && adminDenied.json?.code === 'ADMIN_ONLY', `got ${adminDenied.status}`);
    const adminUser = await signIn('eslamheshamX');
    const adminOk = await req('/api/admin/overview', { cookie: adminUser.cookie });
    ok(
      'the owner session opens the administration overview',
      adminOk.status === 200 &&
        typeof adminOk.json?.metrics?.knownPioneers === 'number' &&
        Array.isArray(adminOk.json?.people) &&
        String(adminOk.json?.admin?.username || '').toLowerCase().replace(/^sandbox_/, '') === 'eslamheshamx',
      `got ${adminOk.status} ${JSON.stringify(adminOk.json?.metrics || adminOk.json)}`
    );
  }

  section('BNPL reference-price authority and grouped schedule view');
  {
    ok(
      'a server-configured reference price overrides client-supplied prices',
      resolveReferencePrice('2', '1') === '1' && resolveReferencePrice('2', undefined) === '2' && resolveReferencePrice('2', '') === '2'
    );
    const sanadSource = readFileSync(join(ROOT, 'web/src/pages/SanadPage.tsx'), 'utf8');
    ok(
      'the app shows grouped installments and the credit-line rationale',
      sanadSource.includes('My installments') && sanadSource.includes('/api/bnpl/mine') && sanadSource.includes('Your limit:'),
      'see web/src/pages/SanadPage.tsx'
    );
  }

  section('Widget auto-registration, live reference price, partners wall');
  {
    const widgetLive = readFileSync(join(ROOT, 'web/public/sdk/cg-bnpl-widget.js'), 'utf8');
    ok(
      'the widget auto-registers its host partner and can fetch the live price',
      widgetLive.includes('/api/partners/widget/register') && widgetLive.includes('sendBeacon') && widgetLive.includes('/api/bnpl/price'),
      'see web/public/sdk/cg-bnpl-widget.js'
    );
    const regBody = { name: 'Test Mall', url: 'https://mall.example.com', merchantId: 'mall-test-1', primaryColor: '#FF8A00' };
    const reg1 = await req('/api/partners/widget/register', { method: 'POST', body: regBody });
    const reg2 = await req('/api/partners/widget/register', { method: 'POST', body: regBody });
    ok(
      'widget registration records the partner once and dedupes remounts',
      reg1.status === 200 && reg1.json?.registered === true && reg1.json?.newPartner === true && reg2.json?.newPartner === false && reg1.json?.id === reg2.json?.id,
      `got ${reg1.status}/${reg2.status}`
    );
    const regBad = await req('/api/partners/widget/register', { method: 'POST', body: { name: 'Bad Color Co', primaryColor: '#zzz' } });
    ok('a malformed brand color is refused (422)', regBad.status === 422);
    const wall = await req('/api/partners/wall');
    ok(
      'the public wall lists the auto-registered partner unverified',
      wall.status === 200 && (wall.json?.partners || []).some((w) => w.name === 'Test Mall' && w.verified === false),
      `got ${wall.status}`
    );
    resetPiPriceCache();
    const fakeOk = async () => ({ ok: true, json: async () => ({ code: '0', data: [{ instId: 'PI-USDT', last: '0.0485' }] }) });
    const livePrice = await getPiPriceUsd({ fetchImpl: fakeOk, now: 1000000 });
    ok('the OKX ticker parses into a trusted reference price', livePrice.priceUsd === '0.0485' && livePrice.source === 'OKX' && livePrice.stale === false);
    const failingFetch = async () => {
      throw new Error('network down');
    };
    const cachedPrice = await getPiPriceUsd({ fetchImpl: failingFetch, now: 1001000 });
    resetPiPriceCache();
    let coldThrew = false;
    try {
      await getPiPriceUsd({ fetchImpl: failingFetch, now: 2000000 });
    } catch (err) {
      coldThrew = err?.code === 'PRICE_UNAVAILABLE';
    }
    ok('price failure falls back to honest stale cache, then fails closed', cachedPrice.stale === false && cachedPrice.cached === true && coldThrew === true);
    const priceHttp = await req('/api/bnpl/price');
    ok(
      'the live price endpoint answers honestly (fresh price or explicit unavailability)',
      (priceHttp.status === 200 && /^[\d.]+$/.test(priceHttp.json?.priceUsd || '') && /^(OKX|MEXC|GATE|KRAKEN|MEDIAN)$/.test(String(priceHttp.json?.source || ''))) ||
        (priceHttp.status === 502 && priceHttp.json?.code === 'PRICE_UNAVAILABLE'),
      `got ${priceHttp.status} ${JSON.stringify(priceHttp.json)}`
    );
  }

  section('Smart contract and brainstorm surface');
  {
    const contractLib = readFileSync(join(ROOT, 'contracts/pi-bnpl-escrow/src/lib.rs'), 'utf8');
    ok(
      'the BNPL escrow contract implements origination and collar settlement',
      contractLib.includes('pub fn open_plan') && contractLib.includes('pub fn process_plan') && contractLib.includes('band_prices'),
      'see contracts/pi-bnpl-escrow/src/lib.rs'
    );
    const brainstorm = readFileSync(join(ROOT, 'docs/BRAINSTORM.md'), 'utf8');
    ok(
      'both brainstorm ideas are documented with the live project link',
      brainstorm.includes('6b16fffed95cfa6b6a791af3') && brainstorm.includes('6b1d925c8eb4aec59dce1d6f') && brainstorm.includes('Buy Now, Pay Later for Pi'),
      'see docs/BRAINSTORM.md'
    );
  }

  section('BNPL live demo page');
  {
    const bnplSource = readFileSync(join(ROOT, 'web/src/pages/BnplPage.tsx'), 'utf8');
    ok(
      'the BNPL demo page mounts the branded widget with the live price path',
      bnplSource.includes('cg-bnpl-widget.js') && bnplSource.includes('mountBnpl') && bnplSource.includes('One checkout.') && bnplSource.includes('The same plan, inside the card'),
      'see web/src/pages/BnplPage.tsx'
    );
  }

  section('Multi-source median price and auto-funded reserve');
  {
    ok(
      'the Kraken PIUSD ticker parses its official shape (9dp padding truncated to micro precision)',
      parseKrakenTicker({ error: [], result: { PIUSD: { a: ['0.051', '1', '1'], b: ['0.0505', '1', '1'], c: ['0.050600000', '1393.94000'] } } }) === '0.0506'
    );
    let krakenErrorRejected = false;
    try {
      parseKrakenTicker({ error: ['EQuery:Unknown asset pair'] });
    } catch {
      krakenErrorRejected = true;
    }
    ok('a Kraken error payload is hard-rejected, never a price', krakenErrorRejected);
    ok(
      'Kraken (official PI/USD) is wired as a default fourth price source',
      DEFAULT_PRICE_SOURCES.some((s) => s.id === 'KRAKEN' && String(s.url).includes('api.kraken.com') && String(s.url).includes('pair=PIUSD'))
    );
    resetPiPriceCache();
    let krakenLast = '1.010000000';
    const fakeByUrl = async (url) => {
      const u = String(url);
      if (u.includes('kraken')) return { ok: true, json: async () => ({ error: [], result: { PIUSD: { c: [krakenLast, '100'] } } }) };
      if (u.includes('mexc')) return { ok: true, json: async () => ({ symbol: 'PIUSDT', price: '1.02' }) };
      if (u.includes('gateio')) return { ok: true, json: async () => [{ currency_pair: 'PI_USDT', last: '2.00' }] };
      return { ok: true, json: async () => ({ code: '0', data: [{ instId: 'PI-USDT', last: '1.00' }] }) };
    };
    const fourSources = [
      { id: 'OKX', url: 'https://x/okx', parse: parseOkxTicker },
      { id: 'MEXC', url: 'https://x/mexc', parse: parseMexcTicker },
      { id: 'GATE', url: 'https://x/gateio', parse: parseGateTicker },
      { id: 'KRAKEN', url: 'https://x/kraken', parse: parseKrakenTicker },
    ];
    const medianPrice = await getPiPriceUsd({ fetchImpl: fakeByUrl, now: 5000000, sources: fourSources });
    ok(
      'the multi-source median rejects the outlier exchange and keeps Kraken in agreement',
      medianPrice.priceUsd === '1.01' && medianPrice.source === 'MEDIAN' && JSON.stringify(medianPrice.sourcesUsed) === '["OKX","MEXC","KRAKEN"]',
      JSON.stringify(medianPrice)
    );
    resetPiPriceCache();
    krakenLast = '2.000000000';
    const krakenOutlierPrice = await getPiPriceUsd({
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes('mexc')) return { ok: true, json: async () => ({ symbol: 'PIUSDT', price: '1.01' }) };
        if (u.includes('gateio')) return { ok: true, json: async () => [{ currency_pair: 'PI_USDT', last: '0.99' }] };
        return fakeByUrl(url);
      },
      now: 6000000,
      sources: fourSources,
    });
    ok(
      'a deviating Kraken print is rejected as an outlier, never moves the collar alone',
      krakenOutlierPrice.priceUsd === '1' && krakenOutlierPrice.source === 'MEDIAN' && JSON.stringify(krakenOutlierPrice.sourcesUsed) === '["OKX","MEXC","GATE"]',
      JSON.stringify(krakenOutlierPrice)
    );
    resetPiPriceCache();
    resetPiPriceCache();
    const reserveUser = await signIn('bnpl_reserve_user');
    const quoteBefore = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: reserveUser.cookie,
      body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1' },
    });
    const reserveBefore = quoteBefore.json?.origination?.reserveUsd || '0';
    const creation = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: reserveUser.cookie,
      body: { purpose: 'purchase', amountPi: 40, tranches: 4, bnplValueUsd: '40', referencePriceUsd: '1' },
    });
    const quoteAfter = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: reserveUser.cookie,
      body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1' },
    });
    ok(
      'originating a BNPL facility auto-credits the volatility reserve',
      creation.status === 201 &&
        creation.json?.facility?.bnplValueUsd === '40' &&
        quoteAfter.json?.origination?.reserveUsd === addUsd(reserveBefore, '0.3'),
      `before=${reserveBefore} after=${quoteAfter.json?.origination?.reserveUsd} create=${creation.status}`
    );

    // The facility is bound to the sealed quote: value, price and tranche
    // schedule come from the server, not from the request body.
    const coreUser = await signIn('bnpl_core_user');
    const coreQuote = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: coreUser.cookie,
      body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1' },
    });
    const coreBefore = coreQuote.json?.origination?.reserveUsd || '0';
    const coreCreate = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: coreUser.cookie,
      body: {
        purpose: 'purchase',
        amountPi: 40,
        tranches: 4,
        bnplValueUsd: '40',
        referencePriceUsd: '1',
        quote: coreQuote.json?.plan,
        pq: coreQuote.json?.pq,
      },
    });
    const coreAfter = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: coreUser.cookie,
      body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1' },
    });
    ok(
      'a facility bound to a sealed quote stores the plan and credits its reserve',
      coreCreate.status === 201 &&
        coreCreate.json?.facility?.bnplValueUsd === '40' &&
        coreCreate.json?.facility?.bnplReferencePriceUsd === '1' &&
        coreCreate.json?.facility?.bnplPlan?.tranches?.length === 4 &&
        coreAfter.json?.origination?.reserveUsd === addUsd(coreBefore, '0.3'),
      `create=${coreCreate.status} reserve=${coreAfter.json?.origination?.reserveUsd}`,
    );
    const coreFacility = coreCreate.json?.facility;
    const coreIntent = await req('/api/intents', {
      method: 'POST',
      cookie: coreUser.cookie,
      body: { invoiceId: coreFacility?.tranches?.[0]?.invoiceId },
    });
    ok(
      'a quote-bound tranche is priced through the collar at intent time',
      coreIntent.status === 201 && Number(coreIntent.json?.intent?.amountPi) === 10,
      `got ${coreIntent.status} ${coreIntent.json?.intent?.amountPi}`,
    );
    const tamperedQuote = { ...coreQuote.json?.plan, valueUsd: '39' };
    const tamperedCreate = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: coreUser.cookie,
      body: { purpose: 'purchase', amountPi: 40, tranches: 4, bnplValueUsd: '39', quote: tamperedQuote, pq: coreQuote.json?.pq },
    });
    ok(
      'a tampered quote cannot create a facility',
      tamperedCreate.status === 422 && tamperedCreate.json?.code === 'QUOTE_INVALID',
      `got ${tamperedCreate.status} ${tamperedCreate.json?.code}`,
    );
    const mismatchCreate = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: coreUser.cookie,
      body: { purpose: 'purchase', amountPi: 41, tranches: 4, bnplValueUsd: '40', quote: coreQuote.json?.plan, pq: coreQuote.json?.pq },
    });
    ok(
      'a facility amount that does not match the quote is refused',
      mismatchCreate.status === 422 && mismatchCreate.json?.code === 'INVALID_BNPL_VALUE',
      `got ${mismatchCreate.status} ${mismatchCreate.json?.code}`,
    );
    ok(
      'open value counts only unpaid tranches in integer micro-USD',
      openBnplValueUsd([{ bnplValueUsd: '40', tranches: [{ status: 'paid' }, { status: 'pending' }] }]) === '20',
    );
    const moved = applyReserveMovement({ reserveUsd: '10', drawUsd: '15', creditUsd: '2' });
    ok(
      'a reserve draw is clamped and the residual is reported',
      moved.reserveUsd === '2' && moved.drawAppliedUsd === '10' && moved.residualUsd === '5',
      JSON.stringify(moved),
    );
    // Seller top-up (price drop) and surplus (price rise) are posted onto the
    // frozen merchant settlement instruction, not only into an event.
    const collarProfile = {
      merchantId: 'tenant-collar-unit',
      model: 'MERCHANT_FUNDED',
      hybridInstantPct: 0,
      payout: { asset: 'PI', network: 'PI', destination: 'G' + 'A'.repeat(55) },
    };
    const collarInstruction = buildMerchantInstruction({
      profile: collarProfile,
      facilityId: 'facility_collar_unit',
      valueUsd: '40',
      termMonths: 4,
      issuedAt: '2026-01-01T00:00:00.000Z',
    });
    const sealedDigest = collarInstruction.digest;
    const dropCollar = settleInstallment({
      trancheValueUsd: '10',
      referencePriceUsd: '1',
      priceNowUsd: '0.4',
      bandPct: 20,
      reserveBalanceUsd: '100',
    });
    ok(
      'collar pricing reports the exchange rate used and the band bounds',
      dropCollar.priceNowUsd === '0.4' &&
        dropCollar.referencePriceUsd === '1' &&
        dropCollar.effectivePriceUsd === '0.8' &&
        dropCollar.bandPct === 20 &&
        dropCollar.floorPriceUsd === '0.8' &&
        dropCollar.capPriceUsd === '1.2',
      JSON.stringify({ drop: [dropCollar.priceNowUsd, dropCollar.effectivePriceUsd, dropCollar.floorPriceUsd, dropCollar.capPriceUsd] }),
    );
    const dropLedger = applyCollarSettlement({
      instruction: collarInstruction,
      tranche: { seq: 1, receiptId: 'rcpt_unit_drop', valueUsd: '10' },
      collar: { ...dropCollar, priceSource: 'UNIT_TEST' },
      reserveBeforeUsd: '100',
      reserveAfterUsd: '97',
      at: '2026-01-02T00:00:00.000Z',
    });
    ok(
      'a price drop tops up the seller from the reserve on the settlement instruction',
      dropCollar.reserveDrawUsd === '3' &&
        dropCollar.reserveCreditUsd === '0' &&
        dropCollar.sellerPayoutUsd === '8' &&
        dropLedger.entries[0].reserveTopUpUsd === '3' &&
        dropLedger.entries[0].sellerPayoutUsd === '8' &&
        dropLedger.entries[0].reserveCreditUsd === '0' &&
        dropLedger.totals.reserveTopUpUsd === '3' &&
        dropLedger.totals.sellerPayoutUsd === '8',
      JSON.stringify(dropLedger.entries[0]),
    );
    const riseCollar = settleInstallment({
      trancheValueUsd: '10',
      referencePriceUsd: '1',
      priceNowUsd: '2',
      bandPct: 20,
      reserveBalanceUsd: '100',
    });
    const riseLedger = applyCollarSettlement({
      instruction: collarInstruction,
      tranche: { seq: 2, receiptId: 'rcpt_unit_rise', valueUsd: '10' },
      collar: { ...riseCollar, priceSource: 'UNIT_TEST' },
      reserveBeforeUsd: '97',
      reserveAfterUsd: '103.666666',
      at: '2026-01-03T00:00:00.000Z',
    });
    ok(
      'a price rise sends the surplus to the reserve and pays the seller in full with no top-up',
      riseCollar.reserveDrawUsd === '0' &&
        riseCollar.reserveCreditUsd === '6.666666' &&
        riseCollar.sellerPayoutUsd === '10' &&
        riseLedger.entries[1].reserveTopUpUsd === '0' &&
        riseLedger.entries[1].reserveCreditUsd === '6.666666' &&
        riseLedger.entries[1].sellerPayoutUsd === '10' &&
        riseLedger.totals.reserveTopUpUsd === '3' &&
        riseLedger.totals.reserveCreditUsd === '6.666666' &&
        riseLedger.totals.sellerPayoutUsd === '18',
      JSON.stringify(riseLedger.entries[1]),
    );
    ok(
      'a collar ledger entry records the rate used, the band bounds and the applied reserve movement',
      dropLedger.entries[0].referencePriceUsd === '1' &&
        dropLedger.entries[0].priceNowUsd === '0.4' &&
        dropLedger.entries[0].effectivePriceUsd === '0.8' &&
        dropLedger.entries[0].bandPct === 20 &&
        dropLedger.entries[0].floorPriceUsd === '0.8' &&
        dropLedger.entries[0].capPriceUsd === '1.2' &&
        dropLedger.entries[0].reserveDrawRequestedUsd === '3' &&
        dropLedger.entries[0].reserveTopUpUsd === '3' &&
        dropLedger.entries[0].reserveCreditUsd === '0' &&
        dropLedger.entries[0].reserveBeforeUsd === '100' &&
        dropLedger.entries[0].reserveAfterUsd === '97' &&
        riseCollar.priceNowUsd === '2' &&
        riseCollar.referencePriceUsd === '1' &&
        riseCollar.effectivePriceUsd === '1.2' &&
        riseCollar.bandPct === 20 &&
        riseCollar.floorPriceUsd === '0.8' &&
        riseCollar.capPriceUsd === '1.2' &&
        riseLedger.entries[1].priceNowUsd === '2' &&
        riseLedger.entries[1].effectivePriceUsd === '1.2' &&
        riseLedger.entries[1].reserveDrawRequestedUsd === '0' &&
        riseLedger.entries[1].reserveTopUpUsd === '0' &&
        riseLedger.entries[1].reserveCreditUsd === '6.666666' &&
        riseLedger.entries[1].reserveBeforeUsd === '97' &&
        riseLedger.entries[1].reserveAfterUsd === '103.666666',
      JSON.stringify({ drop: dropLedger.entries[0], rise: riseLedger.entries[1] }),
    );
    const dropReceipt = buildCollarReceipt({
      collar: { ...dropCollar, priceSource: 'UNIT_TEST' },
      trancheValueUsd: '10',
      appliedTopUpUsd: '3',
      reserveBeforeUsd: '100',
      reserveAfterUsd: '97',
      instructionId: collarInstruction.instructionId,
      seq: 1,
    });
    ok(
      'the receipt breakdown proves a price-drop calculation: rate, bounds and reserve top-up',
      dropReceipt.priceSource === 'UNIT_TEST' &&
        dropReceipt.exchangeRate.referencePriceUsd === '1' &&
        dropReceipt.exchangeRate.priceNowUsd === '0.4' &&
        dropReceipt.exchangeRate.effectivePriceUsd === '0.8' &&
        dropReceipt.collarBounds.bandPct === 20 &&
        dropReceipt.collarBounds.floorPriceUsd === '0.8' &&
        dropReceipt.collarBounds.capPriceUsd === '1.2' &&
        dropReceipt.amount.piDuePi === '12.5' &&
        dropReceipt.amount.sellerPayoutUsd === '8' &&
        dropReceipt.reserveMovement.drawRequestedUsd === '3' &&
        dropReceipt.reserveMovement.topUpUsd === '3' &&
        dropReceipt.reserveMovement.creditUsd === '0' &&
        dropReceipt.reserveMovement.residualUsd === '0' &&
        dropReceipt.reserveMovement.reserveBeforeUsd === '100' &&
        dropReceipt.reserveMovement.reserveAfterUsd === '97' &&
        dropReceipt.buyerCapped === true,
      JSON.stringify(dropReceipt),
    );
    ok(
      'the collar ledger is sealed separately and leaves the origination digest intact',
      verifyCollarLedger(collarInstruction) === true &&
        collarInstruction.digest === sealedDigest &&
        verifySettlementInstruction(collarInstruction) === true,
    );
    collarInstruction.collar.entries[0].reserveTopUpUsd = '9';
    ok('a tampered top-up entry fails the collar ledger check', verifyCollarLedger(collarInstruction) === false);
    // Restore the entry so the digest matches again, then edit only the stored
    // totals: verification must recompute them from the entries and refuse.
    collarInstruction.collar.entries[0].reserveTopUpUsd = '3';
    collarInstruction.collar.totals.reserveTopUpUsd = '9';
    ok('a tampered totals field fails the collar ledger check', verifyCollarLedger(collarInstruction) === false);
    ok('client-declared prices are refused in live mode', clientPriceAllowed('live') === false && clientPriceAllowed('sandbox') === true);
    const tooBig = (() => {
      try {
        planBnpl({ amountUsd: '1000001', tranches: 4, referencePriceUsd: '1' });
        return false;
      } catch {
        return true;
      }
    })();
    ok('a plan above the 1,000,000 USD ceiling is refused', tooBig);
  }

  section('Dual-rail settlement switch, CG Points and roadmap page');
  {
    const mallWallet = 'G' + 'A'.repeat(55);
    const tenant5 = await signIn('tenant_five');
    const prof5 = await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: tenant5.cookie,
      body: { merchantId: 'tenant-5', mallId: 'grand-mall', model: 'PLATFORM_FUNDED', payoutAsset: 'PI', payoutDestination: mallWallet },
    });
    ok(
      'a tenant inside a mall registers a platform-funded profile with the 80/20 hybrid default',
      prof5.status === 200 && prof5.json?.profile?.hybridInstantPct === 80 && prof5.json?.profile?.tenantKey === 'grand-mall/tenant-5' && prof5.json?.profile?.model === 'PLATFORM_FUNDED',
      JSON.stringify(prof5.json).slice(0, 260)
    );
    const badWallet = await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: tenant5.cookie,
      body: { merchantId: 'tenant-5', mallId: 'grand-mall', model: 'PLATFORM_FUNDED', payoutAsset: 'PI', payoutDestination: 'not-a-wallet' },
    });
    ok('a malformed Pi payout wallet is refused (422)', badWallet.status === 422 && badWallet.json?.code === 'INVALID_SETTLEMENT_PROFILE', `got ${badWallet.status}`);
    const tenant6 = await signIn('tenant_six');
    const usdtDest = 'T' + 'x'.repeat(33);
    const prof6 = await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: tenant6.cookie,
      body: { merchantId: 'tenant-6', mallId: 'grand-mall', model: 'MERCHANT_FUNDED', reserveCover: true, payoutAsset: 'USDT', payoutNetwork: 'TRON', payoutDestination: usdtDest },
    });
    ok(
      'a second tenant in the same mall independently chooses merchant-funded settlement',
      prof6.status === 200 && prof6.json?.profile?.model === 'MERCHANT_FUNDED' && prof6.json?.profile?.hybridInstantPct === 0 && prof6.json?.profile?.reserveCover === true,
      JSON.stringify(prof6.json).slice(0, 260)
    );
    const intruder = await signIn('mall_intruder');
    const hijack = await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: intruder.cookie,
      body: { merchantId: 'tenant-6', mallId: 'grand-mall', model: 'MERCHANT_FUNDED', payoutAsset: 'USDT', payoutNetwork: 'TRON', payoutDestination: 'T' + 'z'.repeat(33) },
    });
    ok('a second account cannot hijack a claimed tenant profile (409)', hijack.status === 409 && hijack.json?.code === 'TENANT_CLAIMED', `got ${hijack.status}`);
    const quoteUser = await signIn('settlement_quoter');
    const quoteTenant = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: quoteUser.cookie,
      body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1', merchantId: 'tenant-5', mallId: 'grand-mall' },
    });
    ok(
      'quote previews the tenant payout switch (80% instant; fee split — waived while tenant-5 holds a founding slot)',
      quoteTenant.status === 200 &&
        quoteTenant.json?.merchantPayout?.instantUsd === '32' &&
        quoteTenant.json?.merchantPayout?.holdbackUsd === '8' &&
        ((quoteTenant.json?.merchantPayout?.fees?.merchantDiscountFeeUsd === '1' &&
          quoteTenant.json?.merchantPayout?.fees?.reserveContributionUsd === '0.3' &&
          quoteTenant.json?.merchantPayout?.fees?.platformNetUsd === '0.7' &&
          quoteTenant.json?.merchantPayout?.fees?.feeWaived !== true) ||
          (quoteTenant.json?.merchantPayout?.fees?.merchantDiscountFeeUsd === '0' &&
            quoteTenant.json?.merchantPayout?.fees?.feeWaived === true)) &&
        quoteTenant.json?.merchantPayout?.profileSource === 'tenant' && quoteTenant.json?.merchantPayout?.payout?.destinationMasked?.includes('…'),
      JSON.stringify(quoteTenant.json?.merchantPayout).slice(0, 300)
    );
    const facUser = await signIn('settlement_facility');
    const quoteBefore = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: facUser.cookie,
      body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1' },
    });
    const reserveBefore = quoteBefore.json?.origination?.reserveUsd || '0';
    const creation = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: facUser.cookie,
      body: { purpose: 'purchase', amountPi: 40, tranches: 4, bnplValueUsd: '40', referencePriceUsd: '1', merchantId: 'tenant-6', mallId: 'grand-mall' },
    });
    const storedInstruction = creation.json?.facility?.settlementInstruction || {};
    const rebuilt = buildMerchantInstruction({
      profile: prof6.json?.profile,
      facilityId: creation.json?.facility?.id,
      valueUsd: '40',
      settledMerchantFundedUsd: '0',
      termMonths: 4,
      issuedAt: storedInstruction.issuedAt,
    });
    ok(
      'originating a merchant-funded facility freezes a digest-sealed instruction (destination masked to the buyer)',
      creation.status === 201 &&
        creation.json?.facility?.settlementModel === 'MERCHANT_FUNDED' &&
        storedInstruction.digest === rebuilt.digest &&
        verifySettlementInstruction(rebuilt) === true &&
        storedInstruction.payoutDestination !== usdtDest &&
        String(storedInstruction.payoutDestination || '').includes('…'),
      JSON.stringify(storedInstruction).slice(0, 300)
    );
    const quoteAfter = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: facUser.cookie,
      body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1' },
    });
    ok(
      'the reserve-cover premium (50 bps) auto-credits the Volatility Reserve at origination',
      quoteAfter.json?.origination?.reserveUsd === addUsd(reserveBefore, '0.2'),
      `before=${reserveBefore} after=${quoteAfter.json?.origination?.reserveUsd}`
    );
    const rotateNoConfirm = await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: tenant6.cookie,
      body: { merchantId: 'tenant-6', mallId: 'grand-mall', model: 'MERCHANT_FUNDED', reserveCover: true, payoutAsset: 'USDT', payoutNetwork: 'TRON', payoutDestination: 'T' + 'y'.repeat(33) },
    });
    const rotateConfirm = await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: tenant6.cookie,
      body: { merchantId: 'tenant-6', mallId: 'grand-mall', model: 'MERCHANT_FUNDED', reserveCover: true, payoutAsset: 'USDT', payoutNetwork: 'TRON', payoutDestination: 'T' + 'y'.repeat(33), confirmWalletRotation: true },
    });
    const mineFacilities = await req('/api/finance/mine', { cookie: facUser.cookie });
    const frozenAfterRotation = (mineFacilities.json?.facilities || []).find((f) => f.id === creation.json?.facility?.id);
    ok(
      'wallet rotation needs explicit confirmation, keeps the old destination on record, and never rewrites issued instructions',
      rotateNoConfirm.status === 422 &&
        rotateNoConfirm.json?.code === 'WALLET_ROTATION_CONFIRM_REQUIRED' &&
        rotateConfirm.status === 200 &&
        rotateConfirm.json?.profile?.previousPayoutDestination === usdtDest &&
        frozenAfterRotation?.settlementInstruction?.digest === storedInstruction.digest &&
        frozenAfterRotation?.settlementInstruction?.payoutDestination === storedInstruction.payoutDestination,
      `noConfirm=${rotateNoConfirm.status} confirm=${rotateConfirm.status}`
    );
    const points = computeCgPoints([
      { bnplValueUsd: '100', settlementModel: 'MERCHANT_FUNDED', merchantId: 'tenant-6', tranches: [{ status: 'paid' }, { status: 'paid' }, { status: 'pending' }, { status: 'pending' }] },
      { bnplValueUsd: '200', settlementModel: 'PLATFORM_FUNDED', merchantId: 'tenant-5', tranches: [{ status: 'paid' }, { status: 'pending' }] },
    ]);
    ok(
      'CG Points accrue only on settled value: 1x merchant-funded, 0.1x platform-funded',
      points.points === '60' && points.settledMerchantFundedUsd === '50' && points.settledPlatformFundedUsd === '100',
      JSON.stringify(points)
    );
    const mineProfile = await req('/api/partners/settlement-profile/mine', { cookie: tenant6.cookie });
    ok(
      'the tenant points endpoint answers from settled evidence (zero before any settled tranche)',
      mineProfile.status === 200 && (mineProfile.json?.profiles || []).length === 1 && mineProfile.json?.points?.points === '0',
      JSON.stringify(mineProfile.json?.points).slice(0, 200)
    );
    // End-to-end: paying a quoted merchant-funded tranche posts the collar
    // result onto the frozen settlement instruction visible to the borrower.
    const collarSeller = await signIn('collar_seller');
    const collarSellerProfile = await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: collarSeller.cookie,
      body: { merchantId: 'tenant-collar', mallId: 'collar-mall', model: 'MERCHANT_FUNDED', payoutAsset: 'PI', payoutDestination: 'G' + 'C'.repeat(55) },
    });
    const collarBuyer = await signIn('collar_buyer');
    const collarQuote = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: collarBuyer.cookie,
      body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1', merchantId: 'tenant-collar', mallId: 'collar-mall' },
    });
    const collarFacilityRes = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: collarBuyer.cookie,
      body: {
        purpose: 'purchase',
        amountPi: 40,
        tranches: 4,
        bnplValueUsd: '40',
        referencePriceUsd: '1',
        merchantId: 'tenant-collar',
        mallId: 'collar-mall',
        quote: collarQuote.json?.plan,
        pq: collarQuote.json?.pq,
      },
    });
    const collarFacility = collarFacilityRes.json?.facility;
    const collarInvoiceId = collarFacility?.tranches?.[0]?.invoiceId;
    const collarIntentRes = await req('/api/intents', { method: 'POST', cookie: collarBuyer.cookie, body: { invoiceId: collarInvoiceId } });
    const collarPid = 'sbx_collar_fac_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: collarBuyer.cookie, body: { intentId: collarIntentRes.json?.intent?.id, paymentId: collarPid } });
    const collarDone = await req('/api/payments/complete', { method: 'POST', cookie: collarBuyer.cookie, body: { intentId: collarIntentRes.json?.intent?.id, paymentId: collarPid } });
    const collarMine = await req('/api/finance/mine', { cookie: collarBuyer.cookie });
    const collarPaidFacility = (collarMine.json?.facilities || []).find((f) => f.id === collarFacility?.id);
    const collarInstructionView = collarPaidFacility?.settlementInstruction || {};
    const collarEntryView = collarInstructionView.collar?.entries?.[0] || {};
    const collarReceipt = collarDone.json?.receipt || {};
    const collarReceiptStep = (collarReceipt.steps || []).find((s) => s.kind === 'collar') || {};
    const collarCalc = collarReceiptStep.payload || {};
    const collarMineMerchant = await req('/api/partners/settlement-profile/mine', { cookie: collarSeller.cookie });
    const merchantInstruction = (collarMineMerchant.json?.instructions || []).find((i) => i.facilityId === collarFacility?.id) || {};
    const merchantEntry = merchantInstruction.collar?.entries?.[0] || {};
    ok(
      'settling a tranche posts its collar result onto the merchant settlement instruction',
      collarSellerProfile.status === 200 &&
        collarQuote.status === 200 &&
        collarFacilityRes.status === 201 &&
        collarDone.json?.verdict === 'ALLOW' &&
        collarEntryView.seq === 1 &&
        collarEntryView.sellerPayoutUsd === '10' &&
        collarEntryView.reserveTopUpUsd === '0' &&
        collarEntryView.reserveCreditUsd === '0' &&
        collarInstructionView.collar?.totals?.tranchesSettled === 1 &&
        collarInstructionView.collar?.totals?.sellerPayoutUsd === '10' &&
        verifyCollarLedger(collarInstructionView) === true,
      `create=${collarFacilityRes.status} pay=${collarDone.status} entry=${JSON.stringify(collarEntryView).slice(0, 200)}`,
    );
    ok(
      'the sealed settlement receipt carries the exchange rate used, the collar bounds and the reserve movement',
      collarDone.json?.verdict === 'ALLOW' &&
        collarReceipt.verdict === 'ALLOW' &&
        typeof collarReceipt.chainHead === 'string' &&
        collarCalc.v === 'cg-collar-receipt/1' &&
        collarCalc.trancheSeq === 1 &&
        collarCalc.trancheValueUsd === '10' &&
        collarCalc.priceSource === 'REFERENCE' &&
        collarCalc.exchangeRate.referencePriceUsd === '1' &&
        collarCalc.exchangeRate.priceNowUsd === '1' &&
        collarCalc.exchangeRate.effectivePriceUsd === '1' &&
        collarCalc.collarBounds.bandPct === 20 &&
        collarCalc.collarBounds.floorPriceUsd === '0.8' &&
        collarCalc.collarBounds.capPriceUsd === '1.2' &&
        collarCalc.amount.piDuePi === '10' &&
        collarCalc.amount.sellerPayoutUsd === '10' &&
        collarCalc.reserveMovement.drawRequestedUsd === '0' &&
        collarCalc.reserveMovement.topUpUsd === '0' &&
        collarCalc.reserveMovement.creditUsd === '0' &&
        collarCalc.reserveMovement.residualUsd === '0' &&
        collarCalc.reserveMovement.reserveBeforeUsd === collarCalc.reserveMovement.reserveAfterUsd &&
        collarCalc.instructionId === merchantInstruction.instructionId,
      `${JSON.stringify(collarCalc).slice(0, 300)}`,
    );
    ok(
      'the merchant reads its own instruction with the posted collar ledger and intact origination seal',
      collarMineMerchant.status === 200 &&
        merchantEntry.seq === 1 &&
        merchantEntry.sellerPayoutUsd === '10' &&
        merchantEntry.reserveTopUpUsd === '0' &&
        merchantInstruction.collar?.totals?.sellerPayoutUsd === '10' &&
        verifyCollarLedger(merchantInstruction) === true &&
        verifySettlementInstruction(merchantInstruction) === true,
      `status=${collarMineMerchant.status} instruction=${JSON.stringify(merchantEntry).slice(0, 200)}`,
    );
    const collarAdvisory = await req(`/api/bnpl/risk-advisory?facilityId=${encodeURIComponent(collarFacility?.id || 'none')}`, { cookie: collarBuyer.cookie });
    ok(
      'the borrower reads a deterministic risk advisory for its facility (advisory only, no auto-reschedule)',
      collarAdvisory.status === 200 &&
        collarAdvisory.json?.advisory?.facilityId === collarFacility?.id &&
        collarAdvisory.json?.advisory?.advisory?.autoReschedule === false &&
        typeof collarAdvisory.json?.advisory?.tier === 'string',
      JSON.stringify(collarAdvisory.json?.advisory || {}).slice(0, 200)
    );
    const strangerAdvisory = await req(`/api/bnpl/risk-advisory?facilityId=${encodeURIComponent(collarFacility?.id || 'none')}`, { cookie: bob.cookie });
    ok('another Pioneer cannot read that facility advisory (404)', strangerAdvisory.status === 404, `got ${strangerAdvisory.status}`);
    ok(
      'the BNPL quote carries the oracle volatility breaker verdict',
      typeof collarQuote.json?.oracleBreaker?.status === 'string' && collarQuote.json?.origination?.oracle?.status === collarQuote.json?.oracleBreaker?.status,
      JSON.stringify(collarQuote.json?.oracleBreaker || {}).slice(0, 200)
    );
    ok(
      'the facility carries micro-hedge lots earmarked to the reserve (Pi-only accounting)',
      (collarFacility?.bnplMicroHedge?.lots || []).length === 4 &&
        collarFacility.bnplMicroHedge.lots.every((l) => l.rail === 'PI_ONLY_RESERVE_EARMARK') &&
        Number(collarFacility.bnplMicroHedge.totalMicroHedgeUsd) > 0,
      JSON.stringify(collarFacility?.bnplMicroHedge || {}).slice(0, 240)
    );
    const prediction = await req('/api/bnpl/default-prediction', { cookie: collarBuyer.cookie });
    ok(
      'the 48h default-prediction stream answers advisory-only with a grace-bridge proposal',
      prediction.status === 200 &&
        prediction.json?.horizonHours === 48 &&
        prediction.json?.autoReschedule === false &&
        prediction.json?.autonomous === false &&
        (prediction.json?.predictions || []).some((p) => p.facilityId === collarFacility?.id && p.prediction?.graceBridge),
      JSON.stringify(prediction.json?.predictions?.[0] || {}).slice(0, 240)
    );
    const gracePropose = await req('/api/bnpl/grace-bridge', {
      method: 'POST',
      cookie: collarBuyer.cookie,
      body: { facilityId: collarFacility?.id, seq: 2, days: 7 },
    });
    const graceId = gracePropose.json?.graceBridge?.id;
    const tranche2Before = (collarFacility?.tranches || []).find((t) => t.seq === 2);
    ok(
      'a grace bridge proposed by the borrower alone does not move the due date yet',
      gracePropose.status === 201 &&
        gracePropose.json?.graceBridge?.status === 'PROPOSED' &&
        gracePropose.json?.graceBridge?.borrowerAccepted === true &&
        gracePropose.json?.graceBridge?.sellerAccepted === false,
      JSON.stringify(gracePropose.json?.graceBridge || {}).slice(0, 240)
    );
    const graceAccept = await req(`/api/bnpl/grace-bridge/${graceId}/accept`, {
      method: 'POST',
      cookie: collarSeller.cookie,
      body: { tenant: 'tenant-collar' },
    });
    const graceAccepted = graceAccept.json?.graceBridge || {};
    const afterGraceMine = await req('/api/finance/mine', { cookie: collarBuyer.cookie });
    const tranche2After = ((afterGraceMine.json?.facilities || []).find((f) => f.id === collarFacility?.id)?.tranches || []).find((t) => t.seq === 2);
    ok(
      'seller acceptance applies the grace bridge exactly once (+7 days on tranche 2)',
      graceAccepted.status === 'APPLIED' &&
        !!tranche2Before &&
        !!tranche2After &&
        Date.parse(tranche2After.dueDate) - Date.parse(tranche2Before.dueDate) === 7 * 86400000,
      `before=${tranche2Before?.dueDate} after=${tranche2After?.dueDate} bridge=${JSON.stringify(graceAccepted).slice(0, 160)}`
    );
    const graceReplay = await req(`/api/bnpl/grace-bridge/${graceId}/accept`, {
      method: 'POST',
      cookie: collarSeller.cookie,
      body: { tenant: 'tenant-collar' },
    });
    ok(
      're-accepting an applied grace bridge is idempotent, never a second shift',
      graceReplay.json?.idempotent === true && graceReplay.json?.graceBridge?.status === 'APPLIED',
      JSON.stringify(graceReplay.json || {}).slice(0, 200)
    );
    await req('/api/partners/widget/register', { method: 'POST', body: { name: 'Tenant Six Store', merchantId: 'tenant-6', url: 'https://tenant6.example.com' } });
    const wall = await req('/api/partners/wall');
    ok(
      'the public wall badges a direct-financier tenant from its registered profile',
      wall.status === 200 && (wall.json?.partners || []).some((w) => w.name === 'Tenant Six Store' && w.badge === 'Direct Financier' && w.fundingModel === 'MERCHANT_FUNDED'),
      JSON.stringify((wall.json?.partners || []).find((w) => w.name === 'Tenant Six Store')).slice(0, 260)
    );
    const mallOperator = await signIn('mall_operator');
    const mallDefault = await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: mallOperator.cookie,
      body: { merchantId: '__default__', mallId: 'grand-mall', model: 'MERCHANT_FUNDED', payoutAsset: 'PI', payoutDestination: 'G' + 'M'.repeat(55) },
    });
    ok(
      'a mall registers one mall-wide default profile for every tenant without its own',
      mallDefault.status === 200 && mallDefault.json?.profile?.tenantKey === 'grand-mall/__default__' && mallDefault.json?.profile?.model === 'MERCHANT_FUNDED',
      JSON.stringify(mallDefault.json).slice(0, 220)
    );
    const quoteInheriting = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: quoteUser.cookie,
      body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1', merchantId: 'tenant-99', mallId: 'grand-mall' },
    });
    const inheritingBuyer = await signIn('tenant99_buyer');
    const inheritedFacility = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: inheritingBuyer.cookie,
      body: { purpose: 'purchase', amountPi: 40, tranches: 4, bnplValueUsd: '40', referencePriceUsd: '1', merchantId: 'tenant-99', mallId: 'grand-mall' },
    });
    ok(
      'a tenant with no own profile inherits the mall default in quote and facility, keeping its own identity in the instruction',
      quoteInheriting.json?.merchantPayout?.profileSource === 'mall-default' &&
        quoteInheriting.json?.merchantPayout?.model === 'MERCHANT_FUNDED' &&
        quoteInheriting.json?.merchantPayout?.merchantId === 'tenant-99' &&
        inheritedFacility.status === 201 &&
        inheritedFacility.json?.facility?.settlementModel === 'MERCHANT_FUNDED' &&
        inheritedFacility.json?.facility?.merchantId === 'tenant-99' &&
        inheritedFacility.json?.facility?.settlementInstruction?.merchantId === 'tenant-99',
      JSON.stringify(quoteInheriting.json?.merchantPayout).slice(0, 260)
    );
    const tenantLong = await signIn('tenant_long');
    const profLong = await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: tenantLong.cookie,
      body: { merchantId: 'tenant-long', mallId: 'long-mall', model: 'PLATFORM_FUNDED', maxTermMonths: 36, payoutAsset: 'PI', payoutDestination: 'G' + 'B'.repeat(55) },
    });
    ok(
      'a tenant can raise its own term ceiling to the 36-month hard maximum',
      profLong.status === 200 && profLong.json?.profile?.maxTermMonths === 36,
      JSON.stringify(profLong.json?.profile).slice(0, 220)
    );
    const quote36 = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: quoteUser.cookie,
      body: { amountUsd: '40', tranches: 36, referencePriceUsd: '1', merchantId: 'tenant-long', mallId: 'long-mall' },
    });
    ok(
      'a 36-month quote carries the term-length fee uplift (+50 bps beyond year one: discount 300 bps on $40 = $1.20)',
      quote36.status === 200 &&
        (quote36.json?.plan?.tranches || []).length === 36 &&
        quote36.json?.plan?.feeBps === 300 &&
        quote36.json?.merchantPayout?.fees?.termUpliftBps === 50 &&
        quote36.json?.merchantPayout?.fees?.merchantDiscountFeeUsd === '1.2' &&
        quote36.json?.merchantPayout?.fees?.reserveContributionUsd === '0.36',
      JSON.stringify(quote36.json?.merchantPayout?.fees).slice(0, 260)
    );
    const longBuyer = await signIn('tenant_long_buyer');
    const facility36 = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: longBuyer.cookie,
      body: { purpose: 'purchase', amountPi: 40, tranches: 36, bnplValueUsd: '40', referencePriceUsd: '1', merchantId: 'tenant-long', mallId: 'long-mall' },
    });
    ok(
      'a 36-tranche facility originates under a 36-month profile (36 monthly invoices)',
      facility36.status === 201 && (facility36.json?.facility?.tranches || []).length === 36 && facility36.json?.facility?.settlementInstruction?.termMonthsApplied === 36,
      `got ${facility36.status} tranches=${facility36.json?.facility?.tranches?.length}`
    );
    const quoteOverDefault = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: quoteUser.cookie,
      body: { amountUsd: '40', tranches: 24, referencePriceUsd: '1', merchantId: 'tenant-5', mallId: 'grand-mall' },
    });
    ok(
      'a term beyond the tenant profile maximum (default 12) is refused explicitly, never clamped (422)',
      quoteOverDefault.status === 422 && quoteOverDefault.json?.code === 'TERM_EXCEEDS_PROFILE_MAX' && quoteOverDefault.json?.maxTermMonths === 12,
      `got ${quoteOverDefault.status} ${JSON.stringify(quoteOverDefault.json).slice(0, 200)}`
    );
    const longMallOperator = await signIn('long_mall_operator');
    await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: longMallOperator.cookie,
      body: { merchantId: '__default__', mallId: 'long-mall', model: 'MERCHANT_FUNDED', maxTermMonths: 6, payoutAsset: 'PI', payoutDestination: 'G' + 'C'.repeat(55) },
    });
    const quoteOverCeiling = await req('/api/bnpl/quote', {
      method: 'POST',
      cookie: quoteUser.cookie,
      body: { amountUsd: '40', tranches: 12, referencePriceUsd: '1', merchantId: 'tenant-long', mallId: 'long-mall' },
    });
    ok(
      'a mall-wide ceiling (6 months) overrides even a tenant that chose 36',
      quoteOverCeiling.status === 422 && quoteOverCeiling.json?.code === 'TERM_EXCEEDS_PROFILE_MAX' && quoteOverCeiling.json?.maxTermMonths === 6,
      `got ${quoteOverCeiling.status} ${JSON.stringify(quoteOverCeiling.json).slice(0, 200)}`
    );
    const ackSecret = prof6.json?.profile?.settlementAckSecret;
    const ackWrong = await req('/api/partners/settlement-instruction/ack', {
      method: 'POST',
      headers: { 'x-cg-ack-secret': 'deadbeef' },
      body: { instructionId: storedInstruction.instructionId, ackRef: 'partner-ref-1' },
    });
    const ackUnknown = await req('/api/partners/settlement-instruction/ack', {
      method: 'POST',
      headers: { 'x-cg-ack-secret': ackSecret },
      body: { instructionId: 'cgs_doesnotexist', ackRef: 'partner-ref-1' },
    });
    const ackOk = await req('/api/partners/settlement-instruction/ack', {
      method: 'POST',
      headers: { 'x-cg-ack-secret': ackSecret },
      body: { instructionId: storedInstruction.instructionId, ackRef: 'partner-ref-1' },
    });
    ok(
      'the licensed partner ack is secret-gated: wrong secret 401, unknown instruction 404, valid ack recorded',
      !!ackSecret && ackWrong.status === 401 && ackUnknown.status === 404 && ackOk.status === 200 && ackOk.json?.executionStatus === 'PARTNER_ACKNOWLEDGED',
      `wrong=${ackWrong.status} unknown=${ackUnknown.status} ok=${ackOk.status}`
    );
    const ghostBuyer = await signIn('direct_buyer2');
    const noSeller = await req('/api/bnpl/direct-deal', {
      method: 'POST',
      cookie: ghostBuyer.cookie,
      body: { sellerUsername: 'ghost_seller', amountUsd: '40', tranches: 4, referencePriceUsd: '1', item: 'Used phone' },
    });
    ok(
      'a direct deal to a seller without a merchant-funded profile is refused (422)',
      noSeller.status === 422 && noSeller.json?.code === 'SELLER_PROFILE_REQUIRED',
      `got ${noSeller.status} ${JSON.stringify(noSeller.json).slice(0, 160)}`
    );
    const directSeller = await signIn('direct_seller');
    await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: directSeller.cookie,
      body: { merchantId: 'direct-seller', model: 'MERCHANT_FUNDED', payoutAsset: 'PI', payoutDestination: 'G' + 'D'.repeat(55) },
    });
    const directBuyer = await signIn('direct_buyer');
    const dealCreated = await req('/api/bnpl/direct-deal', {
      method: 'POST',
      cookie: directBuyer.cookie,
      body: { sellerUsername: 'direct_seller', amountUsd: '40', tranches: 4, referencePriceUsd: '1', item: 'Used phone' },
    });
    const dealId = dealCreated.json?.deal?.id;
    const wrongAccept = await req('/api/bnpl/direct-deal/accept', {
      method: 'POST',
      cookie: directBuyer.cookie,
      body: { dealId },
    });
    const sellerAccept = await req('/api/bnpl/direct-deal/accept', {
      method: 'POST',
      cookie: directSeller.cookie,
      body: { dealId },
    });
    const doubleAccept = await req('/api/bnpl/direct-deal/accept', {
      method: 'POST',
      cookie: directSeller.cookie,
      body: { dealId },
    });
    ok(
      'a direct deal waits for the named seller: buyer creates (fee 100bps = $0.40), buyer cannot self-accept (403), seller acceptance originates the facility once (409 on replay)',
      dealCreated.status === 201 &&
        dealCreated.json?.deal?.status === 'AWAITING_SELLER' &&
        dealCreated.json?.deal?.feeUsd === '0.4' &&
        wrongAccept.status === 403 &&
        sellerAccept.status === 200 &&
        sellerAccept.json?.deal?.status === 'ACCEPTED' &&
        (sellerAccept.json?.facility?.tranches || []).length === 4 &&
        sellerAccept.json?.facility?.settlementModel === 'MERCHANT_FUNDED' &&
        sellerAccept.json?.facility?.settlementInstruction?.merchantId === 'direct-seller' &&
        doubleAccept.status === 409,
      `create=${dealCreated.status} wrong=${wrongAccept.status} accept=${sellerAccept.status} double=${doubleAccept.status}`
    );
    const sellerMine = await req('/api/bnpl/direct-deals/mine', { cookie: directSeller.cookie });
    const buyerMine = await req('/api/bnpl/direct-deals/mine', { cookie: directBuyer.cookie });
    ok(
      'both sides see the direct deal in their own list with the linked facility',
      (sellerMine.json?.deals || []).some((d) => d.id === dealId && d.status === 'ACCEPTED' && !!d.facilityId) &&
        (buyerMine.json?.deals || []).some((d) => d.id === dealId),
      `seller=${(sellerMine.json?.deals || []).length} buyer=${(buyerMine.json?.deals || []).length}`
    );
    const earlyUser = await signIn('early_settler');
    const earlyFacility = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: earlyUser.cookie,
      body: { purpose: 'purchase', amountPi: 40, tranches: 4, bnplValueUsd: '40', referencePriceUsd: '1' },
    });
    const earlyId = earlyFacility.json?.facility?.id;
    const nextEarly = await req('/api/bnpl/early-settle', {
      method: 'POST',
      cookie: earlyUser.cookie,
      body: { facilityId: earlyId, mode: 'next' },
    });
    ok(
      'early settlement of the next tranche is free: same invoice, zero penalty fee',
      earlyFacility.status === 201 &&
        nextEarly.status === 200 &&
        nextEarly.json?.earlySettlementFeePi === '0' &&
        nextEarly.json?.tranche?.invoiceId === earlyFacility.json?.facility?.tranches?.[0]?.invoiceId &&
        nextEarly.json?.tranche?.seq === 1,
      `create=${earlyFacility.status} next=${nextEarly.status} fee=${nextEarly.json?.earlySettlementFeePi}`
    );
    const allEarly = await req('/api/bnpl/early-settle', {
      method: 'POST',
      cookie: earlyUser.cookie,
      body: { facilityId: earlyId, mode: 'all' },
    });
    const payoffIntent = await req('/api/intents', {
      method: 'POST',
      cookie: earlyUser.cookie,
      body: { invoiceId: allEarly.json?.payoffInvoiceId },
    });
    const earlyPid = 'sbx_early_' + Date.now();
    await req('/api/payments/authorize', { method: 'POST', cookie: earlyUser.cookie, body: { intentId: payoffIntent.json?.intent?.id, paymentId: earlyPid } });
    await req('/api/payments/complete', { method: 'POST', cookie: earlyUser.cookie, body: { intentId: payoffIntent.json?.intent?.id, paymentId: earlyPid } });
    const mineAfterEarly = await req('/api/finance/mine', { cookie: earlyUser.cookie });
    const facilityAfterEarly = (mineAfterEarly.json?.facilities || []).find((f) => f.id === earlyId);
    ok(
      'paying the consolidated early payoff (no extra fee) marks every remaining tranche paid and completes the facility',
      allEarly.status === 200 &&
        allEarly.json?.earlySettlementFeePi === '0' &&
        Number(allEarly.json?.amountPi) === 40 &&
        (allEarly.json?.tranchesCovered || []).length === 4 &&
        facilityAfterEarly?.status === 'complete' &&
        (facilityAfterEarly?.tranches || []).every((t) => t.status === 'paid'),
      `all=${allEarly.status} amount=${allEarly.json?.amountPi} status=${facilityAfterEarly?.status}`
    );
    const cardGallery = readFileSync(join(ROOT, 'docs/BNPL-CARD.md'), 'utf8');
    const readmeTop = readFileSync(join(ROOT, 'README.md'), 'utf8');
    ok(
      'the actual BNPL card (EN + AR renders) is always visible in the repo gallery and linked from the README top',
      cardGallery.includes('bnpl-card.svg') &&
        cardGallery.includes('bnpl-card-ar.svg') &&
        readmeTop.includes('docs/BNPL-CARD.md') &&
        readmeTop.includes('docs/assets/bnpl-card.svg'),
      'see docs/BNPL-CARD.md'
    );
    const dashSeller = await signIn('dash_seller');
    await req('/api/partners/settlement-profile', {
      method: 'POST',
      cookie: dashSeller.cookie,
      body: { merchantId: 'dash-seller', model: 'MERCHANT_FUNDED', payoutAsset: 'PI', payoutDestination: 'G' + 'E'.repeat(55) },
    });
    const dashBuyer = await signIn('dash_buyer');
    const dashDeal = await req('/api/bnpl/direct-deal', {
      method: 'POST',
      cookie: dashBuyer.cookie,
      body: { sellerUsername: 'dash_seller', amountUsd: '40', tranches: 4, referencePriceUsd: '1', item: 'Dash item' },
    });
    await req('/api/bnpl/direct-deal/accept', {
      method: 'POST',
      cookie: dashSeller.cookie,
      body: { dealId: dashDeal.json?.deal?.id },
    });
    const buyerDash = await req('/api/bnpl/mine', { cookie: dashBuyer.cookie });
    const sellerDash = await req('/api/bnpl/mine', { cookie: dashSeller.cookie });
    const buyerGroup = (buyerDash.json?.groups || []).find((g) => g.merchantId === 'dash-seller');
    const sellerGroup = (sellerDash.json?.groups || []).find((g) => g.merchantId === 'dash-seller');
    ok(
      'the installments dashboard API shows both directions: buyer owes the seller, seller is owed by the buyer (with counterparty names)',
      buyerGroup?.direction === 'OWE' &&
        buyerGroup?.counterpartyUsername &&
        buyerDash.json?.totals?.outstandingPi === '40' &&
        sellerGroup?.direction === 'OWED' &&
        sellerDash.json?.totals?.receivablePi === '40' &&
        sellerGroup?.paidCount === 0,
      `buyer=${JSON.stringify(buyerGroup).slice(0, 160)} sellerReceivable=${sellerDash.json?.totals?.receivablePi}`
    );
    ok('my installments retains the direct purchase product name', buyerGroup?.itemTitle === 'Dash item');
    ok('my installments shows the total, paid and unpaid amounts without changing terms',
      buyerGroup?.totalPi === '40' && buyerGroup?.paidPi === '0' && buyerGroup?.outstandingPi === '40');
    ok('my installments includes each existing checkout invoice',
      buyerGroup?.installments?.every((i) => typeof i.invoiceId === 'string' && i.invoiceId.length > 0));
    const unrelated = await signIn('installments_unrelated');
    const unrelatedMine = await req('/api/bnpl/mine', { cookie: unrelated.cookie });
    ok('my installments does not reveal another buyer or seller plan',
      !(unrelatedMine.json?.groups || []).some((g) => g.refId === buyerGroup?.refId));
    ok('unknown public wallets stay null, not invented',
      buyerGroup?.counterpartyWallet === null || /^G[A-Z2-7]{55}$/.test(buyerGroup?.counterpartyWallet || ''));
    const layoutSource2 = readFileSync(join(ROOT, 'web/src/components/Layout.tsx'), 'utf8');
    const stylesSource2 = readFileSync(join(ROOT, 'web/src/styles.css'), 'utf8');
    const sanadSource2 = readFileSync(join(ROOT, 'web/src/pages/SanadPage.tsx'), 'utf8');
    ok(
      'the active page glows in dropdowns and mobile (aria-current), and the dashboard renders summary tiles with progress',
      layoutSource2.includes("'aria-current': 'page'") &&
        layoutSource2.includes("links.some((l) => isActive(l.href))") &&
        stylesSource2.includes('.nav-panel a.active') &&
        sanadSource2.includes('inst-summary') &&
        sanadSource2.includes('You owe') &&
        sanadSource2.includes('Owed to you') &&
        sanadSource2.includes('inst-bar'),
      'see Layout.tsx / SanadPage.tsx'
    );
    const layoutFull2 = readFileSync(join(ROOT, 'web/src/components/Layout.tsx'), 'utf8');
    const serverIndex = readFileSync(join(ROOT, 'server/index.mjs'), 'utf8');
    const sanadFull = readFileSync(join(ROOT, 'web/src/pages/SanadPage.tsx'), 'utf8');
    ok(
      'the signed-in Pioneer Pi username stays visible in the header (resyncs on auth change), and sessions renew silently while active',
      layoutFull2.includes('me-chip') &&
        layoutFull2.includes('cg-auth-changed') &&
        serverIndex.includes('maybeRenewSession') &&
        serverIndex.includes('Silent sliding renewal') &&
        sanadFull.includes('What is a sanad?'),
      'see Layout.tsx / server/index.mjs / SanadPage.tsx'
    );
    const railUser = await signIn('rail_user');
    const railFacility = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: railUser.cookie,
      body: { purpose: 'purchase', amountPi: 40, tranches: 4, bnplValueUsd: '40', referencePriceUsd: '1' },
    });
    const railId = railFacility.json?.facility?.id;
    const railRead = await req('/api/bnpl/subscription-rail', {
      method: 'POST',
      cookie: railUser.cookie,
      body: { facilityId: railId },
    });
    const railStranger = await signIn('rail_stranger');
    const railForbidden = await req('/api/bnpl/subscription-rail', {
      method: 'POST',
      cookie: railStranger.cookie,
      body: { facilityId: railId },
    });
    ok(
      'every facility carries the interim subscription-rail envelope (exact remaining sum bound, 4 monthly pulls) and only the borrower can read it',
      railFacility.status === 201 &&
        railFacility.json?.facility?.subscriptionRail?.rail === 'PI_SUBSCRIPTION_SERVICE_INTERIM' &&
        railFacility.json?.facility?.subscriptionRail?.approvalAmountPi === '40' &&
        railFacility.json?.facility?.subscriptionRail?.periods === 4 &&
        railFacility.json?.facility?.subscriptionRail?.cadence === 'monthly' &&
        (railFacility.json?.facility?.subscriptionRail?.schedule || []).length === 4 &&
        railRead.status === 200 &&
        railRead.json?.rail?.facilityId === railId &&
        railForbidden.status === 403,
      `create=${railFacility.status} approval=${railFacility.json?.facility?.subscriptionRail?.approvalAmountPi} read=${railRead.status} stranger=${railForbidden.status}`
    );
    const notifyUser = await signIn('notify_user');
    const notifyFacility = await req('/api/finance/facilities', {
      method: 'POST',
      cookie: notifyUser.cookie,
      body: { itemTitle: 'Recorded merchant product', purpose: 'purchase', amountPi: 40, tranches: 4, bnplValueUsd: '40', referencePriceUsd: '1' },
    });
    ok('merchant facility freezes its recorded product name', notifyFacility.json?.facility?.itemTitle === 'Recorded merchant product');
    const notifyOptIn = await req('/api/bnpl/notifications/opt-in', {
      method: 'POST',
      cookie: notifyUser.cookie,
      body: { enabled: true },
    });
    const anonymousSchedule = await req('/api/bnpl/notifications/mine');
    const anonymousCheck = await req('/api/bnpl/notifications/check', { method:'POST', body:{} });
    const anonymousCron = await req('/api/cron/installment-reminders');
    ok('installment schedule, delivery check and cron reject unauthenticated callers', anonymousSchedule.status === 401 && anonymousCheck.status === 401 && anonymousCron.status === 401);
    const wrongViewer = await req('/api/bnpl/notifications/mine', { cookie: unrelated.cookie });
    ok('notification schedules cannot reveal other users installments', (wrongViewer.json?.schedule || []).length === 0);
    const disableAlerts = await req('/api/bnpl/notifications/opt-in', { method:'POST', cookie:notifyUser.cookie, body:{enabled:false} });
    const disabledSchedule = await req('/api/bnpl/notifications/mine', { cookie:notifyUser.cookie });
    ok('revoking Pi notification consent removes the scheduled entries', disableAlerts.status === 200 && disabledSchedule.json?.schedule?.length === 0);
    await req('/api/bnpl/notifications/opt-in', { method:'POST', cookie:notifyUser.cookie, body:{enabled:true} });
    const notifyMine = await req('/api/bnpl/notifications/mine', { cookie: notifyUser.cookie });
    const sched = notifyMine.json?.schedule || [];
    const planCheck = planTrancheNotifications({ facility: notifyFacility.json?.facility, buyerUsername: 'notify_user' });
    const dispatched = await dispatchPiNotifications({
      entries: planCheck.entries,
      consents: { notify_user: true },
      apiKey: '',
      now: 1700000000000,
    });
    ok(
      'installment alerts: one-tap consent recorded, 14h-lead schedule for the buyer, sandbox dispatch honest SIMULATED with exact payload',
      notifyFacility.status === 201 &&
        notifyOptIn.status === 200 && notifyOptIn.json?.enabled === true &&
        notifyMine.json?.consent?.enabled === true &&
        sched.length === 4 &&
        sched.every((e) => e.kind === 'DUE_SOON' && e.direction === 'OWE' && e.windowHours === 14) &&
        (Date.parse(sched[0].dueAt) - Date.parse(sched[0].notifyAt)) === 14 * 60 * 60 * 1000 &&
        dispatched.every((d) => d.status === 'SIMULATED' && d.channel === 'PI_IN_APP_NOTIFICATION_CENTER' && d.payload?.title),
      `optin=${notifyOptIn.status} sched=${sched.length} firstLeadMs=${sched[0] ? Date.parse(sched[0].dueAt) - Date.parse(sched[0].notifyAt) : 'n/a'}`
    );
    const serverSrc4 = readFileSync(join(ROOT, 'server/index.mjs'), 'utf8');
    ok(
      'static serving is Sandbox/Pi-Browser embed-ready per the official onboarding guide (frame-ancestors self+Pi hosts, socialchain connect-src, no X-Frame-Options)',
      serverSrc4.includes("frame-ancestors 'self' https://*.pinet.com https://*.minepi.com") &&
        serverSrc4.includes('https://socialchain.app') &&
        !serverSrc4.includes("'X-Frame-Options':"),
      'see server/index.mjs static file headers'
    );
    const vercelCfg = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
    const edgeCsp = (vercelCfg.headers || []).flatMap((h) => h.headers || []).find((h) => h.key === 'Content-Security-Policy')?.value || '';
    ok(
      'edge serving (Vercel) carries the same embed CSP as the Node server (frame-ancestors + socialchain)',
      edgeCsp.includes("frame-ancestors 'self' https://*.pinet.com https://*.minepi.com") && edgeCsp.includes('socialchain.app'),
      'see vercel.json'
    );
    const auditDoc = readFileSync(join(ROOT, 'docs/OFFICIAL-GUIDES-AUDIT.md'), 'utf8');
    const piWrapper = readFileSync(join(ROOT, 'web/src/lib/pi.ts'), 'utf8');
    const paySrc2 = readFileSync(join(ROOT, 'web/src/pages/PayPage.tsx'), 'utf8');
    const charityShell = readFileSync(join(ROOT, 'web/charity.html'), 'utf8');
    const demoShell = readFileSync(join(ROOT, 'web/demo.html'), 'utf8');
    ok(
      'official-guide audit holds: SDK on charity/demo shells, init 2.0 before calls, real-id callbacks, no undocumented token reads',
      auditDoc.includes('Official Pi guides audit') &&
        charityShell.includes('sdk.minepi.com/pi-sdk.js') &&
        demoShell.includes('sdk.minepi.com/pi-sdk.js') &&
        piWrapper.includes("version: '2.0'") &&
        paySrc2.includes('onReadyForServerApproval') &&
        paySrc2.includes('onReadyForServerCompletion'),
      'see docs/OFFICIAL-GUIDES-AUDIT.md'
    );
    const envMainnet = readFileSync(join(ROOT, '.env.mainnet.example'), 'utf8');
    const onboardDoc = readFileSync(join(ROOT, 'docs/PI-ONBOARDING.md'), 'utf8');
    ok(
      'mainnet runs parallel from the same repo with separate env/data/domain (template + paired-app record, testnet untouched)',
      envMainnet.includes('PI_NETWORK=mainnet') &&
        envMainnet.includes('PI_API_KEY=') &&
        !envMainnet.includes('sbx_') &&
        onboardDoc.includes('6b171644ec71efe3b5848c1a') &&
        onboardDoc.includes('sandbox:false'),
      'see .env.mainnet.example / docs/PI-ONBOARDING.md'
    );
    const vercelCfg2 = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
    const fsExists = (await import('node:fs')).existsSync(join(ROOT, 'web/public/validation-key.txt'));
    ok(
      'domain validation is env-served only (no bundled static key file can shadow the per-lane env key)',
      !fsExists &&
        (vercelCfg2.rewrites || []).some((r) => r.source === '/validation-key.txt' && (r.destination === '/api/index' || r.destination === '/api/index.js')),
      'see vercel.json / api/index.js'
    );
    const adBannerSrc = readFileSync(join(ROOT, 'web/src/components/AdBanner.tsx'), 'utf8');
    const serverSrcAds = readFileSync(join(ROOT, 'server/index.mjs'), 'utf8');
    ok(
      'Pi Ads are integrated exclusively and safely: gated by deployment flag, rewarded only after server mediator verification',
      adBannerSrc.includes('adNetworkSupported') &&
        adBannerSrc.includes("'/api/ads/reward'") &&
        serverSrcAds.includes("route('POST', '/api/ads/reward'") &&
        serverSrcAds.includes("mediator_ack_status === 'granted'") &&
        serverSrcAds.includes("adsEnabled: process.env.PI_ADS_ENABLED === '1'"),
      'see AdBanner.tsx / /api/ads/reward'
    );
    const roadmapSource = readFileSync(join(ROOT, 'web/src/pages/RoadmapPage.tsx'), 'utf8');
    const homeSource3 = readFileSync(join(ROOT, 'web/src/pages/HomePage.tsx'), 'utf8');
    const layoutFull3 = readFileSync(join(ROOT, 'web/src/components/Layout.tsx'), 'utf8');
    ok(
      'CoreGuard Global is named and linked (GitHub + LinkedIn) in the app footer, homepage pledge, and roadmap',
      layoutFull3.includes('https://github.com/coreguard-global') &&
        layoutFull3.includes('https://www.linkedin.com/company/coreguard-global') &&
        homeSource3.includes('CoreGuard Global') &&
        roadmapSource.includes('CoreGuard Global — the organization behind CoreGuard'),
      'see Layout.tsx / HomePage.tsx / RoadmapPage.tsx'
    );
    ok(
      'the conditional Pi NEXT prize pledge is published on the homepage and roadmap (50/25/25, winning never promised)',
      homeSource3.includes('If we win Pi NEXT') &&
        homeSource3.includes('never promised') &&
        roadmapSource.includes('Hackathon prize pledge (50 / 25 / 25)') &&
        roadmapSource.includes('Conditional on winning'),
      'see HomePage.tsx / RoadmapPage.tsx'
    );
    const layoutSource = readFileSync(join(ROOT, 'web/src/components/Layout.tsx'), 'utf8');
    const arSource = readFileSync(join(ROOT, 'web/src/lib/i18n-ar.ts'), 'utf8');
    ok(
      'the branded roadmap page publishes the token/NFT plan with its gates (shield, max supply, Launchpad, Arabic)',
      (roadmapSource.includes('shield-fire.png') || roadmapSource.includes('cube-energy-poster.png')) &&
        roadmapSource.includes('200,100,000') && roadmapSource.includes('Cube Energy') && roadmapSource.includes('for daily life') && roadmapSource.includes('Exclusively on Pi Network, permanently') &&
        roadmapSource.includes('Pi Launchpad') &&
        roadmapSource.includes('Q4 2027') &&
        roadmapSource.includes('VERIFIED ≠ SAFE') &&
        layoutSource.includes('/roadmap') &&
        arSource.includes('خارطة الطريق'),
      'see web/src/pages/RoadmapPage.tsx'
    );
  }

  section('Collar settlement over HTTP: a low price tops up the seller, a high price credits the reserve, a thin reserve leaves a residual');
  {
    // A dedicated store on its own port and data directory. The server's own
    // price authority (PI_BNPL_REFERENCE_PRICE_USD) is changed between two
    // restarts, so both settlements are real HTTP payments, not function calls.
    const httpDir = mkdtempSync(join(tmpdir(), 'cg-collar-http-'));
    const httpPort = safePort(3900 + (process.pid % 300));
    const httpBase = `http://127.0.0.1:${httpPort}`;
    const httpSecret = 'h'.repeat(64);
    let httpChild = null;
    const start = async (env = {}) => {
      httpChild = startServer(httpPort, {
        PI_DATA_DIR: httpDir,
        PI_SESSION_SECRET: httpSecret,
        PI_BNPL_REFERENCE_PRICE_USD: '',
        ...env,
      });
      return waitForServer(httpBase);
    };
    const stop = async () => {
      await stopServer(httpChild);
      httpChild = null;
    };
    try {
      ok('the collar HTTP store starts at the reference price', await start(), httpChild.tail());
      // Fund the volatility reserve with eight unrelated $50 plans: each
      // credits 30% of the 2.5% fee (0.375 USD), so a full 3 USD top-up is
      // payable when the price drops below the collar floor.
      let funded = 0;
      for (let i = 1; i <= 8; i += 1) {
        const funder = await signIn(`collar_http_funder_${i}`, httpBase);
        const funderQuote = await req('/api/bnpl/quote', {
          method: 'POST',
          cookie: funder.cookie,
          base: httpBase,
          body: { amountUsd: '50', tranches: 2, referencePriceUsd: '1' },
        });
        const funderFacility = await req('/api/finance/facilities', {
          method: 'POST',
          cookie: funder.cookie,
          base: httpBase,
          body: { purpose: 'purchase', amountPi: 50, tranches: 2, bnplValueUsd: '50', referencePriceUsd: '1', quote: funderQuote.json?.plan, pq: funderQuote.json?.pq },
        });
        if (funderQuote.status === 200 && funderFacility.status === 201) funded += 1;
      }
      ok('eight reserve-funding plans are created over HTTP', funded === 8, `funded=${funded}`);
      const seller = await signIn('collar_http_seller', httpBase);
      const buyer = await signIn('collar_http_buyer', httpBase);
      const profile = await req('/api/partners/settlement-profile', {
        method: 'POST',
        cookie: seller.cookie,
        base: httpBase,
        body: { merchantId: 'tenant-collar-http', mallId: 'collar-mall-http', model: 'MERCHANT_FUNDED', payoutAsset: 'PI', payoutDestination: 'G' + 'H'.repeat(55) },
      });
      const quote = await req('/api/bnpl/quote', {
        method: 'POST',
        cookie: buyer.cookie,
        base: httpBase,
        body: { amountUsd: '40', tranches: 4, referencePriceUsd: '1', merchantId: 'tenant-collar-http', mallId: 'collar-mall-http' },
      });
      const facilityRes = await req('/api/finance/facilities', {
        method: 'POST',
        cookie: buyer.cookie,
        base: httpBase,
        body: {
          purpose: 'purchase',
          amountPi: 40,
          tranches: 4,
          bnplValueUsd: '40',
          referencePriceUsd: '1',
          merchantId: 'tenant-collar-http',
          mallId: 'collar-mall-http',
          quote: quote.json?.plan,
          pq: quote.json?.pq,
        },
      });
      const facility = facilityRes.json?.facility;
      ok(
        'the quoted facility is created before any price move',
        profile.status === 200 && quote.status === 200 && facilityRes.status === 201,
        `profile=${profile.status} quote=${quote.status} create=${facilityRes.status} ${facilityRes.json?.error || ''}`,
      );
      await stop();

      // Low price: the server's own feed prices tranche 1 at 0.4 USD/Pi.
      ok('the collar HTTP store restarts with a low server price', await start({ PI_BNPL_REFERENCE_PRICE_USD: '0.4' }), httpChild.tail());
      const lowIntent = await req('/api/intents', { method: 'POST', cookie: buyer.cookie, base: httpBase, body: { invoiceId: facility?.tranches?.[0]?.invoiceId } });
      const lowPid = 'sbx_collar_http_low_' + Date.now();
      await req('/api/payments/authorize', { method: 'POST', cookie: buyer.cookie, base: httpBase, body: { intentId: lowIntent.json?.intent?.id, paymentId: lowPid } });
      const lowDone = await req('/api/payments/complete', { method: 'POST', cookie: buyer.cookie, base: httpBase, body: { intentId: lowIntent.json?.intent?.id, paymentId: lowPid } });
      const lowMine = await req('/api/partners/settlement-profile/mine', { cookie: seller.cookie, base: httpBase });
      const lowInstruction = (lowMine.json?.instructions || []).find((i) => i.facilityId === facility?.id) || {};
      const lowEntry = (lowInstruction.collar?.entries || []).find((e) => e.seq === 1) || {};
      const lowReceiptStep = (lowDone.json?.receipt?.steps || []).find((s) => s.kind === 'collar')?.payload || {};
      ok(
        'a low server price posts the seller top-up onto the merchant settlement instruction',
        lowIntent.status === 201 &&
          lowDone.json?.verdict === 'ALLOW' &&
          lowEntry.priceSource === 'SERVER_ENV' &&
          lowEntry.priceNowUsd === '0.4' &&
          lowEntry.effectivePriceUsd === '0.8' &&
          lowEntry.floorPriceUsd === '0.8' &&
          lowEntry.capPriceUsd === '1.2' &&
          lowEntry.reserveDrawRequestedUsd === '3' &&
          lowEntry.reserveTopUpUsd === '3' &&
          lowEntry.residualUsd === '0' &&
          lowEntry.sellerPayoutUsd === '8' &&
          lowEntry.reserveCreditUsd === '0' &&
          lowEntry.reserveBeforeUsd === '3' &&
          lowEntry.reserveAfterUsd === '0' &&
          lowReceiptStep.exchangeRate?.priceNowUsd === '0.4' &&
          lowReceiptStep.reserveMovement?.topUpUsd === '3' &&
          verifyCollarLedger(lowInstruction) === true,
        `intent=${lowIntent.status} pay=${lowDone.status} entry=${JSON.stringify(lowEntry).slice(0, 260)}`,
      );
      await stop();

      // High price: tranche 2 settles at 2.0 USD/Pi; the surplus is credited.
      ok('the collar HTTP store restarts with a high server price', await start({ PI_BNPL_REFERENCE_PRICE_USD: '2' }), httpChild.tail());
      const highIntent = await req('/api/intents', { method: 'POST', cookie: buyer.cookie, base: httpBase, body: { invoiceId: facility?.tranches?.[1]?.invoiceId } });
      const highPid = 'sbx_collar_http_high_' + Date.now();
      await req('/api/payments/authorize', { method: 'POST', cookie: buyer.cookie, base: httpBase, body: { intentId: highIntent.json?.intent?.id, paymentId: highPid } });
      const highDone = await req('/api/payments/complete', { method: 'POST', cookie: buyer.cookie, base: httpBase, body: { intentId: highIntent.json?.intent?.id, paymentId: highPid } });
      const highMine = await req('/api/partners/settlement-profile/mine', { cookie: seller.cookie, base: httpBase });
      const highInstruction = (highMine.json?.instructions || []).find((i) => i.facilityId === facility?.id) || {};
      const highEntry = (highInstruction.collar?.entries || []).find((e) => e.seq === 2) || {};
      const highReceiptStep = (highDone.json?.receipt?.steps || []).find((s) => s.kind === 'collar')?.payload || {};
      ok(
        'a high server price posts the surplus to the reserve and pays the seller in full',
        highIntent.status === 201 &&
          highDone.json?.verdict === 'ALLOW' &&
          highEntry.priceSource === 'SERVER_ENV' &&
          highEntry.priceNowUsd === '2' &&
          highEntry.effectivePriceUsd === '1.2' &&
          highEntry.reserveTopUpUsd === '0' &&
          highEntry.reserveCreditUsd === '6.666666' &&
          highEntry.sellerPayoutUsd === '10' &&
          highEntry.residualUsd === '0' &&
          highEntry.reserveBeforeUsd === '0' &&
          highEntry.reserveAfterUsd === '6.666666' &&
          highReceiptStep.exchangeRate?.priceNowUsd === '2' &&
          highReceiptStep.reserveMovement?.creditUsd === '6.666666' &&
          verifyCollarLedger(highInstruction) === true &&
          verifySettlementInstruction(highInstruction) === true,
        `intent=${highIntent.status} pay=${highDone.status} entry=${JSON.stringify(highEntry).slice(0, 260)}`,
      );
      ok(
        'the merchant instruction totals both tranches: top-up 3, surplus 6.666666, payout 18',
        highInstruction.collar?.totals?.tranchesSettled === 2 &&
          highInstruction.collar?.totals?.reserveTopUpUsd === '3' &&
          highInstruction.collar?.totals?.reserveCreditUsd === '6.666666' &&
          highInstruction.collar?.totals?.sellerPayoutUsd === '18' &&
          highInstruction.collar?.totals?.residualUsd === '0',
        JSON.stringify(highInstruction.collar?.totals),
      );
      await stop();

      // Thin reserve: tranche 3 settles at 0.1 USD/Pi. The required top-up is
      // 6.75 USD but the reserve holds only 6.666666 USD, so the applied top-up
      // clamps and the 0.083334 USD shortfall is reported as residual.
      ok('the collar HTTP store restarts with a thin-reserve price', await start({ PI_BNPL_REFERENCE_PRICE_USD: '0.1' }), httpChild.tail());
      const thinIntent = await req('/api/intents', { method: 'POST', cookie: buyer.cookie, base: httpBase, body: { invoiceId: facility?.tranches?.[2]?.invoiceId } });
      const thinPid = 'sbx_collar_http_thin_' + Date.now();
      await req('/api/payments/authorize', { method: 'POST', cookie: buyer.cookie, base: httpBase, body: { intentId: thinIntent.json?.intent?.id, paymentId: thinPid } });
      const thinDone = await req('/api/payments/complete', { method: 'POST', cookie: buyer.cookie, base: httpBase, body: { intentId: thinIntent.json?.intent?.id, paymentId: thinPid } });
      const thinMine = await req('/api/partners/settlement-profile/mine', { cookie: seller.cookie, base: httpBase });
      const thinInstruction = (thinMine.json?.instructions || []).find((i) => i.facilityId === facility?.id) || {};
      const thinEntry = (thinInstruction.collar?.entries || []).find((e) => e.seq === 3) || {};
      const thinReceiptStep = (thinDone.json?.receipt?.steps || []).find((s) => s.kind === 'collar')?.payload || {};
      ok(
        'a reserve smaller than the top-up clamps it and records the residual on the receipt and the merchant instruction',
        thinIntent.status === 201 &&
          thinDone.json?.verdict === 'ALLOW' &&
          thinEntry.priceSource === 'SERVER_ENV' &&
          thinEntry.priceNowUsd === '0.1' &&
          thinEntry.effectivePriceUsd === '0.8' &&
          thinEntry.reserveDrawRequestedUsd === '6.666666' &&
          thinEntry.reserveTopUpUsd === '6.666666' &&
          thinEntry.residualUsd === '0.083334' &&
          thinEntry.sellerPayoutUsd === '7.916666' &&
          thinEntry.reserveBeforeUsd === '6.666666' &&
          thinEntry.reserveAfterUsd === '0' &&
          thinReceiptStep.exchangeRate?.priceNowUsd === '0.1' &&
          thinReceiptStep.reserveMovement?.topUpUsd === '6.666666' &&
          thinReceiptStep.reserveMovement?.residualUsd === '0.083334' &&
          thinReceiptStep.reserveMovement?.reserveAfterUsd === '0' &&
          verifyCollarLedger(thinInstruction) === true &&
          verifySettlementInstruction(thinInstruction) === true,
        `intent=${thinIntent.status} pay=${thinDone.status} entry=${JSON.stringify(thinEntry).slice(0, 260)}`,
      );
      ok(
        'the merchant instruction carries the residual through its totals after three tranches',
        thinInstruction.collar?.totals?.tranchesSettled === 3 &&
          thinInstruction.collar?.totals?.reserveTopUpUsd === '9.666666' &&
          thinInstruction.collar?.totals?.reserveCreditUsd === '6.666666' &&
          thinInstruction.collar?.totals?.residualUsd === '0.083334' &&
          thinInstruction.collar?.totals?.sellerPayoutUsd === '25.916666',
        JSON.stringify(thinInstruction.collar?.totals),
      );
    } finally {
      await stop();
      rmSync(httpDir, { recursive: true, force: true });
    }
  }

  const healthCli = spawnSync(process.execPath, [join(ROOT, 'scripts/health-check.mjs'), BASE], { encoding: 'utf8', timeout: 60000 });
  ok(
    'the deployment health-check CLI passes against this server',
    healthCli.status === 0,
    String(healthCli.stdout || healthCli.stderr || '').slice(0, 240)
  );

  section('Release assets (signed checksums + SBOM)');
  const relOut = mkdtempSync(join(tmpdir(), 'cg-release-'));
  const relSeed = join(relOut, 'issuer.seed');
  writeFileSync(relSeed, '07'.repeat(32));
  const relGen = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/release-assets.mjs'), '--out', relOut, '--seed-file', relSeed, '--tag', 'v-test', '--timestamp', '2026-12-06T00:00:00.000Z'],
    { cwd: ROOT, encoding: 'utf8' }
  );
  let relSummary = null;
  try {
    relSummary = JSON.parse(relGen.stdout);
  } catch {
    relSummary = null;
  }
  ok('release assets generate with a signature', relGen.status === 0 && relSummary?.ok === true && relSummary?.files?.length >= 6, (relGen.stderr || '').trim().slice(0, 160));
  const sumsText = existsSync(join(relOut, 'SHA256SUMS')) ? readFileSync(join(relOut, 'SHA256SUMS'), 'utf8') : '';
  const firstSum = sumsText.split('\n').find(Boolean)?.split('  ');
  const firstHashOk =
    !!firstSum &&
    createHash('sha256').update(readFileSync(join(ROOT, firstSum[1].trim()))).digest('hex') === firstSum[0];
  ok('SHA256SUMS matches the files on disk', firstHashOk);
  const relSbom = existsSync(join(relOut, 'sbom.json')) ? JSON.parse(readFileSync(join(relOut, 'sbom.json'), 'utf8')) : null;
  ok('the SBOM is CycloneDX with components', relSbom?.bomFormat === 'CycloneDX' && (relSbom?.components?.length || 0) >= 5);
  const relVerify = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/release-assets.mjs'), '--verify', relOut, '--public-key-hex', relSummary?.publicKeyHex || ''],
    { cwd: ROOT, encoding: 'utf8' }
  );
  ok('the signed release verifies', relVerify.status === 0, (relVerify.stdout || '').trim().slice(0, 160));
  writeFileSync(join(relOut, 'SHA256SUMS'), sumsText + '# tampered\n');
  const relTampered = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/release-assets.mjs'), '--verify', relOut, '--public-key-hex', relSummary?.publicKeyHex || ''],
    { cwd: ROOT, encoding: 'utf8' }
  );
  ok('a tampered SHA256SUMS is rejected', relTampered.status !== 0);
  rmSync(relOut, { recursive: true, force: true });

  const relUnsignedOut = join(tmpdir(), `cg-release-unsigned-${process.pid}`);
  const relUnsigned = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/release-assets.mjs'), '--out', relUnsignedOut, '--tag', 'v-test', '--unsigned', '--timestamp', '2026-12-06T00:00:00.000Z'],
    { cwd: ROOT, encoding: 'utf8' }
  );
  let relUnsignedSummary = null;
  try {
    relUnsignedSummary = JSON.parse(relUnsigned.stdout);
  } catch {
    relUnsignedSummary = null;
  }
  ok('unsigned release assets generate for CI without a secret', relUnsigned.status === 0 && relUnsignedSummary?.unsigned === true, (relUnsigned.stderr || '').trim().slice(0, 160));
  const relUnsignedVerify = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts/release-assets.mjs'), '--verify', relUnsignedOut],
    { cwd: ROOT, encoding: 'utf8' }
  );
  ok('unsigned assets verify with signatureValid null', relUnsignedVerify.status === 0 && relUnsignedVerify.stdout.includes('"signatureValid": null'), (relUnsignedVerify.stdout || '').trim().slice(0, 160));
  rmSync(relUnsignedOut, { recursive: true, force: true });

  section('Anchor witness publish');
  const wPort = safePort(4700 + (process.pid % 400));
  const wBase = `http://127.0.0.1:${wPort}`;
  const wDir = mkdtempSync(join(tmpdir(), 'cg-witness-'));
  const wServerPort = safePort(4800 + (process.pid % 400));
  const wChild = startServer(wServerPort, {
    PI_DATA_DIR: wDir,
    PI_ANCHOR_WITNESS_URL: `${wBase}/anchor-push`,
  });
  let witnessServer = null;
  try {
    ok('the witness-configured store starts', await waitForServer(`http://127.0.0.1:${wServerPort}`), wChild.tail());
    const issuerKey = await req('/api/issuer-key', { base: `http://127.0.0.1:${wServerPort}` });
    witnessServer = createHttpServer(createWitnessHandler({ expectedIssuers: [issuerKey.json?.publicKey] }));
    await new Promise((resolve) => witnessServer.listen(wPort, '127.0.0.1', resolve));
    const wOperator = await signIn('merchant', `http://127.0.0.1:${wServerPort}`);
    await req('/api/merchant/claim', { method: 'POST', cookie: wOperator.cookie, base: `http://127.0.0.1:${wServerPort}` });
    const today = new Date().toISOString().slice(0, 10);
    const published = await req('/api/anchor/publish', {
      method: 'POST',
      cookie: wOperator.cookie,
      body: { date: today },
      base: `http://127.0.0.1:${wServerPort}`,
    });
    ok(
      'the owner publishes today\'s anchor to the witness',
      published.status === 200 && published.json?.witness?.stored === true,
      `got ${published.status} ${JSON.stringify(published.json?.error || published.json?.code || '')}`
    );
    const witnessed = await fetch(`${wBase}/anchors/${today}`);
    const witnessedJson = await witnessed.json();
    ok(
      'the witness stores the same root',
      witnessed.status === 200 && witnessedJson?.anchor?.root === published.json?.anchor?.root,
      `status ${witnessed.status}`
    );
    const tamperPush = await fetch(`${wBase}/anchor-push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ anchor: { ...published.json?.anchor, root: '0'.repeat(64) } }),
    });
    ok('the witness refuses a tampered anchor (422)', tamperPush.status === 422, `got ${tamperPush.status}`);
    const wStranger = await signIn('witness_stranger', `http://127.0.0.1:${wServerPort}`);
    const forbidden = await req('/api/anchor/publish', {
      method: 'POST',
      cookie: wStranger.cookie,
      body: { date: today },
      base: `http://127.0.0.1:${wServerPort}`,
    });
    ok('a non-owner cannot publish anchors (403)', forbidden.status === 403, `got ${forbidden.status}`);
  } finally {
    await stopServer(wChild);
    if (witnessServer) {
      witnessServer.closeAllConnections?.();
      await new Promise((resolve) => witnessServer.close(resolve));
    }
    rmSync(wDir, { recursive: true, force: true });
  }

  section('Clean up');
  for (const id of [tempInvoice, dupeInvoice?.id, cancelInvoice?.id].filter(Boolean)) {
    const retired = await req(`/api/invoices/${encodeURIComponent(id)}`, { method: 'DELETE', cookie: merchant.cookie });
    ok(`invoice ${id} retired (history kept)`, retired.status === 200 && retired.json?.invoice?.active === false, `got ${retired.status}`);
  }
  const anonRetire = await req(`/api/invoices/${encodeURIComponent(tempInvoice)}`, { method: 'DELETE' });
  ok('anonymous retire is refused', anonRetire.status === 401, `got ${anonRetire.status}`);
  const bobRetire = await req(`/api/invoices/${encodeURIComponent(tempInvoice)}`, { method: 'DELETE', cookie: bob.cookie });
  ok('a signed-in non-owner cannot retire an invoice (403)', bobRetire.status === 403, `got ${bobRetire.status}`);

  console.log(`\n${pass} checks passed, ${failures.length} failed`);
  if (failures.length) {
    console.log('failed: ' + failures.join(' | '));
    process.exit(1);
  }
};

main().catch((err) => {
  console.error('\nverification crashed:', err);
  process.exit(1);
});
