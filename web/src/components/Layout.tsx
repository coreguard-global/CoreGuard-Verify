/* Site chrome: header, footers, toasts, config context, mode chip. */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PiCoin } from './bits';
import { api, toast } from '../lib/api';
import { currentLang, onLangChange, setLang, t, type Lang } from '../lib/i18n';
import { loadConfig, piBridgeLikely, signInWithPi, startOAuthSignIn } from '../lib/session';
import { ConfigProvider, useConfig } from '../lib/config';
import { formatUptime, useLaneHealth } from '../lib/lane';
import { COVERAGE } from '../lib/i18n-coverage';
import { CommandDesk, LaneRail, MobileDock, ProductMega, PRODUCT_GROUPS } from './AppChrome';
import type { ToastDetail } from '../lib/api';
import './experience.css';

// Re-exported so every existing page import keeps working.
export { ConfigProvider, useConfig };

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
  icon?: string;
}

/** Home and BNPL stay next to each other. The guarantee surfaces stay together. */
const PRIMARY_LINKS: NavLink[] = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/bnpl', label: 'Buy now, pay later', icon: 'bnpl' },
  { href: '/how-it-works', label: 'How it works', icon: 'how' },
];

const GUARANTEE_LINKS: NavLink[] = [
  { href: '/how-it-works#guarantees', label: 'Repayment shield', note: 'How a plan is enforced', icon: 'shield' },
  { href: '/sanad', label: 'Sanad promises', note: 'A promise between two people', icon: 'sanad' },
  { href: '/verify', label: 'Verify receipts', note: 'Check the evidence yourself', icon: 'verify' },
];

const MORE_LINKS: NavLink[] = [
  { href: '/docs', label: 'Docs', icon: 'docs' },
  { href: '/developers', label: 'Developers', icon: 'dev' },
  { href: '/integrate', label: 'Connect / llms.txt', note: 'For apps, partners and AI agents', icon: 'integrate' },
  { href: '/roadmap', label: 'Roadmap', icon: 'roadmap' },
  { href: '/brand', label: 'Brand identity', icon: 'brand' },
  { href: '/profile', label: 'Trust profile', icon: 'profile' },
  { href: '/installments', label: 'My installments', icon: 'installments' },
];

/** Product-menu icons by product name (the mobile menu's expressive layer). */
const PRODUCT_ICONS: Record<string, string> = {
  SANAD: 'sanad',
  SOUQ: 'store',
  HADIA: 'gift',
  DAWRA: 'cycle',
  SAKK: 'card',
  SALAF: 'invoiceUp',
  QARD: 'handcoin',
  ZAYN: 'plane',
  TARIQ: 'car',
  NAMAA: 'chart',
  MIZAN: 'scale',
  Verify: 'verify',
  'Attack lab': 'bug',
  'Trust profile': 'profile',
  'Merchant hub': 'tag',
  Developers: 'dev',
  Docs: 'docs',
  Partners: 'partners',
  Brand: 'brand',
  Roadmap: 'roadmap',
};

/**
 * One expressive stroke icon per destination. The glyph is the label made
 * visual: a storefront awning for SOUQ, a gift for HADIA, a balance for
 * MIZAN. `currentColor` + the brand chip in CSS keep the set coherent.
 */
