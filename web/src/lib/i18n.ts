/* Runtime i18n overlay.
 *
 * English is the source text rendered by React. A locale pack translates it
 * at runtime by leaf-text matching (same mechanism as the vanilla era, now
 * multi-locale): dictionaries live in per-locale modules (i18n-ar.ts,
 * i18n-fr.ts) so adding a language is one new file, no runtime changes.
 * Rich blocks (mixed markup) use data-i18n-html keys from the locale's
 * rich dictionary. Dynamic text inserted later is translated by the same
 * MutationObserver. Missing keys degrade to English — never to blank.
 */


const STORAGE_KEY = 'cg_lang';
export const SUPPORTED = ['en', 'ar', 'fr', 'es', 'pt', 'id', 'hi'] as const;
export type Lang = (typeof SUPPORTED)[number];
const RTL = new Set<string>(['ar']);

interface LocaleDict {
  plain: Record<string, string>;
  rich: Record<string, string>;
}
const DICTS: Partial<Record<Lang, LocaleDict>> = {};

const LOADER: Partial<Record<Lang, () => Promise<LocaleDict>>> = {
  ar: async () => {
    const [m, x] = await Promise.all([import('./i18n-ar.ts'), import('./i18n-ar-extra.ts')]);
    return { plain: { ...m.AR, ...x.AR_EXTRA }, rich: m.AR_HTML };
  },
  fr: async () => {
    const m = await import('./i18n-fr.ts');
    return { plain: m.FR, rich: m.FR_HTML };
  },
  es: async () => {
    const m = await import('./i18n-es.ts');
    return { plain: m.ES, rich: m.ES_HTML };
  },
  pt: async () => {
    const m = await import('./i18n-pt.ts');
    return { plain: m.PT, rich: m.PT_HTML };
  },
  id: async () => {
    const m = await import('./i18n-id.ts');
    return { plain: m.ID, rich: m.ID_HTML };
  },
  hi: async () => {
    const m = await import('./i18n-hi.ts');
    return { plain: m.HI, rich: m.HI_HTML };
  },
};

async function loadDict(lang: Lang): Promise<LocaleDict | null> {
  if (lang === 'en') return null;
  if (DICTS[lang]) return DICTS[lang]!;
  const loader = LOADER[lang];
  if (!loader) return null;
  try {
    const dict = await loader();
    DICTS[lang] = dict;
    return dict;
  } catch {
    return null;
  }
}

const norm = (text: unknown): string => String(text ?? '').replace(/\s+/g, ' ').trim();
// `.receipt` is a monospace artifact; translating it produces a bidi jumble,
// so it stays LTR English like `pre` and `.mono`.
const SKIP = 'pre, code, script, style, textarea, .mono, .receipt, [data-no-i18n]';
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

interface Original {
  text?: string;
  attrs: Record<string, string>;
}
const originals = new Map<Element, Original>();
let observer: MutationObserver | null = null;
let applying = false;
let lang: Lang = 'en';

export const currentLang = (): Lang => lang;

const langListeners = new Set<(l: Lang) => void>();
/**
 * Subscribe to applied-language changes. The module boots as 'en' and
 * initI18n() then applies the stored/query language — components that
 * mount before that (the language button itself) must resync from this
 * notification instead of trusting their initial read.
 */
export function onLangChange(fn: (l: Lang) => void): () => void {
  langListeners.add(fn);
  return () => {
    langListeners.delete(fn);
  };
}
function notifyLang(): void {
  for (const fn of langListeners) {
    try {
      fn(lang);
    } catch {
      /* a broken listener must never break language application */
    }
  }
}
const activeDict = (): LocaleDict | null => DICTS[lang] || null;

/**
 * React-managed rich translation: returns the active locale's rich HTML
 * for `key`, or null when the default (JSX) rendering should be used.
 * Dynamic elements (children change with component state) MUST use this
 * with dangerouslySetInnerHTML instead of data-i18n-html: the DOM
 * translator's innerHTML replacement destroys React-owned child nodes,
 * and React then crashes with removeChild NotFoundError on its next
 * update of that subtree (the Pay page crash). React-managed innerHTML
 * keeps React as the owner of the node's content.
 */
