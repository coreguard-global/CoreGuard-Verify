/* Site chrome: header, footers, toasts, config context, mode chip. */

import React, { createContext, useContext, useEffect, useState } from 'react';
import { loadConfig } from '../lib/session';
import { currentLang, setLang } from '../lib/i18n';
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

const NAV_LINKS: Array<{ href: string; label: string }> = [
  { href: '/', label: 'Home' },
  { href: '/app.html', label: 'Pay & Verify' },
  { href: '/sanad.html', label: 'Sanad' },
  { href: '/store.html', label: 'Store' },
  { href: '/charity.html', label: 'Charity' },
  { href: '/circle.html', label: 'Circles' },
  { href: '/profile.html', label: 'Trust profile' },
  { href: '/merchant.html', label: 'Merchants' },
  { href: '/attack.html', label: 'Attack Lab' },
  { href: '/verify.html', label: 'Verify' },
  { href: '/developers.html', label: 'Developers' },
  { href: '/partner.html', label: 'Partners' },
];

function isActive(href: string): boolean {
  const here = location.pathname === '/' ? '/' : location.pathname;
  if (href === '/') return here === '/';
  return here === href || here.startsWith(href.replace(/\.html$/, '/'));
}

export function LangSwitch() {
  const [lang] = useState(currentLang);
  return (
    <div className="lang-switch" role="group" aria-label={lang === 'ar' ? 'اللغة' : 'Language'}>
      <button
        type="button"
        className="lang-btn"
        data-lang="en"
        aria-pressed={lang === 'en'}
        onClick={() => setLang('en')}
      >
        EN
      </button>
      <button
        type="button"
        className="lang-btn"
        data-lang="ar"
        lang="ar"
        aria-pressed={lang === 'ar'}
        onClick={() => setLang('ar')}
      >
        العربية
      </button>
      <button
        type="button"
        className="lang-btn"
        data-lang="fr"
        lang="fr"
        aria-pressed={lang === 'fr'}
        onClick={() => setLang('fr')}
      >
        FR
      </button>
      <button
        type="button"
        className="lang-btn"
        data-lang="es"
        lang="es"
        aria-pressed={lang === 'es'}
        onClick={() => setLang('es')}
      >
        ES
      </button>
      <button
        type="button"
        className="lang-btn"
        data-lang="pt"
        lang="pt"
        aria-pressed={lang === 'pt'}
        onClick={() => setLang('pt')}
      >
        PT
      </button>
      <button
        type="button"
        className="lang-btn"
        data-lang="id"
        lang="id"
        aria-pressed={lang === 'id'}
        onClick={() => setLang('id')}
      >
        ID
      </button>
      <button
        type="button"
        className="lang-btn"
        data-lang="hi"
        lang="hi"
        aria-pressed={lang === 'hi'}
        onClick={() => setLang('hi')}
      >
        HI
      </button>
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
  const links = [...NAV_LINKS];
  for (const extra of extraLinks) {
    const at = links.findIndex((l) => l.href === extra.href);
    if (at >= 0) links[at] = extra;
    else links.push(extra);
  }
  return (
    <header className="nav">
      <div className="wrap nav-in">
        <BrandMark />
        <nav className="nav-links">
          {links.map((l) => (
            <a key={l.href} href={l.href} {...(isActive(l.href) ? { className: 'active', 'aria-current': 'page' as const } : {})}>
              {l.label}
            </a>
          ))}
        </nav>
        <LangSwitch />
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
        <div className="footer-grid">
          <div>
            <BrandMark />
            <p className="tagline">Verify · Protect · Empower. Execution integrity for a smarter onchain future.</p>
          </div>
          <div>
            <h4>Product</h4>
            <a href="/app.html">Pay &amp; Verify</a>
            <a href="/store.html">Pioneer store</a>
            <a href="/sanad.html">Sanad promises</a>
            <a href="/charity.html">Charity box</a>
            <a href="/circle.html">Savings circles</a>
            <a href="/profile.html">Trust profile</a>
            <a href="/merchant.html">Merchant hub</a>
            <a href="/attack.html">Attack lab</a>
            <a href="/verify.html">Receipt verifier</a>
          </div>
          <div>
            <h4>Build</h4>
            <a href="/developers.html">Integration kit</a>
            <a href="/partner.html">Partner with Sanad</a>
            <a href="/brand.html">Brand identity</a>
            <a href="/sdk/pi-verify.mjs">SDK source</a>
            <a href="/developers.html#api">API reference</a>
          </div>
          <div>
            <h4>Pi Network</h4>
            <a href="https://developers.minepi.com/docs" target="_blank" rel="noreferrer noopener">
              Pi docs
            </a>
            <a href="https://minepi.com/pi-next" target="_blank" rel="noreferrer noopener">
              Pi Next
            </a>
            <a href="/privacy.html">Privacy</a>
            <a href="/terms.html">Terms</a>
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
export function PageChrome({
  children,
  footer = 'base',
  extraLinks,
}: {
  children: React.ReactNode;
  footer?: 'base' | 'full' | 'line' | 'none';
  extraLinks?: Array<{ href: string; label: string }>;
}) {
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
    </ConfigProvider>
  );
}