export function NavIcon({ name }: { name?: string }) {
  const common = {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  const shield = 'M12 3l7 2.6V11c0 4.8-3 8.2-7 9.8C8 19.2 5 15.8 5 11V5.6L12 3Z';
  switch (name) {
    case 'installments':
      return (<svg {...common}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 2v4M15 2v4M8 10h8M8 14h8M8 18h4" /></svg>);
    case 'home':
      return (<svg {...common}><path d="M3 10.5 12 3l9 7.5" /><path d="M5.5 9.5V21h13V9.5" /></svg>);
    case 'bnpl':
      return (<svg {...common}><path d="M4 7h16l-1.4 13H5.4L4 7Z" /><path d="M9 7a3 3 0 0 1 6 0" /><circle cx="12" cy="13.5" r="2.4" /><path d="M12 12v1.5l1.2 1" /></svg>);
    case 'how':
      return (<svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="M10 8.6v6.8L15.5 12 10 8.6Z" /></svg>);
    case 'partners':
      return (<svg {...common}><circle cx="9" cy="8.2" r="3.2" /><path d="M3.6 19.4c.7-3.1 2.7-4.6 5.4-4.6s4.7 1.5 5.4 4.6" /><path d="M15.5 5.4a3.2 3.2 0 0 1 0 5.9M17.8 15.2c1.5.7 2.4 2.1 2.8 4.2" /></svg>);
    case 'shield':
      return (<svg {...common}><path d={shield} /><path d="m9 11.8 2.2 2.2 4-4.4" /></svg>);
    case 'sanad':
      return (<svg {...common}><path d="M7 3h7l4 4v14H7V3Z" /><path d="M14 3v4h4" /><path d="m9.6 14.6 1.8 1.8 3.4-3.8" /></svg>);
    case 'verify':
      return (<svg {...common}><path d={shield} /><circle cx="11" cy="11" r="2.8" /><path d="m13.2 13.2 2.3 2.3" /></svg>);
    case 'docs':
      return (<svg {...common}><path d="M6 3.5h13v17H6z" /><path d="M9 3.5v17" /><path d="M12 8.5h4M12 12h4" /></svg>);
    case 'dev':
      return (<svg {...common}><rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="m9.5 9.5-2.5 2.5 2.5 2.5M14.5 9.5l2.5 2.5-2.5 2.5" /></svg>);
    case 'integrate':
      return (<svg {...common}><circle cx="6" cy="6" r="2.6" /><circle cx="18" cy="9" r="2.6" /><circle cx="9" cy="18.5" r="2.6" /><path d="m8.3 7.2 7 1.1M7.2 8.4l1 7.4M16.4 11.3l-5 5.2" /></svg>);
    case 'roadmap':
      return (<svg {...common}><path d="M5 21V4" /><path d="M5 4.5h11l-2.4 3.7L16 12H5" /></svg>);
    case 'brand':
      return (<svg {...common}><path d="M7 3.8h10L20.5 9 12 20.5 3.5 9 7 3.8Z" /><path d="M3.5 9h17M12 20.5 9 9l2-5.2M12 20.5 15 9l-2-5.2" /></svg>);
    case 'profile':
      return (<svg {...common}><circle cx="11" cy="8" r="3.4" /><path d="M4.5 20c.8-3.4 3.1-5.1 6.5-5.1 1.5 0 2.8.4 3.9 1.1" /><path d="m15.5 17.5 1.8 1.8 3.4-3.8" /></svg>);
    case 'admin':
      return (<svg {...common}><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5" /><circle cx="12" cy="15.2" r="1.3" /></svg>);
    case 'store':
      return (<svg {...common}><path d="M4 9.5 5.2 4.5h13.6L20 9.5" /><path d="M4 9.5a2.3 2.3 0 0 0 4 1.6 2.4 2.4 0 0 0 4 0 2.4 2.4 0 0 0 4 0 2.3 2.3 0 0 0 4-1.6" /><path d="M5.8 12.6V20h12.4v-7.4" /><path d="M9.5 20v-4.5h5V20" /></svg>);
    case 'gift':
      return (<svg {...common}><rect x="4" y="10" width="16" height="10" rx="1" /><path d="M12 10v10" /><path d="M3.5 6.5h17V10h-17z" /><path d="M12 6.5c-2.2.2-4-1-4-2.4C8 2.7 9 2 10 2.2c1.3.3 1.9 2.3 2 4.3ZM12 6.5c2.2.2 4-1 4-2.4 0-1.4-1-2.1-2-1.9-1.3.3-1.9 2.3-2 4.3Z" /></svg>);
    case 'cycle':
      return (<svg {...common}><path d="M20.5 12a8.5 8.5 0 1 1-2.6-6" /><path d="M18.6 2.8v3.8h-3.8" /><path d="M3.5 12a8.5 8.5 0 0 1 2.6-6" /><path d="M5.4 21.2v-3.8h3.8" /></svg>);
    case 'card':
      return (<svg {...common}><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M3 10h18" /><path d="M6.5 15h4" /></svg>);
    case 'invoiceUp':
      return (<svg {...common}><path d="M6 3h8l4 4v14H6V3Z" /><path d="M14 3v4h4" /><path d="M12 17.5v-6M9.6 13.9 12 11.5l2.4 2.4" /></svg>);
    case 'handcoin':
      return (<svg {...common}><circle cx="10.5" cy="9.5" r="5.5" /><path d="M7.8 7.6h5.4M10.5 7.6v5.8M8.4 13.4h4.2" /><path d="M3.5 15.5c1.6 3 4.3 4.7 7.7 4.7h6.3c1.8 0 3-1.3 3-3s-1.2-3-3-3h-6" /></svg>);
    case 'plane':
      return (<svg {...common}><path d="M3 11.2 21 3.8l-6.8 17.4-2.7-7.4L3 11.2Z" /><path d="M11.5 13.8 21 3.8" /></svg>);
    case 'car':
      return (<svg {...common}><path d="M4 15.5 6 9.8A2 2 0 0 1 7.9 8.4h8.2c.8 0 1.6.5 1.9 1.3l2 5.8" /><path d="M3.5 15.5h17v4h-2.6" /><path d="M6.5 19.5H4m13.5 0h-6" /><circle cx="7.4" cy="17.4" r="1.7" /><circle cx="16.6" cy="17.4" r="1.7" /></svg>);
    case 'chart':
      return (<svg {...common}><path d="M4 4v16h16" /><path d="m7 15.5 3.8-3.8 2.7 2.4L18 9.8" /><path d="M14.5 9.8H18v3.5" /></svg>);
    case 'scale':
      return (<svg {...common}><path d="M12 4v13" /><path d="M6 20.5h12" /><path d="M12 6.5 5.5 8l-2 5a3.6 3.6 0 0 0 6 0l-2-5" /><path d="M12 6.5 18.5 8l2 5a3.6 3.6 0 0 1-6 0l2-5" /><path d="M8.5 4.5h7" /></svg>);
    case 'bug':
      return (<svg {...common}><ellipse cx="12" cy="14" rx="4.6" ry="6" /><path d="M12 8V5.5M12 5.5 9.5 3M12 5.5 14.5 3" /><path d="M7.5 11H3.8M7.4 14.5H3.5M7.8 18H4M16.5 11h3.7M16.6 14.5h3.9M16.2 18h3.8" /></svg>);
    case 'tag':
      return (<svg {...common}><path d="M3.5 12.5v-8a1 1 0 0 1 1-1h8L20 11l-8.5 8.5-8-7Z" /><circle cx="8" cy="8" r="1.4" /></svg>);
    default:
      return (<svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5" /><circle cx="12" cy="7.8" r="0.6" fill="currentColor" /></svg>);
  }
}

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

/**
 * Share of the curated core interface strings that this locale translates.
 * The numbers come from scripts/i18n-coverage.mjs, which reads the packs and
 * fails the build when pt/id/hi are short. A language below 100% is marked
 * Beta: the rest falls back to English by design, and the menu says so.
 */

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
        <span className="lang-native" lang={lang}>{current.native}</span>
        <span className="lang-short" aria-hidden="true">{current.short}</span>
        <span className={`lang-btn-meter${COVERAGE[current.code] < 100 ? ' beta' : ''}`} aria-hidden="true">
          {COVERAGE[current.code]}%
        </span>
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
              <span className={`lang-option-code${COVERAGE[l.code] < 100 ? ' beta' : ''}`}>
                {l.short} · {COVERAGE[l.code]}%{COVERAGE[l.code] < 100 ? ' · BETA' : ''}
              </span>
              <span className="lang-meter" aria-hidden="true">
                <i style={{ width: `${COVERAGE[l.code]}%` }} />
              </span>
              {l.code === lang && (
                <span className="lang-option-check" aria-hidden="true">
                  ✓
                </span>
              )}
            </button>
          ))}
          <p className="lang-note">
            Coverage is measured against the core interface strings. A Beta language falls back to English for the rest.
          </p>
        </div>
      )}
    </div>
  );
}