export function richHtml(key: string): string | null {
  const dict = activeDict();
  if (!dict) return null;
  const value = dict.rich?.[norm(key)];
  return value || null;
}

/** Dictionary lookup tolerant of CSS text-transforms: several eyebrow/badge
 *  strings are keyed in UPPERCASE in the dictionaries while the JSX renders
 *  them sentence-case (uppercased only visually). Exact match wins; the
 *  case variants are fallbacks, never overrides. */
const SRV = /\b([Ss])erver(s?)\b/g;
/** The product says "system" everywhere; text that arrives from the API with
 *  the older wording is shown (and looked up) with the product wording. */
const sys = (text: string): string => text.replace(SRV, (_, c: string, plural: string) => (c === 'S' ? 'S' : 's') + 'ystem' + plural);

function dictLookup(dict: LocaleDict, key: string): string | undefined {
  const direct = dict.plain[key] || dict.plain[key.toUpperCase()] || dict.plain[key.toLowerCase()] || dict.plain[sys(key)];
  if (direct || !/\d/.test(key)) return direct;
  // Counted phrases ("3 installments", "125 Pi — …") share one entry keyed
  // with {n}; the numbers are put back in order, never translated.
  const nums: string[] = [];
  const template = dict.plain[key.replace(/\d+(?:[.,]\d+)*/g, (m) => (nums.push(m), '{n}'))];
  if (!template) return undefined;
  let i = 0;
  return template.replace(/\{n\}/g, () => nums[i++] ?? '');
}

export const t = (text: string): string => {
  const dict = activeDict();
  return dict ? dictLookup(dict, norm(text)) || text : text;
};
export const tf = (key: string, vars: Record<string, string | number> = {}): string => {
  const dict = activeDict();
  const template = (dict && dictLookup(dict, norm(key))) || key;
  return template.replace(/\{(\w+)\}/g, (all, name: string) => String(vars[name] ?? all));
};

function saveOriginal(el: Element): Original {
  let entry = originals.get(el);
  if (entry) return entry;
  entry = { attrs: {} };
  if (!el.hasAttribute('data-i18n-html')) entry.text = el.textContent ?? undefined;
  for (const name of ATTRS) {
    const v = el.getAttribute(name);
    if (v !== null) entry.attrs[name] = v;
  }
  originals.set(el, entry);
  return entry;
}

/** Mixed markup ("Pioneer · <chip/>", "{count} receipts"): translate every
 *  direct text node by mutating its value — node identity is kept, so React
 *  stays the owner (same rule as the leaf path in translateElement). */
function translateParts(el: Element, dict: LocaleDict): void {
  for (const node of el.childNodes) {
    if (node.nodeType !== 3) continue;
    const rawPart = node.nodeValue ?? '';
    const partKey = norm(rawPart);
    if (!partKey) continue;
    const part = dictLookup(dict, partKey);
    if (!part) continue;
    const next = (rawPart.match(/^\s*/)?.[0] ?? '') + part + (rawPart.match(/\s*$/)?.[0] ?? '');
    if (rawPart !== next) node.nodeValue = next;
  }
}

