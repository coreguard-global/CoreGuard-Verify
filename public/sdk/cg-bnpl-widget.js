/**
 * CoreGuard BNPL widget — the embeddable "Pay with Pi through CoreGuard" card.
 *
 * Any Pi app, Web2/Web3 app, store, mall, company or factory can drop this
 * in at checkout. One branded payment-method card, in the merchant's own
 * page language (Arabic when the host page is Arabic, English otherwise):
 *
 *   <script type="module">
 *     import { mountBnpl } from 'https://coreguard-verify.vercel.app/sdk/cg-bnpl-widget.js';
 *     mountBnpl({ element: '#bnpl-slot', amountUsd: '100', tranches: 4, referencePriceUsd: '1' });
 *   </script>
 *
 *   <!-- or, classic script + global: -->
 *   <script src="https://coreguard-verify.vercel.app/sdk/cg-bnpl-widget.js"></script>
 *   <script>CoreGuardBNPL.mount({ element: '#bnpl-slot', amountUsd: '100', referencePriceUsd: '1' });</script>
 *
 * What it is honest about: this computes the same collar plan the server
 * issues (value-denominated tranches, band-edge Pi bounds, fee split) as a
 * PREVIEW. The binding plan is issued server-side when the customer
 * continues into CoreGuard and signs in with Pi (official SDK) — the widget
 * never collects keys, passwords, or payments itself. Installments always
 * settle in Pi only; how the partner settles afterwards is their private
 * off-platform choice. The CTA deep-links into the CoreGuard app
 * (?bnpl=1&amountUsd=..&tranches=..&referencePriceUsd=..) where the binding
 * plan is issued after official Pi sign-in.
 */

/**
 * Widget version. Hosts load this file from our URL (never a vendored
 * copy), so every embedder automatically receives improvements and fixes
 * on their next page load — pinning ?v= is supported for hosts that want
 * a frozen version, at their own risk of going stale.
 */
export const WIDGET_VERSION = '1.2.0';

const STRINGS = {
  en: {
    title: 'Pay with Pi through CoreGuard',
    sub: 'Buy Now, Pay Later · installments in Pi only',
    cta: 'Get my installment plan',
    payments: 'payments',
    upTo: 'up to',
    perTranche: 'per tranche',
    fee: 'incl. service fee',
    fine: 'Quote preview — your binding plan is issued securely inside CoreGuard. Installments settle in Pi only.',
    priceDown: 'Live Pi price unavailable — open CoreGuard to get today’s plan.',
  },
  ar: {
    title: 'ادفع بالـPi من خلال CoreGuard',
    sub: 'اشترِ الآن وادفع لاحقًا · أقساط بالـPi فقط',
    cta: 'احصل على خطة أقساطي',
    payments: 'دفعات',
    upTo: 'حتى',
    perTranche: 'للدفعة',
    fee: 'تشمل رسوم الخدمة',
    fine: 'معاينة عرض — خطتك الملزمة تُصدر بأمان داخل CoreGuard. الأقساط تُسدّد بالـPi فقط.',
    priceDown: 'سعر Pi اللحظي غير متاح — افتح CoreGuard للحصول على خطة اليوم.',
  },
};

function pickLang(explicit) {
  const raw = String(explicit || (typeof document !== 'undefined' ? document.documentElement.lang || '' : '')).toLowerCase();
  return raw === 'ar' || raw.startsWith('ar') ? 'ar' : 'en';
}

/* --- decimal helpers (mirror server/pi-bnpl.mjs exactly) --- */
const MICRO = 1000000n;
const STROOP = 10000000n;
const ceilDiv = (a, b) => (a + b - 1n) / b;

function toMicro(value, label) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(value ?? '').trim());
  if (!m) throw new TypeError(`${label} must be a non-negative decimal with at most 6 fractional digits`);
  return BigInt(m[1]) * MICRO + BigInt((m[2] || '').padEnd(6, '0'));
}
function fromMicro(v) {
  const whole = v / MICRO;
  const frac = (v % MICRO).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}
