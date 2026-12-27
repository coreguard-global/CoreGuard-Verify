/* App chrome: the lane rail, the product mega-menu, the ⌘K command desk and
 * the mobile dock.
 *
 * Everything here is read-only. It reads `/api/config` (through the shared
 * context) and `/api/health` (through one cached probe) and never changes a
 * payment, a plan or a receipt.
 */

import { PiCoin } from './bits';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useConfig } from '../lib/config';
import { formatUptime, useLaneHealth } from '../lib/lane';
import { EnvLabel } from './EnvLabel';

function activePath(href: string): boolean {
  const path = href.split('#')[0];
  const here = location.pathname === '/' ? '/' : location.pathname;
  if (path === '/') return here === '/';
  return here === path || here.startsWith(path.replace(/\.html$/, '/'));
}

function Caret() {
  return (
    <span className="nav-caret" aria-hidden="true">
      ▾
    </span>
  );
}

/* ------------------------------------------------------------------ lane */

/**
 * Lane rail: one thin strip above the header. It answers three questions a
 * judge, a merchant and an operator all ask first: which Pi lane is this,
 * is it healthy, and is this deployment allowed to show the evidence it holds.
 */
export function LaneRail() {
  const cfg = useConfig();
  const health = useLaneHealth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const lane = String(cfg?.lane || cfg?.network || '').toLowerCase();
  const known = lane === 'mainnet' || lane === 'testnet';
  const label = known ? lane.toUpperCase() : 'LANE';
  const mode = String(cfg?.mode || '');
  const other = lane === 'mainnet' ? 'testnet' : 'mainnet';
  const otherUrl = (cfg?.lanes as Record<string, string | null> | undefined)?.[other] || null;
  const guard = String(cfg?.laneGuard || '');
  const healthy = health?.ok === true;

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
    <div className={`lane-rail${known ? ` ${lane}` : ''}`} ref={ref}>
      <div className="wrap lane-rail-in">
        <button
          type="button"
          className="lane-pill"
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={() => setOpen((v) => !v)}
          title="Pi lane, mode and data guard"
        >
          <EnvLabel size="sm" />
          <Caret />
        </button>
        <span className="lane-rail-note">
          {healthy ? (
            <>
              <span>healthy</span> · {formatUptime(health?.uptime)} · {health?.receipts ?? 0}{' '}
              <span>receipts</span>
            </>
          ) : health ? (
            'health unavailable — unknown, never success'
          ) : (
            'checking…'
          )}
        </span>
        <a className="lane-rail-keys" href="/verify" title="Verify a receipt without an account">
          Verify <kbd>⌘K</kbd>
        </a>
      </div>
      {open && (
        <div className="lane-panel wrap" role="dialog" aria-label="Lane status">
          <div className="lane-panel-grid">
            <div>
              <span className="lane-kicker">Lane</span>
              <strong className={`lane-value ${lane}`}>{known ? lane : '—'}</strong>
            </div>
            <div>
              <span className="lane-kicker">Mode</span>
              <strong className="lane-value">{mode || '—'}</strong>
            </div>
            <div>
              <span className="lane-kicker">Evidence</span>
              <strong className="lane-value">{health?.receipts ?? 0} receipts</strong>
            </div>
            <div>
              <span className="lane-kicker">Uptime</span>
              <strong className="lane-value">{formatUptime(health?.uptime)}</strong>
            </div>
            <div>
              <span className="lane-kicker">Data guard</span>
              <strong className="lane-value">{guard || '—'}</strong>
            </div>
            <div>
              <span className="lane-kicker">Version</span>
              <strong className="lane-value mono">{String(cfg?.version || health?.version || '—')}</strong>
            </div>
          </div>
          <p className="lane-panel-note">
            One codebase, two deployments. Each lane keeps its own data directory and its own Pi app.
            {guard === 'ENFORCED'
              ? ' The system refuses to start if the other lane’s evidence is in this data directory.'
              : guard === 'BYPASSED'
                ? ' The mixed-evidence guard is off in this deployment.'
                : ' The guard state is unavailable.'}
          </p>
          <div className="lane-panel-actions">
            {otherUrl ? (
              <a className="btn btn-ghost btn-sm" href={otherUrl}>
                Open the {other} app ↗
              </a>
            ) : (
              <span className="lane-other">The {other} app is not linked in this deployment.</span>
            )}
            <a className="btn btn-primary btn-sm" href="/developers#capabilities">
              Capability matrix
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- products */

interface Product {
  name: string;
  mark: string;
  href: string;
  note: string;
  status: 'BUILT' | 'PARTIAL' | 'ROADMAP';
}

interface ProductGroup {
  id: string;
  label: string;
  items: Product[];
}

export const PRODUCT_GROUPS: ProductGroup[] = [
  {
    id: 'buy',
    label: 'Buy in Pi',
    items: [
      { name: 'SANAD', mark: 'SAN', href: '/bnpl.html', note: 'Buy now, pay later', status: 'BUILT' },
      { name: 'SOUQ', mark: 'SOU', href: '/store', note: 'Pioneer storefront', status: 'BUILT' },
      { name: 'HADIA', mark: 'HAD', href: '/charity', note: 'Gifts with receipts', status: 'BUILT' },
      { name: 'DAWRA', mark: 'DAW', href: '/circle', note: 'Savings circles', status: 'BUILT' },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    items: [
      { name: 'SAKK', mark: 'SAK', href: '/roadmap.html', note: 'Prepaid card, licensed partners', status: 'ROADMAP' },
      { name: 'SALAF', mark: 'SAL', href: '/merchant', note: 'Settled-invoice advances', status: 'PARTIAL' },
      { name: 'QARD', mark: 'QAR', href: '/roadmap.html', note: 'Loans priced from evidence', status: 'PARTIAL' },
      { name: 'ZAYN', mark: 'ZAY', href: '/roadmap.html', note: 'Travel, home and beauty', status: 'PARTIAL' },
      { name: 'TARIQ', mark: 'TAR', href: '/roadmap.html', note: 'Auto financing', status: 'PARTIAL' },
      { name: 'NAMAA', mark: 'NAM', href: '/circle', note: 'Growth and savings', status: 'ROADMAP' },
      { name: 'MIZAN', mark: 'MIZ', href: '/merchant', note: 'Business and payroll', status: 'PARTIAL' },
    ],
  },
  {
    id: 'trust',
    label: 'Trust & tools',
    items: [
      { name: 'Verify', mark: 'VER', href: '/verify', note: 'Check any receipt', status: 'BUILT' },
      { name: 'Attack lab', mark: 'ATK', href: '/attack', note: 'Try to break it', status: 'BUILT' },
      { name: 'Trust profile', mark: 'PRO', href: '/profile', note: 'Reputation from receipts', status: 'BUILT' },
      { name: 'Merchant hub', mark: 'MER', href: '/merchant', note: 'Price book and payments', status: 'BUILT' },
      { name: 'Developers', mark: 'DEV', href: '/developers', note: 'Capability matrix', status: 'BUILT' },
      { name: 'Docs', mark: 'DOC', href: '/docs', note: 'API reference', status: 'BUILT' },
      { name: 'Partners', mark: 'PAR', href: '/partner', note: 'Integration kit', status: 'BUILT' },
      { name: 'Brand', mark: 'BRA', href: '/brand', note: 'Logo, colour, voice', status: 'BUILT' },
      { name: 'Roadmap', mark: 'ROA', href: '/roadmap.html', note: 'What is not built yet', status: 'BUILT' },
    ],
  },
];

function StatusPill({ status }: { status: Product['status'] }) {
  const cls = status === 'BUILT' ? 'built' : status === 'PARTIAL' ? 'partial' : 'roadmap';
  return <span className={`product-status ${cls}`}>{status}</span>;
}

export function ProductMega({ isAdmin = false }: { isAdmin?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const items = useCallback(() => {
    if (!ref.current) return [] as HTMLAnchorElement[];
    return [...ref.current.querySelectorAll<HTMLAnchorElement>('.product-item')];
  }, []);

  const onPanelKey = (e: React.KeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLAnchorElement);
    if (e.key === 'Escape') {
      setOpen(false);
      btnRef.current?.focus();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      (list[at + 1] || list[0])?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      (list[at - 1] || list[list.length - 1])?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      list[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      list[list.length - 1]?.focus();
    }
  };

  return (
    <div className="nav-menu product-menu" ref={ref}>
      <button
        ref={btnRef}
        type="button"
        className={`nav-menu-btn${open ? ' active' : ''}`}
        aria-expanded={open}
        aria-haspopup="true"
        aria-controls="product-panel"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            window.setTimeout(() => items()[0]?.focus(), 0);
          }
        }}
      >
        <span>Products</span>
        <Caret />
      </button>
      {open && (
        <div className="product-panel" id="product-panel" role="menu" aria-label="Products" onKeyDown={onPanelKey}>
          <div className="product-panel-top">
            <span className="product-panel-title">Eleven Pi services. One receipt engine.</span>
            <a href="/brand" className="product-panel-brand">
              Brand system ↗
            </a>
          </div>
          <div className="product-grid">
            {PRODUCT_GROUPS.map((group) => (
              <div className="product-col" key={group.id}>
                <span className="product-col-label">{group.label}</span>
                {group.items.map((item) => (
                  <a
                    href={item.href}
                    className={`product-item${activePath(item.href) ? ' active' : ''}`}
                    role="menuitem"
                    key={item.name}
                    onClick={() => setOpen(false)}
                  >
                    <span className={`product-mark ${group.id}`} aria-hidden="true">
                      {item.mark}
                    </span>
                    <span className="product-copy">
                      <span className="product-name">
                        {item.name} <StatusPill status={item.status} />
                      </span>
                      <span className="product-note">{item.note}</span>
                    </span>
                  </a>
                ))}
                {group.id === 'trust' && isAdmin && (
                  <a href="/admin.html" className="product-item" role="menuitem" onClick={() => setOpen(false)}>
                    <span className="product-mark admin" aria-hidden="true">
                      ADM
                    </span>
                    <span className="product-copy">
                      <span className="product-name">Admin</span>
                      <span className="product-note">Owner controls</span>
                    </span>
                  </a>
                )}
              </div>
            ))}
          </div>
          <div className="product-panel-foot">
            <span>BUILT means code and tests in this repository.</span>
            <span>VERIFIED ≠ SAFE · UNKNOWN ≠ success</span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------- command desk */

interface Command {
  href: string;
  label: string;
  note: string;
  group: string;
  keys: string;
}

const COMMANDS: Command[] = [
  { href: '/bnpl.html', label: 'Build a plan', note: 'Living plan, collar and widget', group: 'Buy', keys: 'bnpl plan installment buy' },
  { href: '/app', label: 'Pay an invoice', note: 'Sign in with Pi and pay', group: 'Buy', keys: 'pay invoice pi app' },
  { href: '/store', label: 'Pioneer store', note: 'Buy or sell digital items', group: 'Buy', keys: 'store shop sell' },
  { href: '/circle', label: 'Savings circles', note: 'DAWRA, ordered coverage', group: 'Buy', keys: 'circle savings dawra' },
  { href: '/sanad', label: 'Sanad promises', note: 'A promise between two people', group: 'Buy', keys: 'sanad promise' },
  { href: '/charity', label: 'Charity box', note: 'Gifts with evidence', group: 'Buy', keys: 'charity hadia gift' },
  { href: '/verify', label: 'Verify a receipt', note: 'No account needed', group: 'Trust', keys: 'verify receipt proof check' },
  { href: '/attack', label: 'Attack lab', note: 'Run the adversarial cases', group: 'Trust', keys: 'attack adversarial block' },
  { href: '/profile', label: 'Trust profile', note: 'Reputation from receipts', group: 'Trust', keys: 'profile trust reputation' },
  { href: '/developers', label: 'Developers', note: 'Capability matrix and API', group: 'Build', keys: 'developer api capability' },
  { href: '/docs', label: 'API docs', note: 'Every endpoint', group: 'Build', keys: 'docs api endpoint reference' },
  { href: '/integrate.html', label: 'Connect / llms.txt', note: 'For apps and AI agents', group: 'Build', keys: 'integrate llms agent' },
  { href: '/merchant', label: 'Merchant hub', note: 'Price book and payments', group: 'Build', keys: 'merchant price book' },
  { href: '/partner', label: 'Partners', note: 'Add the gateway', group: 'Build', keys: 'partner gateway' },
  { href: '/how-it-works.html', label: 'How it works', note: 'Four barriers and the collar', group: 'Learn', keys: 'how works collar barrier' },
  { href: '/brand', label: 'Brand identity', note: 'Logo, colour, voice', group: 'Learn', keys: 'brand logo colour voice' },
  { href: '/roadmap.html', label: 'Roadmap', note: 'What is not built yet', group: 'Learn', keys: 'roadmap cube energy' },
  { href: '/privacy', label: 'Privacy', note: 'What is stored', group: 'Learn', keys: 'privacy data' },
  { href: '/trust', label: 'Pi Trust Layer', note: 'Our response to Pi midpoint review', group: 'Learn', keys: 'trust price risk repayment review' },
  { href: '/terms', label: 'Terms', note: 'The rules of the payment app', group: 'Learn', keys: 'terms legal' },
];

const RECEIPT_ID = /^rcpt_[A-Za-z0-9_-]+$/;

export function CommandDesk() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const restore = useRef<Element | null>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setAt(0);
    if (restore.current instanceof HTMLElement) restore.current.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => {
          if (!v) restore.current = document.activeElement;
          return !v;
        });
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) {
      document.documentElement.classList.remove('command-open');
      return;
    }
    document.documentElement.classList.add('command-open');
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      window.clearTimeout(timer);
      document.documentElement.classList.remove('command-open');
    };
  }, [open]);

  const trimmed = query.trim();
  const results = useMemo(() => {
    if (!trimmed) {
      return COMMANDS.filter((c) => ['/verify', '/bnpl.html', '/app', '/attack'].includes(c.href));
    }
    if (RECEIPT_ID.test(trimmed)) {
      return [
        {
          href: `/verify?id=${encodeURIComponent(trimmed)}`,
          label: `Verify ${trimmed.slice(0, 18)}…`,
          note: 'Open the receipt in the independent verifier',
          group: 'Receipt',
          keys: '',
        },
      ];
    }
    const q = trimmed.toLowerCase();
    return COMMANDS.filter((c) => `${c.label} ${c.note} ${c.keys}`.toLowerCase().includes(q)).slice(0, 8);
  }, [trimmed]);

  const go = (href: string) => {
    close();
    location.href = href;
  };

  if (!open) return null;

  return (
    <div className="command-overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="command-panel" role="dialog" aria-modal="true" aria-label="Command desk">
        <div className="command-input-row">
          <svg className="command-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="command-input"
            placeholder="Search pages, receipts, docs…"
            aria-label="Search pages, receipts and docs"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setAt(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
              else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setAt((v) => Math.min(v + 1, results.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setAt((v) => Math.max(v - 1, 0));
              } else if (e.key === 'Enter' && results[at]) {
                e.preventDefault();
                go(results[at].href);
              }
            }}
          />
          <kbd className="command-kbd">ESC</kbd>
        </div>
        <div className="command-results">
          {results.length === 0 ? (
            <p className="command-empty">
              No result. Try “plan”, “verify”, “collar”, or paste a receipt id that starts with <code>rcpt_</code>.
            </p>
          ) : (
            results.map((item, i) => (
              <button
                key={item.href + item.label}
                type="button"
                className={`command-item${i === at ? ' active' : ''}`}
                onMouseEnter={() => setAt(i)}
                onClick={() => go(item.href)}
              >
                <span className="command-group">{item.group}</span>
                <span className="command-copy">
                  <span className="command-label">{item.label}</span>
                  <span className="command-note">{item.note}</span>
                </span>
                <span className="command-enter" aria-hidden="true">
                  ↵
                </span>
              </button>
            ))
          )}
        </div>
        <div className="command-foot">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>↵</kbd> to open
          </span>
          <span>Read-only. Nothing is paid from here.</span>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- mobile */

export function TabIcon({ name }: { name: string }) {
  const common = {
    width: 21,
    height: 21,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: name === 'pi' ? 2.4 : 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  if (name === 'installments') return (<svg {...common}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 2v4M15 2v4M8 10h8M8 14h8M8 18h4" /></svg>);
  if (name === 'home') {
    return (
      <svg {...common}>
        <path d="M3 10.5 12 3l9 7.5" />
        <path d="M5.5 9.5V21h13V9.5" />
      </svg>
    );
  }
  if (name === 'buy') {
    return (
      <svg {...common}>
        <path d="M4 7h16l-1.4 13H5.4L4 7Z" />
        <path d="M9 7a3 3 0 0 1 6 0" />
      </svg>
    );
  }
  if (name === 'verify') {
    return (
      <svg {...common}>
        <path d="M12 3 4.5 6v6c0 4.4 3.1 7.5 7.5 9 4.4-1.5 7.5-4.6 7.5-9V6L12 3Z" />
        <path d="m8.5 12 2.4 2.4 4.6-5" />
      </svg>
    );
  }
  if (name === 'profile') {
    return (
      <svg {...common}>
        <circle cx="12" cy="8" r="3.5" />
        <path d="M5 21a7 7 0 0 1 14 0" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M6.5 8.5h11" />
      <path d="M9.5 8.5v9" />
      <path d="M14.5 8.5v7.2c0 1.1.7 1.8 1.8 1.8" />
    </svg>
  );
}

export function MobileDock() {
  const items = [
    { href: '/', label: 'Home', icon: 'home' },
    { href: '/bnpl.html', label: 'Buy', icon: 'buy' },
    { href: '/app', label: 'Pay', icon: 'pi', center: true },
    { href: '/installments', label: 'My installments', icon: 'installments' },
    { href: '/profile', label: 'Profile', icon: 'profile' },
  ];
  return (
    <nav className="app-dock" aria-label="App">
      {items.map((item) => (
        <a
          key={item.href}
          href={item.href}
          className={`dock-item${item.center ? ' dock-center' : ''}${activePath(item.href) ? ' active' : ''}`}
          aria-current={activePath(item.href) ? 'page' : undefined}
        >
          <span className="dock-icon">
            {item.icon === 'pi' ? <PiCoin size={28} /> : <TabIcon name={item.icon} />}
          </span>
          <span className="dock-label">{item.label}</span>
        </a>
      ))}
    </nav>
  );
}