function translateElement(el: Element): void {
  if (lang === 'en') {
    if (el.closest(SKIP)) return;
    for (const node of el.childNodes) {
      if (node.nodeType !== 3) continue;
      const value = node.nodeValue ?? '';
      const next = sys(value);
      if (next !== value) node.nodeValue = next;
    }
    return;
  }
  const dict = activeDict();
  if (!dict) return;
  if (el.closest(SKIP)) return;
  if (!el.hasAttribute('data-i18n-html') && el.closest('[data-i18n-html]')) return;

  const htmlKey = el.getAttribute('data-i18n-html');
  if (htmlKey) {
    if (!dict.rich[htmlKey]) return;
    saveOriginal(el);
    if (el.innerHTML !== dict.rich[htmlKey]) el.innerHTML = dict.rich[htmlKey];
    return;
  }

  for (const name of ATTRS) {
    const attr = el.getAttribute(name);
    if (attr === null) continue;
    const translated = dictLookup(dict, norm(attr));
    if (!translated) continue;
    saveOriginal(el);
    el.setAttribute(name, translated);
  }

  if (el.children.length > 0) {
    translateParts(el, dict);
    return;
  }
  const raw = el.textContent ?? '';
  const key = norm(raw);
  const translated = key ? dictLookup(dict, key) : undefined;
  if (key && !translated && el.childNodes.length > 1) translateParts(el, dict);
  if (!key || !translated) return;
  saveOriginal(el);
  if (raw !== translated) {
    // CRITICAL: never assign el.textContent here. That REPLACES the text
    // node React created, and React later dies with
    // "Failed to execute 'removeChild' ... node is not a child of this node"
    // when it updates/removes the node it still believes it owns (the Pay
    // page crash after sign-in). Mutate the existing text node's value
    // instead: node identity is preserved, React stays consistent, and a
    // later React text update simply overwrites nodeValue (our observer
    // re-translates on characterData).
    const only = el.childNodes.length === 1 ? el.firstChild : null;
    if (only && only.nodeType === 3) only.nodeValue = translated;
    else el.textContent = translated;
  }
}

function translateTree(root: Element): void {
  applying = true;
  try {
    translateElement(root);
    for (const el of root.querySelectorAll('*')) translateElement(el);
  } finally {
    applying = false;
  }
}

function observe(): void {
  if (observer) return;
  observer = new MutationObserver((records) => {
    if (applying) return;
    applying = true;
    try {
      for (const record of records) {
        if (record.type === 'characterData') {
          const el = record.target.parentElement;
          if (el && !el.closest(SKIP)) translateElement(el);
          continue;
        }
        for (const node of record.addedNodes) {
          if (node.nodeType === 3) {
            const el = node.parentElement;
            if (el && !el.closest(SKIP)) translateElement(el);
          } else if (node.nodeType === 1) {
            const el = node as Element;
            if (el.closest(SKIP)) continue;
            translateElement(el);
            for (const child of el.querySelectorAll('*')) translateElement(child);
          }
        }
      }
    } finally {
      applying = false;
    }
  });
  if (document.body) observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

/** Persist and reload: reload lets React re-render in the new language. */
export function setLang(next: string): void {
  const value: Lang = (SUPPORTED as readonly string[]).includes(next) ? (next as Lang) : 'en';
  lang = value;
  notifyLang();
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    /* private mode */
  }
  const url = new URL(location.href);
  url.searchParams.delete('lang');
  const target = url.pathname + url.search + url.hash;
  // Assigning the identical URL can be treated as a same-document no-op by
  // some browsers; force a real reload so the picked language takes effect.
  if (target === location.pathname + location.search + location.hash) location.reload();
  else location.href = target;
}

function detect(): Lang {
  let fromQuery: string | null = null;
  let stored: string | null = null;
  try {
    fromQuery = new URLSearchParams(location.search).get('lang');
  } catch {
    fromQuery = null;
  }
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    stored = null;
  }
  const picked = String(fromQuery || stored || 'en').toLowerCase();
  return (SUPPORTED as readonly string[]).includes(picked) ? (picked as Lang) : 'en';
}

/**
 * Called once after the React root mounts. The active locale overlays the
 * rendered DOM; React re-renders write fresh English text nodes, which the
 * observer re-translates. English needs no overlay at all.
 */
export async function initI18n(): Promise<Lang> {
  lang = detect();
  if (lang !== 'en') await loadDict(lang);
  document.title = t(document.title);
  notifyLang();
  document.documentElement.lang = lang;
  document.documentElement.dir = RTL.has(lang) ? 'rtl' : 'ltr';
  if (document.body) {
    translateTree(document.body);
    observe();
  }
  return lang;
}
