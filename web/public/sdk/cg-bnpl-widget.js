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
export const WIDGET_VERSION = '1.5.0';

export const DEFAULT_BRAND = Object.freeze({
  name: 'CoreGuard',
  color: '#FF8A00',
  logoPath: '/assets/brand/shield.png',
});

const STRINGS = {
  en: {
    title: 'Pay with Pi through CoreGuard',
    sub: 'Buy Now, Pay Later · installments in Pi only',
    sub2: 'Installments in Pi only',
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
    sub: 'اشترِ الآن وادفع لاحقًا · أقساط بالـPi\u00a0فقط',
    sub2: 'أقساط بالـPi فقط',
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
  // Merchant binding: without these the facility created on CoreGuard
  // cannot freeze the merchant's settlement profile, and the seller
  // never sees the plan in their "owed to me" list.
  if (opts.itemTitle) params.set('itemTitle', String(opts.itemTitle).trim().slice(0, 120));
  if (opts.merchantId) params.set('merchantId', String(opts.merchantId));
  if (opts.mallId) params.set('mallId', String(opts.mallId));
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
        <div class="brandrow"><span class="brand">${brandHtml}</span><span class="pill">BNPL</span></div>
      </div>
      <div class="title">${t.title}</div>
      <div class="sub">${t.sub}</div>
      <div class="pimark"><svg class="pimark-img" width="20" height="20" viewBox="176.2 47.4 530.8 530.7" aria-hidden="true"><circle cx="441.6" cy="312.8" r="265.4" fill="#7009a0" /><g fill="#f6b133"><path d="M441.6 47.4c-146.6 0-265.4 118.8-265.4 265.4S295 578.1 441.6 578.1 707 459.3 707 312.7 588.1 47.4 441.6 47.4zm0 492.8c-125.6 0-227.4-101.8-227.4-227.4S316 85.4 441.6 85.4 669 187.2 669 312.8 567.2 540.2 441.6 540.2z" /><path d="M412 214h-34.5c-2.8 0-5-2.3-5-5v-25.2c0-2.8 2.3-5 5-5H412c2.8 0 5 2.3 5 5V209c.1 2.7-2.2 5-5 5zM493.5 214H459c-2.8 0-5-2.3-5-5v-25.2c0-2.8 2.3-5 5-5h34.5c2.8 0 5 2.3 5 5V209c0 2.7-2.2 5-5 5zM340.5 313.7h-45.4v-32.3s1.8-44.6 43.7-45.2h191.4v-26.3h45.6v25.4s-1.2 45.9-43.4 46.5l-33.8.9.5 156.2s.5 2.6-2.6 4.3l-35.2 12.5s-7.8 3.2-8.1-4.7V282H418v155.3s1 4.6-4.1 6.8l-32.3 11.4s-10.1 3.8-10-6.3V281.7h-30.9z" /></g></svg><span class="pimark-text">${t.sub2}</span></div>
      <div class="plan">${planLine(plan, lang)}</div>
      <a class="cta" href="${escapeHtml(ctaHref(opts, plan, endpoint))}" target="_top" rel="noopener">${t.cta}</a>
      <div class="fine">${t.fine}</div>
    </div>`;
}

const CSS = `
.card{--cg:#FF8A00;--cg-hi:#FFB03A;--cg-dark:#C76B00;--cg-soft:rgba(255,138,0,.4);position:relative;isolation:isolate;box-sizing:border-box;width:100%;max-width:360px;padding:16px 16px 15px;font-family:Inter,'Segoe UI',system-ui,-apple-system,sans-serif;color:#E6ECF5;background:linear-gradient(158deg,#111823 0%,#0A0F15 58%,#080B0F 100%);border:1px solid rgba(245,247,250,.10);border-radius:20px;box-shadow:0 20px 44px -26px rgba(0,0,0,.95),inset 0 1px 0 rgba(255,255,255,.04);overflow:hidden}
.card::before{content:"";position:absolute;top:-42%;inset-inline-end:-18%;width:78%;aspect-ratio:1;border-radius:50%;background:radial-gradient(circle,var(--cg-soft) 0%,transparent 68%);opacity:.55;z-index:-1;pointer-events:none}
.head{display:flex;align-items:center;gap:12px;min-width:0}
.logo{width:44px;height:44px;flex:0 0 auto;object-fit:contain;filter:drop-shadow(0 5px 12px rgba(0,0,0,.55))}
.brandrow{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:nowrap}
.brand{font-weight:800;font-size:17px;color:#fff;letter-spacing:.2px;white-space:nowrap}
.brand span{color:var(--cg)}
.pill{font-size:9.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;line-height:1;color:var(--cg-hi);border:1px solid var(--cg-soft);border-radius:999px;padding:4px 9px;white-space:nowrap}
.title{margin:13px 0 0;padding-inline-start:56px;font-size:17px;font-weight:800;color:#fff;line-height:1.3;letter-spacing:-.2px}
.pimark{display:flex;align-items:center;gap:8px;margin-top:8px;flex-wrap:wrap}.pimark-img{height:20px;width:auto;flex:0 0 auto}.pimark-text{font-size:12px;color:#8B96A8}
.sub{margin-top:8px;font-size:12px;color:#8B96A8;line-height:1.45;text-wrap:pretty}
.plan{margin-top:12px;font-size:13px;font-weight:600;line-height:1.45;color:#E9EEF6;background:rgba(255,255,255,.05);border:1px solid rgba(245,247,250,.12);border-radius:12px;padding:10px 12px;text-wrap:pretty}
.cta{display:block;margin-top:12px;text-align:center;text-decoration:none;font-weight:800;font-size:14px;color:#fff;background:linear-gradient(135deg,#FFC24D 0%,var(--cg) 55%,var(--cg-dark) 100%);border-radius:999px;padding:12px 16px;box-shadow:0 12px 24px -14px var(--cg-soft)}
.cta:hover{filter:brightness(1.06)}
.card[lang="ar"] .sub,.card[lang="ar"] .plan,.card[lang="ar"] .fine{line-height:1.7}
.fine{margin-top:11px;font-size:11px;color:#75829A;line-height:1.5;text-wrap:pretty}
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
  host.innerHTML = `<style>${CSS}</style><div class="card" lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}" style="--cg:${brand.color};--cg-hi:${brand.colorHi};--cg-dark:${brand.colorDark};--cg-soft:${brand.colorSoft}"><div class="head"><img class="logo" src="${escapeHtml(brand.logo)}" alt="" aria-hidden="true" /><div class="brandrow"><span class="brand">${brand.name === DEFAULT_BRAND.name ? 'Core<span>Guard</span>' : escapeHtml(brand.name)}</span><span class="pill">BNPL</span></div></div><div class="title">${t.title}</div><div class="sub">${t.sub}</div><div class="fine">${t.priceDown}</div><a class="cta" href="${escapeHtml(cta)}" target="_top" rel="noopener">${t.cta}</a></div>`;
}

/* Backwards-compatible name: the preview is the shared plan function. */
export const planBnplPreview = planBnpl;

const api = { mount: mountBnpl, mountBnpl, planBnplPreview, planBnpl, version: WIDGET_VERSION };
if (typeof window !== 'undefined') window.CoreGuardBNPL = api;
export default api;
