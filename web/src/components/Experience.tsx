/* Simple-first building blocks: a "what do you want to do?" grid for the home
 * page and a fold that keeps long explanations one tap away on every page.
 * They only present and navigate; nothing here reads or changes a payment. */

import React, { useEffect, useRef, type ReactNode } from 'react';
import { NavIcon } from './Layout';

interface Action {
  href: string;
  icon: string;
  title: string;
  note: string;
  lead?: boolean;
}

const ACTIONS: Action[] = [
  { href: '/bnpl', icon: 'bnpl', title: 'Buy in installments', note: 'Split any price into easy Pi payments.', lead: true },
  { href: '/installments', icon: 'installments', title: 'My installments', note: 'See what is due, paid and left.' },
  { href: '/app', icon: 'handcoin', title: 'Pay with Pi', note: 'Pay an invoice in a few taps.' },
  { href: '/store', icon: 'store', title: 'Shop with Pi', note: 'Browse items sold by Pioneers.' },
  { href: '/verify', icon: 'verify', title: 'Check a receipt', note: 'Confirm any payment yourself.' },
  { href: '/partner', icon: 'tag', title: 'Sell with installments', note: 'Add pay-later to your shop.' },
];

/** Six plain-language doors. The flagship (installments in Pi) is the wide one. */
export function QuickStart() {
  return (
    <section className="section qs" aria-labelledby="qs-title">
      <div className="wrap">
        <div className="section-hd">
          <span className="qs-kicker">Start here</span>
          <h2 id="qs-title">What would you like to do?</h2>
          <p>Pick one. Every step is explained in simple words, and everything is paid in Pi only.</p>
        </div>
        <div className="qs-grid">
          {ACTIONS.map((a) => (
            <a key={a.href} href={a.href} className={`qs-tile${a.lead ? ' qs-lead' : ''}`}>
              <span className="qs-ic" aria-hidden="true">
                <NavIcon name={a.icon} />
              </span>
              <span className="qs-copy">
                <strong>{a.title}</strong>
                <small>{a.note}</small>
              </span>
              <span className="qs-go" aria-hidden="true" />
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}

/**
 * A fold: the heading stays visible, the detail opens on tap. Native
 * <details>, so it works without script, is keyboard friendly and the text
 * stays in the page for search and translation. A link to #id opens it.
 */
/** A numbered heading shared by the merchant and product step cards. */
export function StepHead({ number, title, icon = 'tag', action, children }: { number: number; title: string; icon?: string; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="step-head">
      <span className="step-num" aria-hidden="true">{number}</span>
      <span className="step-ic" aria-hidden="true"><NavIcon name={icon} /></span>
      <div className="step-head-copy"><h3>{title}</h3>{children}</div>
      {action}
    </div>
  );
}

export function Fold({
  id,
  icon,
  title,
  sub,
  badge,
  compact,
  open,
  children,
}: {
  id?: string;
  icon?: string;
  title: string;
  sub?: string;
  badge?: string;
  compact?: boolean;
  open?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!id) return;
    const sync = () => {
      if (location.hash === `#${id}` && ref.current) {
        ref.current.open = true;
        ref.current.scrollIntoView({ block: 'start' });
      }
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [id]);
  return (
    <details className={`fold${compact ? ' fold-compact' : ''}`} id={id} ref={ref} open={open}>
      <summary>
        {icon && (
          <span className="qs-ic" aria-hidden="true">
            <NavIcon name={icon} />
          </span>
        )}
        <span className="fold-copy">
          <h2>{title}</h2>
          {sub && <p>{sub}</p>}
        </span>
        {badge && <span className="fold-badge">{badge}</span>}
        <span className="fold-caret" aria-hidden="true" />
      </summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}

/** Heading above a group of folds. */
export function FoldGroup({ kicker, title, sub, children }: { kicker: string; title: string; sub: string; children: React.ReactNode }) {
  return (
    <section className="section folds">
      <div className="wrap">
        <div className="section-hd">
          <span className="qs-kicker">{kicker}</span>
          <h2>{title}</h2>
          <p>{sub}</p>
        </div>
        <div className="fold-list">{children}</div>
      </div>
    </section>
  );
}
