/* Site chrome: header, footers, toasts, config context, mode chip. */

import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { loadConfig } from '../lib/session';
import { PiCoin } from './bits';
import { api } from '../lib/api';
import { currentLang, onLangChange, setLang, type Lang } from '../lib/i18n';
import type { PublicConfig } from '../lib/types';
import type { ToastDetail } from '../lib/api';

const ConfigContext = createContext<PublicConfig | null>(null);

export function useConfig(): PublicConfig | null {
  return useContext(ConfigContext);
}

export function ConfigProvider({ children }: { children: React.ReactNode }) {
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  useEffect(() => {
    let alive = true;
    loadConfig().then((c) => {
      if (alive) setCfg(c);
    });
    return () => {
      alive = false;
    };
  }, []);
  return <ConfigContext.Provider value={cfg}>{children}</ConfigContext.Provider>;
}

export function ModeChip({ prefix }: { prefix?: boolean }) {
  const cfg = useConfig();
  const text = cfg ? `${cfg.mode} · ${cfg.network}` : '—';
  const cls = cfg?.mode === 'live' ? 'live' : 'sandbox';
  const title = cfg
    ? cfg.mode === 'live'
      ? 'Live Pi Platform API credentials detected — Server API Key stays on the server.'
      : 'Sandbox: deterministic local Pi ledger. No real Pi moves, no credentials in the repo.'
    : undefined;
  return (
    <span className={`mode-chip ${cfg ? cls : ''}`} title={title} style={prefix ? { marginLeft: 4 } : undefined}>
      {text}
    </span>
  );
}

interface NavLink {
  href: string;
  label: string;
  note?: string;
}

/** Home and BNPL stay next to each other. The guarantee surfaces stay together. */
const PRIMARY_LINKS: NavLink[] = [
  { href: '/', label: 'Home' },
  { href: '/bnpl.html', label: 'Buy now, pay later' },
  { href: '/how-it-works.html', label: 'How it works' },
];

const GUARANTEE_LINKS: NavLink[] = [
  { href: '/how-it-works.html#guarantees', label: 'Repayment shield', note: 'How a plan is enforced' },
  { href: '/sanad.html', label: 'Sanad promises', note: 'A promise between two people' },
  { href: '/verify.html', label: 'Verify receipts', note: 'Check the evidence yourself' },
];

const MORE_LINKS: NavLink[] = [
  { href: '/store.html', label: 'Pioneer store' },
  { href: '/circle.html', label: 'Savings circles' },
  { href: '/charity.html', label: 'Charity box' },
  { href: '/merchant.html', label: 'Merchant hub' },
  { href: '/integrate.html', label: 'Connect / llms.txt', note: 'For apps, partners and AI agents' },
  { href: '/developers.html', label: 'Developers' },
  { href: '/partner.html', label: 'Partners' },
  { href: '/roadmap.html', label: 'Roadmap' },
  { href: '/brand.html', label: 'Brand identity' },
  { href: '/docs.html', label: 'Docs' },
  { href: '/profile.html', label: 'Trust profile' },
];

function isActive(href: string): boolean {
  const path = href.split('#')[0];
  const here = location.pathname === '/' ? '/' : location.pathname;
  if (path === '/') return here === '/';
  return here === path || here.startsWith(path.replace(/\.html$/, '/'));
}