function fromStroops(v) {
  const whole = v / STROOP;
  const frac = (v % STROOP).toString().padStart(7, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/**
 * Local preview of the server plan (same collar math, no network needed):
 * value tranches, per-tranche Pi bounds at the band edges, fee split.
 */
export function planBnplPreview({ amountUsd, tranches = 4, referencePriceUsd, bandPct = 20, feeBps = 250, reserveSharePctOfFee = 30 } = {}) {
  const total = toMicro(amountUsd, 'amountUsd');
  if (total <= 0n) throw new TypeError('amountUsd must be greater than zero');
  const ref = toMicro(referencePriceUsd, 'referencePriceUsd');
  if (ref <= 0n) throw new TypeError('referencePriceUsd must be greater than zero');
  const n = Math.trunc(Number(tranches));
  if (!Number.isFinite(n) || n < 1 || n > 60) throw new TypeError('tranches must be an integer in [1, 60]');
  const band = BigInt(Math.trunc(Number(bandPct)));
  const floorPrice = (ref * (100n - band)) / 100n;
  const capPrice = (ref * (100n + band)) / 100n;
  const base = total / BigInt(n);
  const remainder = total % BigInt(n);
  const schedule = [];
  for (let i = 0; i < n; i += 1) {
    const valueMicro = base + (BigInt(i) < remainder ? 1n : 0n);
    schedule.push({
      seq: i + 1,
      valueUsd: fromMicro(valueMicro),
      maxPiAtFloor: fromStroops(ceilDiv(valueMicro * STROOP, floorPrice)),
      minPiAtCap: fromStroops(ceilDiv(valueMicro * STROOP, capPrice)),
    });
  }
  const feeTotal = (total * BigInt(Math.trunc(Number(feeBps))) + 5000n) / 10000n;
  const reserve = (feeTotal * BigInt(Math.trunc(Number(reserveSharePctOfFee)))) / 100n;
  return {
    referencePriceUsd: fromMicro(ref),
    tranches: schedule,
    totals: { valueUsd: fromMicro(total), feeUsd: fromMicro(feeTotal), reserveContributionUsd: fromMicro(reserve) },
  };
}

const CSS = `
.card{font-family:Inter,system-ui,sans-serif;border:1px solid rgba(255,138,0,.4);border-radius:22px;overflow:hidden;background:linear-gradient(180deg,#141C26,#0B0F14);color:#E6ECF5;max-width:430px;box-shadow:0 24px 60px -28px rgba(255,138,0,.5)}
.head{display:flex;align-items:center;gap:14px;padding:18px 20px 0}
.logo{width:60px;height:60px;flex:0 0 auto}
.headtext{display:flex;flex-direction:column;gap:4px;min-width:0}
.brandrow{display:flex;align-items:center;gap:10px}
.brand{font-weight:800;font-size:16px;color:#fff;letter-spacing:.3px}
.brand span{color:#FF8A00}
.pill{font-size:10px;font-weight:800;letter-spacing:1px;color:#FFB03A;border:1px solid rgba(255,138,0,.55);border-radius:999px;padding:4px 10px}
.title{font-size:20px;font-weight:800;color:#fff;line-height:1.25}
.body{padding:14px 20px 20px;display:flex;flex-direction:column;gap:10px}
.sub{font-size:13px;color:#93A1B4}
.plan{font-size:13.5px;font-weight:600;color:#E6ECF5;background:rgba(255,255,255,.04);border:1px solid rgba(245,247,250,.1);border-radius:12px;padding:10px 12px}
.fine{font-size:11px;color:#78889C;line-height:1.5}
.cta{display:block;text-align:center;text-decoration:none;font-weight:700;font-size:15px;color:#fff;background:linear-gradient(135deg,#FFB03A,#FF8A00 55%,#E85D04);border-radius:999px;padding:12px 18px;box-shadow:0 10px 26px -12px rgba(255,138,0,.7)}
.cta:hover{filter:brightness(1.07)}
`;

function ctaHref(opts, plan, endpoint) {
  const base = opts.ctaUrl || endpoint + '/sanad.html';
  const sep = base.includes('?') ? '&' : '?';
  const params = new URLSearchParams({
    bnpl: '1',
    amountUsd: String(opts.amountUsd),
    tranches: String(plan.tranches.length),
    referencePriceUsd: plan.referencePriceUsd || String(opts.referencePriceUsd),
  });
  return `${base}${sep}${params.toString()}`;
}

/**
 * Auto-registration beacon: the moment the widget mounts on a partner
 * site, its identity (name, URL, logo, brand color) is recorded locally
 * so the partner appears on our public wall instantly. Fire-and-forget
 * (sendBeacon / no-cors): a failed beacon must never break checkout.
 * Entries are self-declared and shown as unverified until a partner
 * application is approved.
 */
function registerPartner(opts, endpoint) {
  try {
    const payload = {
      name: opts.partnerName || (typeof document !== 'undefined' ? document.title || location.hostname : ''),
      url: opts.partnerUrl || (typeof location !== 'undefined' ? location.href : ''),
      origin: typeof location !== 'undefined' ? location.origin : null,
      merchantId: opts.merchantId || null,
      logoUrl: opts.logoUrl || null,
      primaryColor: opts.primaryColor || null,
      lang: pickLang(opts.lang),
    };
    const url = endpoint + '/api/partners/widget/register';
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(url, new Blob([JSON.stringify(payload)], { type: 'text/plain' }));
    } else if (typeof fetch === 'function') {
      fetch(url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload) }).catch(() => {});
    }
  } catch {
    /* registration is best-effort; checkout rendering already happened */
  }
}