interface MenuRow {
  href: string;
  label: string;
  note?: string;
  icon?: string;
  status?: string;
}

const QUICK_LINKS: MenuRow[] = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/app', label: 'Pay an invoice', icon: 'card' },
  { href: '/verify', label: 'Verify receipts', icon: 'verify' },
  { href: '/how-it-works', label: 'How it works', icon: 'how' },
  { href: '/how-it-works#partners', label: 'Partners', icon: 'partners' },
  { href: '/profile', label: 'Trust profile', icon: 'profile' },
];

/**
 * Smart mobile menu: a search box, the flagship (BNPL in Pi) as one large
 * tile, six quick destinations, then the catalogue in collapsible sections.
 * It only navigates; it never reads or changes a payment.
 */
function MobileMenu({
  open,
  onClose,
  more,
  identity,
}: {
  open: boolean;
  onClose: () => void;
  more: NavLink[];
  identity: React.ReactNode;
}) {
  const [q, setQ] = useState('');
  const [section, setSection] = useState('buy');
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const fit = () => {
      const el = ref.current;
      if (!el || !el.parentElement) return;
      const top = el.parentElement.getBoundingClientRect().bottom;
      el.style.height = `${Math.max(window.innerHeight - top, 240)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQ('');
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const sections: Array<{ id: string; label: string; rows: MenuRow[] }> = [
    ...PRODUCT_GROUPS.map((g) => ({
      id: g.id,
      label: g.label,
      rows: g.items.map((i) => ({
        href: i.href,
        label: i.name,
        note: i.note,
        icon: PRODUCT_ICONS[i.name],
        status: i.status.toLowerCase(),
      })),
    })),
    { id: 'guarantees', label: 'Guarantees', rows: GUARANTEE_LINKS },
    {
      id: 'more',
      label: 'More',
      rows: more.map((l) => ({ ...l, icon: l.icon || (l.href === '/admin' ? 'admin' : undefined) })),
    },
  ];

  const needle = q.trim().toLowerCase();
  const seen = new Set<string>();
  const hits = needle
    ? [...QUICK_LINKS, ...sections.flatMap((s) => s.rows)].filter((r) => {
        const key = r.href + r.label;
        if (seen.has(key)) return false;
        seen.add(key);
        return `${r.label} ${r.note || ''} ${t(r.label)} ${t(r.note || '')} ${r.href}`.toLowerCase().includes(needle);
      })
    : [];

  const known: MenuRow[] = [
    { href: '/bnpl', label: 'Buy now, pay later', icon: 'bnpl' },
    { href: '/installments', label: 'My installments', icon: 'installments' },
    ...QUICK_LINKS,
    ...sections.flatMap((s) => s.rows),
  ];
  const recent = open
    ? recentVisits()
        .map((p) => known.find((r) => !r.href.includes('#') && r.href.replace(/\.html$/, '') === p))
        .filter((r): r is MenuRow => !!r)
    : [];

  const row = (r: MenuRow) => (
    <a
      key={r.href + r.label}
      href={r.href}
      className="nav-mobile-link"
      {...(isActive(r.href) && !r.href.includes('#') ? { 'aria-current': 'page' as const } : {})}
      onClick={onClose}
    >
      <span className="nav-ic" aria-hidden="true">
        <NavIcon name={r.icon} />
      </span>
      <span className="nav-mobile-copy">
        <span>{t(r.label)}</span>
        {r.note && <small>{t(r.note)}</small>}
      </span>
      {r.status && <i className={`menu-dot ${r.status}`} aria-hidden="true" />}
    </a>
  );

  return (
    <div id="nav-mobile" ref={ref} className={`nav-mobile${open ? ' open' : ''}`}>
      {open && (
        <div className="wrap">
          {identity}
          <label className="menu-search">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="search"
              placeholder={t('Search pages, receipts, docs…')}
              aria-label={t('Search pages, receipts, docs…')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </label>
          {needle ? (
            <div className="menu-sec">
              <div className="nav-mobile-group" style={{ paddingTop: 8 }}>
                {hits.length ? hits.map(row) : <p className="small muted" style={{ padding: 10 }}>{t('No result.')}</p>}
              </div>
            </div>
          ) : (
            <>
              {recent.length > 0 && (
                <div className="menu-recent">
                  <span>{t('Recent')}</span>
                  {recent.map((r) => (
                    <a key={r.href} href={r.href} onClick={onClose}>
                      <NavIcon name={r.icon} />
                      {t(r.label)}
                    </a>
                  ))}
                </div>
              )}
              <a className="menu-hero" href="/bnpl" onClick={onClose}>
                <span className="menu-hero-coin" aria-hidden="true" data-no-i18n>
                  <PiCoin size={24} />
                </span>
                <span>
                  <strong>{t('Buy now, pay later')}</strong>
                  <small>{t('Installments in Pi only')}</small>
                </span>
                <span className="menu-hero-go" aria-hidden="true">
                  →
                </span>
              </a>
              <div className="menu-quick">
                {QUICK_LINKS.filter((l) => l.href !== '/installments').map((l) => (
                  <a
                    key={l.href}
                    href={l.href}
                    {...(isActive(l.href) && !l.href.includes('#') ? { 'aria-current': 'page' as const } : {})}
                    onClick={onClose}
                  >
                    <span className="nav-ic" aria-hidden="true">
                      <NavIcon name={l.icon} />
                    </span>
                    <span>{t(l.label)}</span>
                  </a>
                ))}
              </div>
              {sections.map((s) => (
                <div className="menu-sec" key={s.id}>
                  <button
                    type="button"
                    className="nav-mobile-label"
                    aria-expanded={section === s.id}
                    onClick={() => setSection((v) => (v === s.id ? '' : s.id))}
                  >
                    <span>{t(s.label)}</span>
                    <i>{s.rows.length}</i>
                  </button>
                  {section === s.id && <div className="nav-mobile-group">{s.rows.map(row)}</div>}
                </div>
              ))}
              <div className="menu-legend" data-no-i18n>
                <span><i className="menu-dot" />BUILT</span>
                <span><i className="menu-dot partial" />PARTIAL</span>
                <span><i className="menu-dot roadmap" />ROADMAP</span>
              </div>
              <button
                type="button"
                className="menu-tour"
                onClick={() => {
                  onClose();
                  window.dispatchEvent(new Event('cg:tour'));
                }}
              >
                <NavIcon name="how" />
                {t('Take the quick tour')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function FooterCol({ title, children }: { title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`footer-col${open ? ' open' : ''}`}>
      <h4>
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {title}
        </button>
      </h4>
      {children}
    </div>
  );
}

export function BrandMark() {
  return (
    <a className="brand" href="/">
      <img
        className="brand-mark"
        src="/assets/brand/shield.png"
        srcSet="/assets/brand/shield-64.png 1x, /assets/brand/shield-128.png 2x"
        alt="CoreGuard shield"
        width={34}
        height={34}
      />
      <span className="brand-text">
        <span className="brand-word">
          Core<span className="em">Guard</span>
        </span>
        <span className="brand-tag">Verify · Protect · Empower</span>
      </span>
    </a>
  );
}

export function Header({ extraLinks = [] }: { extraLinks?: Array<{ href: string; label: string }> }) {
  const [isAdmin, setIsAdmin] = useState(false);
  const [meUsername, setMeUsername] = useState<string | null>(null);
  const [dueCount, setDueCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const loadMe = () => {
      api<{ user: { username: string } | null }>('/api/me')
        .then((me) => {
          if (!alive) return;
          const name = me.user?.username ? String(me.user.username) : null;
          setMeUsername(name);
          if (!name) setDueCount(0);
          else api<{ installments?: Array<{ direction?: string; status?: string; dueDate?: string }> }>('/api/bnpl/mine')
            .then((data) => {
              if (!alive) return;
              const horizon = Date.now() + 30 * 86400000;
              setDueCount((data.installments || []).filter((i) => i.direction !== 'OWED' && i.status !== 'paid' && i.status !== 'covered' && i.dueDate && Date.parse(i.dueDate) <= horizon).length);
            }).catch(() => { if (alive) setDueCount(0); });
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
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  // The mobile menu scrolls inside its own panel; the page behind it must
  // not scroll along (touch chaining showed up as a stuck-feeling sheet).
  useEffect(() => {
    if (!mobile) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobile]);
  const cfg = useConfig();
  const more = isAdmin
    ? [...MORE_LINKS, { href: '/admin', label: 'Admin' }]
    : [...MORE_LINKS];
  // Header identity control (replaces the old "Open app" CTA): signed out
  // it is the official Sign in with Pi action (SDK inside Pi Browser,
  // Pi OAuth redirect in ordinary browsers); signed in it is the official
  // Pi username chip whose menu signs out. One session everywhere.
  const [idBusy, setIdBusy] = useState(false);
  const [idOpen, setIdOpen] = useState(false);
  const idRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!idOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (idRef.current && !idRef.current.contains(e.target as Node)) setIdOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIdOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [idOpen]);
  const handleHeaderSignIn = async () => {
    setIdBusy(true);
    try {
      const cfg = await loadConfig();
      if (!piBridgeLikely() && cfg?.oauthClientId) {
        startOAuthSignIn(cfg.oauthClientId);
        return;
      }
      const u = await signInWithPi({
        cfg,
        scopes: ['username', 'payments', 'wallet_address', 'in_app_notifications'],
      });
      setMeUsername(u.username);
      if (u.username.toLowerCase().replace(/^sandbox_/, '') === 'eslamheshamx') setIsAdmin(true);
      try {
        window.dispatchEvent(new Event('cg-auth-changed'));
      } catch {
        /* focus resync covers older WebViews */
      }
      toast(`Signed in as ${u.username}`, 'ok');
    } catch (err) {
      // No usable SDK bridge on this page/browser: fall back to the official
      // Pi OAuth redirect instead of dead-ending on an error toast.
      const code = (err as { code?: string } | null)?.code;
      if (code === 'PI_BROWSER_REQUIRED') {
        const cfg2 = await loadConfig().catch(() => null);
        if (cfg2?.oauthClientId) {
          try {
            startOAuthSignIn(cfg2.oauthClientId);
            return;
          } catch {
            /* fall through to the toast below */
          }
        }
      }
      toast(err instanceof Error ? err.message : 'Sign-in failed', 'error');
    } finally {
      setIdBusy(false);
    }
  };
  const handleSignOut = async () => {
    setIdOpen(false);
    await api('/api/session', { method: 'DELETE' }).catch(() => {});
    setMeUsername(null);
    setIsAdmin(false);
    try {
      window.dispatchEvent(new Event('cg-auth-changed'));
    } catch {
      /* reload below resyncs regardless */
    }
    location.reload();
  };

  for (const extra of extraLinks) {
    const at = more.findIndex((l) => l.href === extra.href);
    if (at >= 0) more[at] = extra;
    else more.push(extra);
  }

  return (
    <header className={`nav${scrolled ? ' nav-scrolled' : ''}`}>
      <div className="wrap nav-in">
        <BrandMark />
        <nav className="nav-main" aria-label="Main">
          {PRIMARY_LINKS.map((l) => (
            <a key={l.href} href={l.href} {...(isActive(l.href) ? { className: 'active', 'aria-current': 'page' as const } : {})}>
              {l.label}
            </a>
          ))}
          <ProductMega isAdmin={isAdmin} />
          <NavMenu label="Guarantees" links={GUARANTEE_LINKS} />
          <a href="/how-it-works#partners">Partners</a>
        </nav>
        <div className="nav-actions">
          {meUsername ? (
            <div className="identity-wrap" ref={idRef}>
              <button
                type="button"
                className="me-chip"
                title={meUsername}
                aria-haspopup="menu"
                aria-expanded={idOpen}
                onClick={() => setIdOpen((v) => !v)}
              >
                <span className="me-pi" aria-hidden="true"><PiCoin size={22} /></span>
                <span className="me-name" dir="ltr">@{meUsername}</span>
                <span className="me-caret" aria-hidden="true">▾</span>
              </button>
              {idOpen && (
                <div className="identity-menu" role="menu" aria-label={t('Profile')}>
                  <span className="identity-menu-name" dir="ltr">@{meUsername}</span>
                  <button type="button" className="identity-menu-item" role="menuitem" onClick={() => void handleSignOut()}>
                    {t('Sign out')}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-sm nav-signin"
              disabled={idBusy}
              onClick={() => void handleHeaderSignIn()}
            >
              <span className="me-pi" aria-hidden="true"><PiCoin size={22} /></span>
              <span className="nav-signin-label">{idBusy ? t('Signing in…') : t('Sign in with Pi')}</span>
            </button>
          )}
          <LangSwitch />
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
      <MobileMenu
        open={mobile}
        onClose={() => setMobile(false)}
        more={more}
        identity={
              <div className="nav-mobile-id">
                {meUsername ? (
                  <>
                    <span className="me-chip" title={meUsername}>
                      <span className="me-pi" aria-hidden="true"><PiCoin size={22} /></span>
                      <span className="me-name" dir="ltr">@{meUsername}</span>
                    </span>
                    <a href="/installments" className="btn btn-ghost btn-sm"><NavIcon name="installments" /><span>{t('My installments')}</span>{dueCount > 0 && <span className="pill pill-orange" data-no-i18n>{dueCount}</span>}</a>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleSignOut()}>
                      <span>{t('Sign out')}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary btn-block"
                    disabled={idBusy}
                    onClick={() => void handleHeaderSignIn()}
                  >
                    <span className="me-pi" aria-hidden="true"><PiCoin size={22} /></span>
                    <span>{idBusy ? t('Signing in…') : t('Sign in with Pi')}</span>
                  </button>
                )}
              </div>
        }
      />
    </header>
  );
}

/** One lane, one truth: read from config and health, never hard-coded. */
function FooterLane() {
  const cfg = useConfig();
  const health = useLaneHealth();
  const lane = String(cfg?.lane || cfg?.network || '').toLowerCase();
  const label = lane === 'mainnet' ? 'mainnet' : lane === 'testnet' ? 'testnet' : 'lane';
  return (
    <span className="footer-lane">
      <span className={`lane-dot${health?.ok ? ' ok' : ''}`} aria-hidden="true" />
      {label} · {String(cfg?.mode || '—')} · v{String(cfg?.version || '—')}
    </span>
  );
}

export function FooterBase() {
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer-base">
          <span>© 2026 CoreGuard Global · MIT code · Protected brand</span>
          <FooterLane />
          <span>VERIFIED ≠ SAFE · UNKNOWN ≠ success</span>
        </div>
      </div>
    </footer>
  );
}

/**
 * Footer as a control room. The top strip is live state, not decoration:
 * lane, health, evidence count, uptime and the data guard. The link columns
 * below stay short, because the product menu already carries the catalogue.
 */
export function FooterFull() {
  const cfg = useConfig();
  const health = useLaneHealth();
  const lane = String(cfg?.lane || cfg?.network || '').toLowerCase();
  const label = lane === 'mainnet' ? 'mainnet' : lane === 'testnet' ? 'testnet' : 'lane';
  const guard = String(cfg?.laneGuard || '');
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer-status" role="status" aria-label="System status">
          <span className={`footer-status-item lane ${lane}`}>
            <span className={`lane-dot${health?.ok ? ' ok' : ''}`} aria-hidden="true" />
            {label}
          </span>
          <span className="footer-status-item">{String(cfg?.mode || '—')}</span>
          <span className="footer-status-item">{health?.receipts ?? '—'} receipts</span>
          <span className="footer-status-item">up {formatUptime(health?.uptime)}</span>
          <span className="footer-status-item">guard {guard || '—'}</span>
          <span className="footer-status-item grow">v{String(cfg?.version || '—')}</span>
          <span className="footer-status-item mono">VERIFIED ≠ SAFE</span>
        </div>
        <div className="footer-cta">
          <div>
            <strong>Installments, without leaving Pi.</strong>
            <p>Buyers pay in Pi. Partners settle in the currency they choose.</p>
          </div>
          <div className="footer-cta-actions">
            <a className="btn btn-primary" href="/partner">
              Add the gateway
            </a>
            <a className="btn btn-ghost" href="/how-it-works">
              See how it works
            </a>
          </div>
        </div>
        <div className="footer-grid">
          <div className="footer-brand">
            <BrandMark />
            <p className="tagline">Verify · Protect · Empower. Execution integrity for a smarter onchain future.</p>
            <p className="footer-slogan">
              <span>More than security.</span> <em>It’s trust.</em>
            </p>
            <div className="footer-badges">
              <span>Pi only</span>
              <span>{label}</span>
              <span>MIT</span>
            </div>
          </div>
          <FooterCol title="Buy in Pi">
            <a href="/bnpl">Buy now, pay later</a>
            <a href="/how-it-works">How it works</a>
            <a href="/store">Pioneer store</a>
            <a href="/circle">Savings circles</a>
            <a href="/charity">Charity box</a>
          </FooterCol>
          <FooterCol title="Trust">
            <a href="/verify">Verify receipts</a>
            <a href="/sanad">Sanad promises</a>
            <a href="/profile">Trust profile</a>
            <a href="/attack">Attack lab</a>
            <a href="/brand">Brand identity</a>
          </FooterCol>
          <FooterCol title="Build & company">
            <a href="/partner">Partner gateway</a>
            <a href="/merchant">Merchant hub</a>
            <a href="/developers">Integration kit</a>
            <a href="https://github.com/coreguard-global" target="_blank" rel="noreferrer noopener">GitHub organization</a>
            <a href="https://www.linkedin.com/company/coreguard-global" target="_blank" rel="noreferrer noopener">LinkedIn — CoreGuard Global</a>
            <a href="/docs">Docs</a>
            <a href="/roadmap">Roadmap</a>
            <a href="/privacy">Privacy</a>
            <a href="/terms">Terms</a>
            <a href="https://minepi.com/pi-next" target="_blank" rel="noreferrer noopener">
              Pi Next
            </a>
          </FooterCol>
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
function Splash({ visible, leaving, close }: { visible: boolean; leaving: boolean; close: () => void }) {
  let arabic = currentLang() === 'ar';
  try { arabic = (new URLSearchParams(location.search).get('lang') || localStorage.getItem('cg_lang') || 'en') === 'ar'; } catch {}
  if (!visible) return null;
  return (
    <div className={`splash${leaving ? ' splash-leaving' : ''}`} role="status" aria-live="polite">
      <div className="splash-in">
        <img className="splash-logo" src="/assets/brand/shield-fire.png" srcSet="/assets/brand/shield-fire-208.webp" alt="" width={104} height={104} />
        <div className="splash-word">
          Core<span>Guard</span>
        </div>
        <div className="splash-phrase" data-no-i18n dir={arabic ? 'rtl' : 'ltr'}>{arabic ? 'القيمة تأتي من الاستخدام اليومي' : 'Value comes from daily use'}</div>
        <div className="splash-bar" aria-hidden="true"><span /></div>
        <button type="button" className="splash-skip" data-no-i18n onClick={close}>{arabic ? 'ادخل التطبيق' : 'Enter app'}</button>
      </div>
    </div>
  );
}

/**
 * Last-resort boundary: a render crash inside one page must never leave a
 * pioneer staring at a blank screen (seen in Pi Browser on the Pay page).
 * The chrome survives; the recovery card offers a reload and plain links.
 */
class PageErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean; message: string }
> {
  state = { failed: false, message: '' };
  static getDerivedStateFromError(err: unknown) {
    return { failed: true, message: String((err as { message?: unknown })?.message ?? err).slice(0, 300) };
  }
  componentDidCatch(err: unknown) {
    console.error('page crash recovered by boundary', err);
    // Self-heal the stale-shell removeChild class once per session: a
    // Pi Browser WebView serving a previous deploy's shell/DOM combo
    // throws NotFoundError on reconcile; one hard reload fetches the
    // current shell (the service worker bypasses cache for navigations).
    // Guarded so a genuine repeat crash still lands on the recovery card
    // instead of looping.
    const message = String((err as { message?: unknown })?.message ?? err);
    if (message.includes('removeChild')) {
      try {
        if (!sessionStorage.getItem('cg_removechild_reload')) {
          sessionStorage.setItem('cg_removechild_reload', '1');
          setTimeout(() => location.reload(), 700);
        }
      } catch {
        /* private mode: recovery card stands */
      }
    }
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main id="main" className="page">
        <div className="wrap">
          <section className="card page-recovery">
            <img className="page-recovery-mark" src="/assets/brand/shield.png" alt="" width={54} height={54} />
            <h2>This page hit a snag</h2>
            <p>
              Nothing was charged. Reload to try again, or open one of the main surfaces below — your receipts and
              installments are safe on the server.
            </p>
            {this.state.message && (
              <p className="tiny dim mono" dir="ltr" style={{ overflowWrap: 'anywhere', marginTop: 12 }}>
                {this.state.message}
              </p>
            )}
            <div className="page-recovery-actions">
              <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
                Reload page
              </button>
              <a className="btn btn-ghost" href="/">Home</a>
              <a className="btn btn-ghost" href="/bnpl">Buy now, pay later</a>
              <a className="btn btn-ghost" href="/verify">Verify a receipt</a>
            </div>
          </section>
        </div>
      </main>
    );
  }
}

/** Pages this device opened last, newest first. Paths only — never data. */
function rememberVisit(): void {
  try {
    const here = location.pathname.replace(/\.html$/, '').replace(/\/+$/, '') || '/';
    const list = (JSON.parse(localStorage.getItem('cg_recent') || '[]') as string[]).filter((p) => p !== here);
    list.unshift(here);
    localStorage.setItem('cg_recent', JSON.stringify(list.slice(0, 6)));
  } catch {
    /* private mode: the menu simply shows no recent pages */
  }
}

function recentVisits(): string[] {
  try {
    const here = location.pathname.replace(/\.html$/, '').replace(/\/+$/, '') || '/';
    const list = JSON.parse(localStorage.getItem('cg_recent') || '[]') as unknown;
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string' && p !== here).slice(0, 4) : [];
  } catch {
    return [];
  }
}

/** A thin reading-progress line, and a gentle rise for content below the fold. */
function ScrollFx() {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const paint = () => {
      raf = 0;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (bar.current) bar.current.style.transform = `scaleX(${max > 40 ? Math.min(1, window.scrollY / max) : 0})`;
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(paint);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    paint();

    let io: IntersectionObserver | null = null;
    let timer = 0;
    const calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!calm && 'IntersectionObserver' in window) {
      io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            (e.target as HTMLElement).dataset.rv = '1';
            io?.unobserve(e.target);
          }
        },
        { rootMargin: '0px 0px -5% 0px' },
      );
      timer = window.setTimeout(() => {
        document
          .querySelectorAll<HTMLElement>('main .section-hd, main .card, main .qs-tile, main .fold, main .hero-banner')
          .forEach((el) => {
            if (el.dataset.rv || el.closest('[data-rv]')) return;
            // Only what is still below the screen waits; nothing visible is ever hidden.
            if (el.getBoundingClientRect().top < window.innerHeight) return;
            el.dataset.rv = '0';
            io?.observe(el);
          });
      }, 350);
    }
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
      clearTimeout(timer);
      io?.disconnect();
      document.querySelectorAll<HTMLElement>("[data-rv='0']").forEach((el) => {
        el.dataset.rv = '1';
      });
    };
  }, []);
  return <div className="scroll-meter" ref={bar} aria-hidden="true" />;
}

const TOUR: Array<{ icon: string; title: string; text: string }> = [
  {
    icon: 'bnpl',
    title: 'Buy now, pay later — in Pi',
    text: 'Pick what you want and split the price into simple Pi payments. You see the most each payment can cost before you agree.',
  },
  {
    icon: 'handcoin',
    title: 'Pay from your Pi wallet',
    text: 'Open CoreGuard in Pi Browser, tap Pay and approve in your wallet. Every payment gets a receipt you can check.',
  },
  {
    icon: 'installments',
    title: 'Follow it in My installments',
    text: 'See what is due, what you paid and what is left, with a reminder before each due date.',
  },
];

/**
 * Three-card welcome. Opens once, on the first visit to the home page, and
 * again whenever the menu asks for it. It explains and links; nothing else.
 */
function QuickTour() {
  const [step, setStep] = useState(-1);
  const next = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const open = () => setStep(0);
    window.addEventListener('cg:tour', open);
    let timer = 0;
    try {
      const firstHome = location.pathname === '/' && !location.search && !location.hash;
      if (firstHome && localStorage.getItem('cg_tour_seen') !== '1') timer = window.setTimeout(open, 1200);
    } catch {
      /* private mode: no automatic tour */
    }
    return () => {
      window.removeEventListener('cg:tour', open);
      clearTimeout(timer);
    };
  }, []);

  const close = () => {
    try {
      localStorage.setItem('cg_tour_seen', '1');
    } catch {
      /* not remembered in private mode */
    }
    setStep(-1);
  };

  useEffect(() => {
    if (step < 0) return;
    next.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [step]);

  if (step < 0) return null;
  const slide = TOUR[step];
  const last = step === TOUR.length - 1;
  return (
    <div
      className="tour"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="tour-card" key={step}>
        <button type="button" className="tour-skip" onClick={close}>
          {t('Skip')}
        </button>
        <div className="tour-art" aria-hidden="true">
          <NavIcon name={slide.icon} />
        </div>
        <span className="tour-step">{t('Quick tour')}</span>
        <h2 id="tour-title">{t(slide.title)}</h2>
        <p>{t(slide.text)}</p>
        <div className="tour-dots" aria-hidden="true">
          {TOUR.map((_, i) => (
            <i key={i} className={i === step ? 'on' : ''} />
          ))}
        </div>
        <div className="tour-actions">
          {step > 0 && (
            <button type="button" className="btn btn-ghost" onClick={() => setStep(step - 1)}>
              {t('Back')}
            </button>
          )}
          {last ? (
            <a className="btn btn-primary" href="/bnpl" onClick={close}>
              {t('Start now')}
            </a>
          ) : (
            <button type="button" className="btn btn-primary" ref={next} onClick={() => setStep(step + 1)}>
              {t('Next')}
            </button>
          )}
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
  // Readable first arrival; brief, skippable navigation transitions.
  // The static shell still shows it before React mounts, so there is no flash.
  const [splash, setSplash] = useState(() => {
    try {
      return true;
    } catch {
      return true;
    }
  });
  const [leaving, setLeaving] = useState(false);

  useEffect(rememberVisit, []);

  useEffect(() => {
    if (!splash) return;
    let first = true;
    try {
      first = sessionStorage.getItem('cg_splash_seen') !== '1';
      sessionStorage.setItem('cg_splash_seen', '1');
    } catch {
      /* private mode: the splash still plays, it just is not remembered */
    }
    const t1 = setTimeout(() => setLeaving(true), first ? 1600 : 650);
    const t2 = setTimeout(() => setSplash(false), first ? 1960 : 1010);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [splash]);

  return (
    <ConfigProvider>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <LaneRail />
      <Header extraLinks={extraLinks} />
      <PageErrorBoundary>{children}</PageErrorBoundary>
      {footer === 'base' && <FooterBase />}
      {footer === 'full' && <FooterFull />}
      <CommandDesk />
      <MobileDock />
      <ToastHost />
      <ScrollFx />
      {!splash && <QuickTour />}
      <Splash visible={splash} leaving={leaving} close={() => setSplash(false)} />
    </ConfigProvider>
  );
}