function NavMenu({ label, links }: { label: string; links: NavLink[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="nav-menu" ref={ref}>
      <button
        type="button"
        className={`nav-menu-btn${open || links.some((l) => isActive(l.href)) ? ' active' : ''}`}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
      >
        <span>{label}</span>
        <span className="nav-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div className="nav-panel" role="menu">
          {links.map((l) => (
            <a key={l.href} href={l.href} role="menuitem" {...(isActive(l.href) ? { className: 'active', 'aria-current': 'page' as const } : {})} onClick={() => setOpen(false)}>
              <span>{l.label}</span>
              {l.note && <small>{l.note}</small>}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

const LANG_OPTIONS: Array<{ code: Lang; native: string; short: string }> = [
  { code: 'en', native: 'English', short: 'EN' },
  { code: 'ar', native: 'العربية', short: 'AR' },
  { code: 'fr', native: 'Français', short: 'FR' },
  { code: 'es', native: 'Español', short: 'ES' },
  { code: 'pt', native: 'Português', short: 'PT' },
  { code: 'id', native: 'Bahasa Indonesia', short: 'ID' },
  { code: 'hi', native: 'हिन्दी', short: 'HI' },
];

export function LangSwitch() {
  const [lang, setLangState] = useState(currentLang);
  const [open, setOpen] = useState(false);
  const [panelLeft, setPanelLeft] = useState<number | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // The i18n module boots as 'en' and applies the stored language after
  // mount; resync from the notification so the button can never claim
  // English while the page renders Arabic (or vice versa).
  useEffect(() => {
    setLangState(currentLang());
    return onLangChange((l) => setLangState(l));
  }, []);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Clamp the panel inside the viewport by measuring the real geometry:
  // on wrapped mobile headers the button can sit at either edge, and any
  // fixed logical/physical anchoring overflows one of them.
  useLayoutEffect(() => {
    if (!open) {
      setPanelLeft(null);
      return;
    }
    const measure = () => {
      const menu = ref.current;
      const panel = panelRef.current;
      if (!menu || !panel) return;
      const mr = menu.getBoundingClientRect();
      const pw = panel.offsetWidth || 232;
      const desired = Math.min(Math.max(mr.right - pw, 12), window.innerWidth - pw - 12);
      setPanelLeft(desired - mr.left);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open, lang]);

  const current = LANG_OPTIONS.find((l) => l.code === lang) || LANG_OPTIONS[0];
  const pick = (code: Lang) => {
    setLangState(code);
    setOpen(false);
    setLang(code);
  };

  return (
    <div className="lang-menu" ref={ref}>
      <button
        type="button"
        className="lang-menu-btn"
        data-lang={lang}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={lang === 'ar' ? 'اللغة' : 'Language'}
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18" />
          <path d="M12 3c2.5 2.6 3.8 5.7 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3Z" />
        </svg>
        <span lang={lang}>{current.native}</span>
        <span className="lang-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {open && (
        <div
          className="lang-panel"
          role="listbox"
          aria-label={lang === 'ar' ? 'اللغة' : 'Language'}
          ref={panelRef}
          style={panelLeft != null ? { left: `${panelLeft}px`, right: 'auto' } : undefined}
        >
          {LANG_OPTIONS.map((l) => (
            <button
              key={l.code}
              type="button"
              role="option"
              aria-selected={l.code === lang}
              className={`lang-option${l.code === lang ? ' active' : ''}`}
              data-lang={l.code}
              lang={l.code}
              onClick={() => pick(l.code)}
            >
              <span className="lang-option-name">{l.native}</span>
              <span className="lang-option-code">{l.code === 'ar' ? 'AR · RTL' : l.short}</span>
              {l.code === lang && (
                <span className="lang-option-check" aria-hidden="true">
                  ✓
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function BrandMark() {
  return (
    <a className="brand" href="/">
      <img className="brand-mark" src="/assets/brand/shield.png" alt="CoreGuard shield" width={34} height={34} />
      Core<span className="em">Guard</span>
      <span className="brand-tag">Verify · Protect · Empower</span>
    </a>
  );
}

export function Header({ extraLinks = [] }: { extraLinks?: Array<{ href: string; label: string }> }) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [meUsername, setMeUsername] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const loadMe = () => {
      api<{ user: { username: string } | null }>('/api/me')
        .then((me) => {
          if (!alive) return;
          const name = me.user?.username ? String(me.user.username) : null;
          setMeUsername(name);
          if (name && name.toLowerCase().replace(/^sandbox_/, '') === 'eslamheshamx') setIsAdmin(true);
        })
        .catch(() => {});
    };
    loadMe();
    // Sign-in happens on other pages/components too: re-read quietly on
    // focus and on the shared auth event so the chip appears the moment
    // the official Pi SDK sign-in completes — and vanishes on sign-out.
    const onFocus = () => loadMe();
    const onAuth = () => loadMe();
    window.addEventListener('focus', onFocus);
    window.addEventListener('cg-auth-changed', onAuth);
    return () => {
      alive = false;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('cg-auth-changed', onAuth);
    };
  }, []);
  const [mobile, setMobile] = useState(false);
  const more = isAdmin ? [...MORE_LINKS, { href: '/admin.html', label: 'Admin' }] : [...MORE_LINKS];
  for (const extra of extraLinks) {
    const at = more.findIndex((l) => l.href === extra.href);
    if (at >= 0) more[at] = extra;
    else more.push(extra);
  }

  return (
    <header className="nav">
      <div className="wrap nav-in">
        <BrandMark />
        <span className="nav-badge" aria-hidden="true">
          <span /> Pi installments · testnet
        </span>
        <nav className="nav-main" aria-label="Main">
          {PRIMARY_LINKS.map((l) => (
            <a key={l.href} href={l.href} {...(isActive(l.href) ? { className: 'active', 'aria-current': 'page' as const } : {})}>
              {l.label}
            </a>
          ))}
          <NavMenu label="Guarantees" links={GUARANTEE_LINKS} />
          <a href="/how-it-works.html#partners">Partners</a>
          <NavMenu label="More" links={more} />
        </nav>
        <div className="nav-actions">
          {meUsername && (
            <span className="me-chip" title={meUsername}>
              <PiCoin size={16} /> {meUsername}
            </span>
          )}
          <LangSwitch />
          <a className="btn btn-primary btn-sm nav-cta" href="/app.html">
            Open app
          </a>
          <button
            type="button"
            className={`nav-burger${mobile ? ' open' : ''}`}
            aria-expanded={mobile}
            aria-controls="nav-mobile"
            aria-label={mobile ? 'Close menu' : 'Open menu'}
            onClick={() => setMobile((v) => !v)}
          >
            <span />
            <span />
            <span />
          </button>
        </div>
      </div>
      <div id="nav-mobile" className={`nav-mobile${mobile ? ' open' : ''}`}>
        <div className="wrap">
          <div className="nav-mobile-group">
            {PRIMARY_LINKS.map((l) => (
              <a key={l.href} href={l.href} {...(isActive(l.href) ? { className: 'active', 'aria-current': 'page' as const } : {})} onClick={() => setMobile(false)}>
                {l.label}
              </a>
            ))}
            <a href="/how-it-works.html#partners" onClick={() => setMobile(false)}>
              Partners
            </a>
          </div>
          <div className="nav-mobile-label">Guarantees</div>
          <div className="nav-mobile-group">
            {GUARANTEE_LINKS.map((l) => (
              <a key={l.href} href={l.href} {...(isActive(l.href) ? { className: 'active', 'aria-current': 'page' as const } : {})} onClick={() => setMobile(false)}>
                {l.label}
              </a>
            ))}
          </div>
          <div className="nav-mobile-label">More</div>
          <div className="nav-mobile-group">
            {more.map((l) => (
              <a key={l.href} href={l.href} {...(isActive(l.href) ? { className: 'active', 'aria-current': 'page' as const } : {})} onClick={() => setMobile(false)}>
                {l.label}
              </a>
            ))}
          </div>
          <a className="btn btn-primary btn-block nav-mobile-cta" href="/app.html" onClick={() => setMobile(false)}>
            Open app
          </a>
        </div>
      </div>
    </header>
  );
}

export function FooterBase() {
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer-base">
          <span>© 2026 CoreGuard Global · MIT code · Protected brand</span>
          <span>VERIFIED ≠ SAFE · UNKNOWN ≠ success</span>
        </div>
      </div>
    </footer>
  );
}

export function FooterFull() {
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer-cta">
          <div>
            <strong>Installments, without leaving Pi.</strong>
            <p>Buyers pay in Pi. Partners settle in the currency they choose.</p>
          </div>
          <div className="footer-cta-actions">
            <a className="btn btn-primary" href="/partner.html">
              Add the gateway
            </a>
            <a className="btn btn-ghost" href="/how-it-works.html">
              See how it works
            </a>
          </div>
        </div>
        <div className="footer-grid">
          <div className="footer-brand">
            <BrandMark />
            <p className="tagline">Verify · Protect · Empower. Execution integrity for a smarter onchain future.</p>
            <div className="footer-badges">
              <span>Pi only</span>
              <span>Testnet</span>
              <span>MIT</span>
            </div>
          </div>
          <div>
            <h4>Buy in Pi</h4>
            <a href="/bnpl.html">Buy now, pay later</a>
            <a href="/how-it-works.html">How it works</a>
            <a href="/store.html">Pioneer store</a>
            <a href="/circle.html">Savings circles</a>
            <a href="/charity.html">Charity box</a>
          </div>
          <div>
            <h4>Guarantees</h4>
            <a href="/how-it-works.html#guarantees">Repayment shield</a>
            <a href="/sanad.html">Sanad promises</a>
            <a href="/verify.html">Verify receipts</a>
            <a href="/profile.html">Trust profile</a>
            <a href="/attack.html">Attack lab</a>
          </div>
          <div>
            <h4>Partners</h4>
            <a href="/how-it-works.html#partners">Partner gateway</a>
            <a href="/partner.html">Apply as partner</a>
            <a href="/merchant.html">Merchant hub</a>
            <a href="/developers.html">Integration kit</a>
            <a href="/roadmap.html">Roadmap</a>
            <a href="/brand.html">Brand identity</a>
          </div>
          <div>
            <h4>CoreGuard Global</h4>
            <a href="https://github.com/coreguard-global" target="_blank" rel="noreferrer noopener">GitHub organization</a>
            <a href="https://www.linkedin.com/company/coreguard-global" target="_blank" rel="noreferrer noopener">LinkedIn — CoreGuard Global</a>
            <a href="/docs.html">Docs</a>
            <a href="/privacy.html">Privacy</a>
            <a href="/terms.html">Terms</a>
            <a href="https://minepi.com/pi-next" target="_blank" rel="noreferrer noopener">
              Pi Next
            </a>
          </div>
        </div>
        <div className="footer-base">
          <span>© 2026 CoreGuard Global · MIT code · Protected brand</span>
          <span>VERIFIED ≠ SAFE · UNKNOWN ≠ success</span>
        </div>
      </div>
    </footer>
  );
}

export function FooterLine({ children }: { children: React.ReactNode }) {
  return (
    <footer className="foot">
      <div className="wrap">{children}</div>
    </footer>
  );
}

interface ToastItem extends ToastDetail {
  id: number;
}

export function ToastHost() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  useEffect(() => {
    let seq = 0;
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<ToastDetail>).detail;
      const id = ++seq;
      setToasts((prev) => [...prev, { ...detail, id }]);
      window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4200);
    };
    window.addEventListener('cg-toast', onToast);
    return () => window.removeEventListener('cg-toast', onToast);
  }, []);
  return (
    <div id="toast-host">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind || ''}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}

/** Full page chrome for a standard content page. */
/**
 * Brand splash shown on first load and on internal navigation. Orange
 * brand gradient (never black), the hexagon logo on a white badge, and the
 * daily-use phrase in the active language (translated like all prose).
 * The static HTML shells render this same view before React mounts, so the
 * app has one transition screen, not two.
 */
function Splash({ visible, leaving }: { visible: boolean; leaving: boolean }) {
  if (!visible) return null;
  return (
    <div className={`splash${leaving ? ' splash-leaving' : ''}`} aria-hidden="true">
      <div className="splash-in">
        <img className="splash-logo" src="/assets/brand/shield-fire.png" alt="" width={104} height={104} />
        <div className="splash-word">
          Core<span>Guard</span>
        </div>
        <div className="splash-phrase">Value comes from daily use</div>
        <div className="splash-bar">
          <span />
        </div>
      </div>
    </div>
  );
}

export function PageChrome({
  children,
  footer = 'base',
  extraLinks,
}: {
  children: React.ReactNode;
  footer?: 'base' | 'full' | 'line' | 'none';
  extraLinks?: Array<{ href: string; label: string }>;
}) {
  const [splash, setSplash] = useState(true);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const t1 = setTimeout(() => setLeaving(true), 620);
    const t2 = setTimeout(() => setSplash(false), 980);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, []);

  // Internal navigations get the branded transition: intercept plain
  // same-origin anchor clicks (never modified/middle clicks, downloads,
  // new-tab links, or in-page anchors), show the splash, then navigate.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/#')) return;
      if (a.hasAttribute('download') || (a.target && a.target !== '_self')) return;
      const url = new URL(a.href);
      if (url.origin !== location.origin) return;
      if (url.pathname === location.pathname && url.hash) return;
      e.preventDefault();
      setSplash(true);
      setLeaving(false);
      setTimeout(() => {
        location.href = url.pathname + url.search + url.hash;
      }, 460);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  return (
    <ConfigProvider>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header extraLinks={extraLinks} />
      {children}
      {footer === 'base' && <FooterBase />}
      {footer === 'full' && <FooterFull />}
      <ToastHost />
      <Splash visible={splash} leaving={leaving} />
    </ConfigProvider>
  );
}