function renderInto(root, opts, plan, lang) {
  const t = STRINGS[lang];
  const first = plan.tranches[0];
  const endpoint = String(opts.endpoint || 'https://coreguard-verify.vercel.app').replace(/\/$/, '');
  root.innerHTML = `
    <style>${CSS}</style>
    <div class="card" lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">
      <div class="head">
        <img class="logo" src="${endpoint}/assets/brand/shield-mark.svg" alt="" aria-hidden="true" />
        <div class="headtext">
          <div class="brandrow"><span class="brand">Core<span>Guard</span></span><span class="pill">BNPL</span></div>
          <div class="title">${t.title}</div>
        </div>
      </div>
      <div class="body">
        <div class="sub">${t.sub}</div>
        <div class="plan">${plan.tranches.length} ${t.payments} · ${t.upTo} ${first.maxPiAtFloor} Pi ${t.perTranche} · ${t.fee} ${plan.totals.feeUsd}</div>
        <a class="cta" href="${ctaHref(opts, plan, endpoint)}" target="_top" rel="noopener">${t.cta}</a>
        <div class="fine">${t.fine}</div>
      </div>
    </div>`;
}

/**
 * Mount the branded BNPL card into a host element.
 * opts: {element, amountUsd, referencePriceUsd, tranches?, bandPct?, feeBps?,
 *        reserveSharePctOfFee?, lang?, endpoint?, ctaUrl?}
 * Returns the computed preview plan.
 */
export function mountBnpl(opts = {}) {
  const el = typeof opts.element === 'string' ? document.querySelector(opts.element) : opts.element;
  if (!el) throw new Error('CoreGuardBNPL.mount: element not found — pass a selector or HTMLElement');
  const lang = pickLang(opts.lang);
  const endpoint = String(opts.endpoint || 'https://coreguard-verify.vercel.app').replace(/\/$/, '');
  const host = typeof el.attachShadow === 'function' ? el.attachShadow({ mode: 'open' }) : el;
  if (opts.register !== false) registerPartner(opts, endpoint);
  const renderPlan = () => {
    const plan = planBnplPreview(opts);
    renderInto(host, opts, plan, lang);
    return plan;
  };
  if (opts.referencePriceUsd != null && String(opts.referencePriceUsd).trim() !== '') return renderPlan();
  // No caller-supplied price: fetch the server's live multi-source median reference price
  // (CORS-open by design) so the preview tracks the market.
  return fetch(endpoint + '/api/bnpl/price')
    .then((res) => {
      if (!res.ok) throw new Error(`price HTTP ${res.status}`);
      return res.json();
    })
    .then((data) => {
      const price = data && data.priceUsd ? String(data.priceUsd) : '';
      if (!price) throw new Error('price missing');
      return renderPlanWithPrice(opts, price, host, lang, endpoint);
    })
    .catch(() => {
      renderUnavailable(host, opts, lang, endpoint);
      throw new Error('CoreGuardBNPL: live Pi price unavailable — pass referencePriceUsd or retry inside CoreGuard');
    });
}

function renderPlanWithPrice(opts, referencePriceUsd, host, lang, endpoint) {
  const plan = planBnplPreview({ ...opts, referencePriceUsd });
  renderInto(host, { ...opts, referencePriceUsd }, plan, lang, endpoint);
  return plan;
}

function renderUnavailable(host, opts, lang, endpoint) {
  const t = STRINGS[lang];
  const cta = opts.ctaUrl || endpoint + '/sanad.html';
  host.innerHTML = `<style>${CSS}</style><div class="card" lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><div class="head"><img class="logo" src="${endpoint}/assets/brand/shield-mark.svg" alt="" aria-hidden="true" /><div class="headtext"><div class="brandrow"><span class="brand">Core<span>Guard</span></span><span class="pill">BNPL</span></div><div class="title">${t.title}</div></div></div><div class="body"><div class="sub">${t.sub}</div><div class="fine">${t.priceDown}</div><a class="cta" href="${cta}" target="_top" rel="noopener">${t.cta}</a></div></div>`;
}

const api = { mount: mountBnpl, mountBnpl, planBnplPreview, version: WIDGET_VERSION };
if (typeof window !== 'undefined') window.CoreGuardBNPL = api;
export default api;
