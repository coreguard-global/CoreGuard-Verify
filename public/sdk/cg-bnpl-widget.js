/**
 * CoreGuard BNPL widget — the embeddable "Pay with Pi through CoreGuard" card.
 *
 * Any Pi app, Web2/Web3 app, store, mall, company or factory can drop this
 * in at checkout. One branded payment-method card, in the merchant's own
 * page language (Arabic when the host page is Arabic, English otherwise):
 *
 *   <script type="module">
 *     import { mountBnpl } from 'https://coreguard-verify.vercel.app/sdk/cg-bnpl-widget.js';
 *     mountBnpl({ element: '#bnpl-slot', amountUsd: '100', referencePriceUsd: '1', tranches: 4 });
 *   </script>
 *
 * White-label options (all optional):
 *   brandName    display name          default "CoreGuard"
 *   brandColor   checkout accent       default "#FF8A00" (#rrggbb)
 *   logoUrl      absolute http(s) logo default official CoreGuard shield
 *   partnerName / primaryColor         accepted as aliases for registration
 *
 * What it is honest about: the preview and the server quote call the same
 * `planBnpl` function from the shared `sdk/bnpl-plan.js`, so the numbers
 * cannot drift. The browser resolves this to the generated copy at
 * `/sdk/bnpl-plan.js`; Node resolves it to the source file.
 * The preview is not the binding plan: CoreGuard issues that server-side
 * after official Pi sign-in. The widget never collects keys, passwords or
 * payments. Installments always settle in Pi only.
 */

import { planBnpl } from '../../../sdk/bnpl-plan.js';

/**
 * Widget version. Hosts load this file from our URL (never a vendored
 * copy), so every embedder automatically receives improvements and fixes
 * on their next page load — pinning ?v= is supported for hosts that want
 * a frozen version, at their own risk of going stale.
 */
export const WIDGET_VERSION = '1.3.0';

export const DEFAULT_BRAND = Object.freeze({
  name: 'CoreGuard',
  color: '#FF8A00',
  logoPath: '/assets/brand/shield.png',
});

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

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanName(value) {
  const text = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.slice(0, 40);
}

