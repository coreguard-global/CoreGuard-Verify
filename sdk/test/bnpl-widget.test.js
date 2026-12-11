import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { planBnpl } from '../bnpl-plan.js';
import { planBnpl as serverPlan, BNPL_VERSION } from '../../server/pi-bnpl.mjs';
import widget, {
  WIDGET_VERSION,
  DEFAULT_BRAND,
  planBnplPreview,
  planLine,
  renderCardHtml,
  resolveBrand,
} from '../../web/public/sdk/cg-bnpl-widget.js';

const ENDPOINT = 'https://coreguard-verify.vercel.app';

test('the browser copy is byte-identical to the shared module', () => {
  const shared = readFileSync(new URL('../bnpl-plan.js', import.meta.url), 'utf8');
  const browser = readFileSync(new URL('../../web/public/sdk/bnpl-plan.js', import.meta.url), 'utf8');
  assert.equal(browser, shared);
});

test('server quote and widget preview use the exact same function', () => {
  assert.equal(serverPlan, planBnpl);
  assert.equal(planBnplPreview, planBnpl);
  assert.equal(widget.planBnpl, planBnpl);
});

test('the shared plan produces the documented collar numbers', () => {
  const plan = planBnpl({ amountUsd: '100', tranches: 4, referencePriceUsd: '1' });
  assert.equal(plan.v, BNPL_VERSION);
  assert.equal(plan.tranches.length, 4);
  assert.equal(plan.floorPriceUsd, '0.8');
  assert.equal(plan.capPriceUsd, '1.2');
  assert.deepEqual(
    plan.tranches.map((t) => t.valueUsd),
    ['25', '25', '25', '25'],
  );
  assert.equal(plan.tranches[0].maxPiAtFloor, '31.25');
  assert.equal(plan.tranches[0].minPiAtCap, '20.8333334');
  assert.equal(plan.totals.feeUsd, '2.5');
  assert.equal(plan.totals.reserveContributionUsd, '0.75');
  assert.equal(plan.totals.platformNetUsd, '1.75');
});

test('tranche values always sum to the plan value (micro rounding)', () => {
  const plan = planBnpl({ amountUsd: '100', tranches: 3, referencePriceUsd: '1' });
  const sum = plan.tranches.reduce((acc, t) => acc + BigInt(t.valueUsd.replace('.', '')), 0n);
  assert.equal(sum, 100000000n);
  assert.equal(plan.tranches[0].valueUsd, '33.333334');
  assert.equal(plan.tranches[2].valueUsd, '33.333333');
});

test('invalid inputs are refused, never rendered', () => {
  assert.throws(() => planBnpl({ amountUsd: '0', tranches: 4, referencePriceUsd: '1' }));
  assert.throws(() => planBnpl({ amountUsd: '100', tranches: 0, referencePriceUsd: '1' }));
  assert.throws(() => planBnpl({ amountUsd: '100', tranches: 61, referencePriceUsd: '1' }));
  assert.throws(() => planBnpl({ amountUsd: '100', tranches: 4, referencePriceUsd: '0' }));
  assert.throws(() => planBnpl({ amountUsd: '100', tranches: 4, referencePriceUsd: '1', bandPct: 0 }));
  assert.throws(() => planBnpl({ amountUsd: '1.1234567', tranches: 4, referencePriceUsd: '1' }));
});

test('default brand uses the official shield and CoreGuard name', () => {
  const brand = resolveBrand({}, ENDPOINT);
  assert.equal(brand.name, DEFAULT_BRAND.name);
  assert.equal(brand.color, DEFAULT_BRAND.color);
  assert.equal(brand.logo, `${ENDPOINT}/assets/brand/shield.png`);
  assert.equal(brand.isDefault, true);
});

test('white-label name, colour and logo are applied', () => {
  const brand = resolveBrand(
    { brandName: 'Acme Mall', brandColor: '#0055FF', logoUrl: 'https://cdn.example.com/acme.png' },
    ENDPOINT,
  );
  assert.equal(brand.name, 'Acme Mall');
  assert.equal(brand.color, '#0055ff');
  assert.equal(brand.logo, 'https://cdn.example.com/acme.png');
  assert.equal(brand.isDefault, false);
});

test('unsafe or malformed white-label values fall back to the official brand', () => {
  const badColor = resolveBrand({ brandColor: 'red' }, ENDPOINT);
  assert.equal(badColor.color, DEFAULT_BRAND.color);
  const badLogo = resolveBrand({ logoUrl: 'javascript:alert(1)' }, ENDPOINT);
  assert.equal(badLogo.logo, `${ENDPOINT}/assets/brand/shield.png`);
  const longName = resolveBrand({ brandName: 'x'.repeat(200) }, ENDPOINT);
  assert.equal(longName.name.length, 40);
});

test('the card shows the plan numbers from the plan object only', () => {
  const plan = planBnpl({ amountUsd: '100', tranches: 4, referencePriceUsd: '1' });
  assert.equal(planLine(plan), '4 payments · up to 31.25 Pi per tranche · incl. service fee 2.5');
  const html = renderCardHtml({ amountUsd: '100', tranches: 4, referencePriceUsd: '1' }, plan, 'en');
  assert.match(html, /4 payments/);
  assert.match(html, /31\.25 Pi/);
  assert.match(html, /service fee 2\.5/);
  assert.match(html, /\/assets\/brand\/shield\.png/);
});

test('white-label markup carries the custom brand and escapes injected text', () => {
  const plan = planBnpl({ amountUsd: '100', tranches: 4, referencePriceUsd: '1' });
  const html = renderCardHtml(
    {
      amountUsd: '100',
      tranches: 4,
      referencePriceUsd: '1',
      brandName: '<img src=x onerror=alert(1)>',
      brandColor: '#0055FF',
      logoUrl: 'https://cdn.example.com/acme.png',
    },
    plan,
    'en',
  );
  assert.match(html, /--cg:#0055ff/);
  assert.match(html, /https:\/\/cdn\.example\.com\/acme\.png/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
});

test('the card links to the CoreGuard app and keeps the plan inputs', () => {
  const plan = planBnpl({ amountUsd: '100', tranches: 4, referencePriceUsd: '1' });
  const html = renderCardHtml({ amountUsd: '100', tranches: 4, referencePriceUsd: '1' }, plan, 'ar');
  assert.match(html, /\/app\.html\?bnpl=1&amp;amountUsd=100&amp;tranches=4&amp;referencePriceUsd=1/);
  assert.match(html, /dir="rtl"/);
  assert.equal(WIDGET_VERSION, '1.3.0');
});