function cleanColor(value) {
  const text = String(value ?? '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(text) ? text.toLowerCase() : null;
}

function cleanEndpoint(value) {
  const fallback = 'https://coreguard-verify.vercel.app';
  try {
    const url = new URL(String(value || fallback));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return fallback;
    return url.href.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

function cleanLogo(value, endpoint) {
  if (!value) return endpoint + DEFAULT_BRAND.logoPath;
  try {
    const url = new URL(String(value));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return endpoint + DEFAULT_BRAND.logoPath;
    return url.href;
  } catch {
    return endpoint + DEFAULT_BRAND.logoPath;
  }
}

function mix(hex, target, amount) {
  const parse = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = parse(hex);
  const b = parse(target);
  const out = a.map((v, i) => Math.round(v + (b[i] - v) * amount));
  return '#' + out.map((v) => v.toString(16).padStart(2, '0')).join('');
}

function alpha(hex, value) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${value})`;
}

/**
 * Sanitise white-label options. Invalid colours and non-http(s) logos fall
 * back to the official brand; the name is stripped of control characters.
 */
export function resolveBrand(opts = {}, endpoint = '') {
  const base = cleanEndpoint(endpoint || opts.endpoint);
  const color = cleanColor(opts.brandColor ?? opts.primaryColor) || DEFAULT_BRAND.color;
  const name = cleanName(opts.brandName ?? opts.partnerName) || DEFAULT_BRAND.name;
  return {
    name,
    color,
    colorHi: mix(color, '#ffffff', 0.35),
    colorDark: mix(color, '#000000', 0.22),
    colorSoft: alpha(color, 0.45),
    logo: cleanLogo(opts.logoUrl, base),
    endpoint: base,
    isDefault: name === DEFAULT_BRAND.name && color === DEFAULT_BRAND.color,
  };
}

/** The one plan line shown on the card, built from the plan object only. */
export function planLine(plan, lang = 'en') {
  const t = STRINGS[lang] || STRINGS.en;
  const first = plan.tranches[0];
  return `${plan.tranches.length} ${t.payments} · ${t.upTo} ${first.maxPiAtFloor} Pi ${t.perTranche} · ${t.fee} ${plan.totals.feeUsd}`;
}

function ctaHref(opts, plan, endpoint) {
  const base = opts.ctaUrl || endpoint + '/app.html';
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
 * Card markup. Exported so tests can assert the white-label output and
 * that every number comes from the plan object.
 */
export function renderCardHtml(opts = {}, plan, lang = 'en') {
  const t = STRINGS[lang] || STRINGS.en;
  const brand = resolveBrand(opts);
  const endpoint = brand.endpoint;
  const brandHtml =
    brand.name === DEFAULT_BRAND.name ? 'Core<span>Guard</span>' : escapeHtml(brand.name);
  const style =
    `--cg:${brand.color};--cg-hi:${brand.colorHi};--cg-dark:${brand.colorDark};--cg-soft:${brand.colorSoft}`;
  return `<style>${CSS}</style>
    <div class="card" lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" style="${style}">
      <div class="head">
        <img class="logo" src="${escapeHtml(brand.logo)}" alt="" aria-hidden="true" />
        <div class="headtext">
          <div class="brandrow"><span class="brand">${brandHtml}</span><span class="pill">BNPL</span></div>
          <div class="title">${t.title}</div>
        </div>
      </div>
      <div class="body">
        <div class="sub">${t.sub}</div>
        <div class="plan">${planLine(plan, lang)}</div>
        <a class="cta" href="${escapeHtml(ctaHref(opts, plan, endpoint))}" target="_top" rel="noopener">${t.cta}</a>
        <div class="fine">${t.fine}</div>
      </div>
    </div>`;
}

const CSS = `
.card{--cg:#FF8A00;--cg-hi:#FFB03A;--cg-dark:#C76B00;--cg-soft:rgba(255,138,0,.4);font-family:Inter,system-ui,sans-serif;border:1px solid var(--cg-soft);border-radius:22px;overflow:hidden;background:linear-gradient(180deg,#141C26,#0B0F14);color:#E6ECF5;max-width:430px;box-shadow:0 24px 60px -28px var(--cg-soft)}
.head{display:flex;align-items:center;gap:14px;padding:18px 20px 0}
.logo{width:60px;height:60px;flex:0 0 auto;object-fit:contain}
.headtext{display:flex;flex-direction:column;gap:4px;min-width:0}
.brandrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.brand{font-weight:800;font-size:16px;color:#fff;letter-spacing:.3px}
.brand span{color:var(--cg)}
.pill{font-size:10px;font-weight:800;letter-spacing:1px;color:var(--cg-hi);border:1px solid var(--cg-soft);border-radius:999px;padding:4px 10px}
.title{font-size:20px;font-weight:800;color:#fff;line-height:1.25}
.body{padding:14px 20px 20px;display:flex;flex-direction:column;gap:10px}
.sub{font-size:13px;color:#93A1B4}
.plan{font-size:13.5px;font-weight:600;color:#E6ECF5;background:rgba(255,255,255,.04);border:1px solid rgba(245,247,250,.1);border-radius:12px;padding:10px 12px}
.fine{font-size:11px;color:#78889C;line-height:1.5}
.cta{display:block;text-align:center;text-decoration:none;font-weight:700;font-size:15px;color:#fff;background:linear-gradient(135deg,var(--cg-hi),var(--cg) 55%,var(--cg-dark));border-radius:999px;padding:12px 18px;box-shadow:0 10px 26px -12px var(--cg-soft)}
.cta:hover{filter:brightness(1.07)}
`;

/**
 * Auto-registration beacon: the moment the widget mounts on a partner
 * site, its identity (name, URL, logo, brand color) is recorded locally
 * so the partner appears on our public wall instantly. Fire-and-forget
 * (sendBeacon / no-cors): a failed beacon must never break checkout.
 * Entries are self-declared and shown as unverified until a partner
 * application is approved.
 */
function registerPartner(opts, endpoint, brand) {
  try {
    const payload = {
      name: brand.name,
      url: opts.partnerUrl || (typeof location !== 'undefined' ? location.href : ''),
      origin: typeof location !== 'undefined' ? location.origin : null,
      merchantId: opts.merchantId || null,
      logoUrl: brand.logo.startsWith('http') ? brand.logo : null,
      primaryColor: brand.color,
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

function renderInto(root, opts, plan, lang, endpoint) {
  root.innerHTML = renderCardHtml({ ...opts, endpoint }, plan, lang);
}

/**
 * Mount the branded BNPL card into a host element.
 * opts: {element, amountUsd, referencePriceUsd, tranches?, bandPct?, feeBps?,
 *        reserveSharePctOfFee?, lang?, endpoint?, ctaUrl?, brandName?,
 *        brandColor?, logoUrl?, partnerName?, primaryColor?}
 * Returns the computed preview plan.
 */
export function mountBnpl(opts = {}) {
  const el = typeof opts.element === 'string' ? document.querySelector(opts.element) : opts.element;
  if (!el) throw new Error('CoreGuardBNPL.mount: element not found — pass a selector or HTMLElement');
  const lang = pickLang(opts.lang);
  const brand = resolveBrand(opts);
  const endpoint = brand.endpoint;
  const host = typeof el.attachShadow === 'function' ? el.attachShadow({ mode: 'open' }) : el;
  if (opts.register !== false) registerPartner(opts, endpoint, brand);
  const renderPlan = (referencePriceUsd) => {
    const plan = planBnpl({ ...opts, referencePriceUsd });
    renderInto(host, opts, plan, lang, endpoint);
    return plan;
  };
  if (opts.referencePriceUsd != null && String(opts.referencePriceUsd).trim() !== '') {
    return renderPlan(opts.referencePriceUsd);
  }
  // No caller-supplied price: ask the server for the same multi-source median
  // reference price the binding quote uses (CORS-open by design).
  return fetch(endpoint + '/api/bnpl/price')
    .then((res) => {
      if (!res.ok) throw new Error(`price HTTP ${res.status}`);
      return res.json();
    })
    .then((data) => {
      const price = data && data.priceUsd ? String(data.priceUsd) : '';
      if (!price) throw new Error('price missing');
      return renderPlan(price);
    })
    .catch(() => {
      renderUnavailable(host, opts, lang, endpoint);
      throw new Error('CoreGuardBNPL: live Pi price unavailable — pass referencePriceUsd or retry inside CoreGuard');
    });
}

function renderUnavailable(host, opts, lang, endpoint) {
  const t = STRINGS[lang] || STRINGS.en;
  const brand = resolveBrand(opts, endpoint);
  const cta = opts.ctaUrl || endpoint + '/app.html';
  host.innerHTML = `<style>${CSS}</style><div class="card" lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" style="--cg:${brand.color};--cg-hi:${brand.colorHi};--cg-dark:${brand.colorDark};--cg-soft:${brand.colorSoft}"><div class="head"><img class="logo" src="${escapeHtml(brand.logo)}" alt="" aria-hidden="true" /><div class="headtext"><div class="brandrow"><span class="brand">${brand.name === DEFAULT_BRAND.name ? 'Core<span>Guard</span>' : escapeHtml(brand.name)}</span><span class="pill">BNPL</span></div><div class="title">${t.title}</div></div></div><div class="body"><div class="sub">${t.sub}</div><div class="fine">${t.priceDown}</div><a class="cta" href="${escapeHtml(cta)}" target="_top" rel="noopener">${t.cta}</a></div></div>`;
}

/* Backwards-compatible name: the preview is the shared plan function. */
export const planBnplPreview = planBnpl;

const api = { mount: mountBnpl, mountBnpl, planBnplPreview, planBnpl, version: WIDGET_VERSION };
if (typeof window !== 'undefined') window.CoreGuardBNPL = api;
export default api;
