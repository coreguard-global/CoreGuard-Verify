/* My installments — one place for every installment a Pioneer owes and
 * every installment a Pioneer is owed, across merchant BNPL plans, direct
 * deals, store plans and sanads.
 *
 * Read-only by design: it lists what GET /api/bnpl/mine returns and links
 * each due installment to the existing checkout (/app?invoice=…). It never
 * creates, changes or settles a payment, and the approximate USD figures
 * are a display convenience that changes no amount owed.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { api, copyText, toast } from '../lib/api';
import { currentLang, onLangChange, t, tf } from '../lib/i18n';
import { loadConfig, piBridgeLikely, signInWithPi, startOAuthSignIn } from '../lib/session';
import './installments.css';

type Direction = 'OWE' | 'OWED';

interface Inst {
  source: string;
  refId: string;
  seq: number;
  amountPi: string;
  dueDate: string | null;
  status: string;
  receiptId: string | null;
  invoiceId?: string | null;
  paidAt?: string | null;
}

interface Group {
  source: string;
  refId: string;
  direction: Direction;
  counterpartyUsername: string | null;
  counterpartyWallet?: string | null;
  merchantId: string | null;
  mallId: string | null;
  title: string;
  itemTitle?: string | null;
  installments: Inst[];
}

interface Place {
  key: string;
  kind: string;
  name: string;
  handle: boolean;
  mall: string | null;
  wallet: string | null;
  groups: Group[];
}

type View = 'owe' | 'owed';
type Filter = 'all' | 'due' | 'paid';

const fmtPi = (v: unknown): string => num(v).toLocaleString('en-US', { maximumFractionDigits: 7 });
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const isSettled = (i: Inst): boolean => i.status === 'paid' || i.status === 'covered';
const isLate = (i: Inst): boolean => !isSettled(i) && !!i.dueDate && Date.parse(i.dueDate) < Date.now();
const planKey = (g: Group): string => `${g.source}:${g.refId}`;
const handleKey = (u: string): string => u.replace(/^@/, '').toLowerCase();

function placeOf(g: Group, view: View): Omit<Place, 'groups' | 'wallet'> {
  const user = g.counterpartyUsername;
  if (view === 'owed') {
    return user
      ? { key: `pi:${handleKey(user)}`, kind: 'Pioneer', name: user.replace(/^@/, ''), handle: true, mall: null }
      : { key: 'pi:unknown', kind: 'Pioneer', name: 'Name not recorded', handle: false, mall: null };
  }
  if (g.merchantId) return { key: `store:${g.merchantId}`, kind: g.mallId ? 'Store in a mall' : 'Store', name: g.merchantId, handle: false, mall: g.mallId };
  if (g.mallId) return { key: `mall:${g.mallId}`, kind: 'Mall', name: g.mallId, handle: false, mall: null };
  if (user) return { key: `pi:${handleKey(user)}`, kind: g.source === 'plan' ? 'Store seller' : 'Pioneer', name: user.replace(/^@/, ''), handle: true, mall: null };
  return { key: `other:${g.source}`, kind: 'Other', name: g.title, handle: false, mall: null };
}

function summarize(groups: Group[]) {
  const all = groups.flatMap((g) => g.installments);
  const open = all.filter((i) => !isSettled(i)).sort((a, b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')));
  const horizon = Date.now() + 30 * 86400000;
  const sum = (list: Inst[]) => Math.round(list.reduce((s, i) => s + num(i.amountPi), 0) * 1e7) / 1e7;
  return {
    total: sum(all),
    settled: sum(all.filter(isSettled)),
    remaining: sum(open),
    next: open[0] || null,
    next30: sum(open.filter((i) => i.dueDate && Date.parse(i.dueDate) <= horizon)),
    late: open.filter(isLate).length,
    count: all.length,
    settledCount: all.length - open.length,
  };
}

function readUrl(): { view: View; place: string | null; plan: string | null } {
  const q = new URLSearchParams(location.search);
  return { view: q.get('view') === 'owed' ? 'owed' : 'owe', place: q.get('place'), plan: q.get('plan') };
}

const Chevron = () => (
  <svg className="ins-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m9 6 6 6-6 6" />
  </svg>
);

function Progress({ done, total }: { done: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div className="ins-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export default function InstallmentsPage() {
  const [lang, setLangState] = useState(currentLang());
  useEffect(() => onLangChange((l) => setLangState(l)), []);
  const [user, setUser] = useState<string | null | undefined>(undefined);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [price, setPrice] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [nav, setNav] = useState(readUrl);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const loadMe = useCallback(() => {
    api<{ user: { username: string } | null }>('/api/me')
      .then((me) => setUser(me.user?.username ? String(me.user.username) : null))
      .catch(() => setUser(null));
  }, []);
  useEffect(() => {
    loadMe();
    window.addEventListener('cg-auth-changed', loadMe);
    return () => window.removeEventListener('cg-auth-changed', loadMe);
  }, [loadMe]);

  const load = useCallback(() => {
    setFailed(false);
    api<{ groups?: Group[] }>('/api/bnpl/mine')
      .then((res) => setGroups(res.groups || []))
      .catch(() => {
        setGroups([]);
        setFailed(true);
      });
  }, []);
  useEffect(() => {
    if (user) load();
    else setGroups(null);
  }, [user, load]);

  useEffect(() => {
    let alive = true;
    api<{ priceUsd?: string | number; stale?: boolean }>('/api/bnpl/price')
      .then((res) => {
        const p = Number(res.priceUsd);
        if (alive && !res.stale && Number.isFinite(p) && p > 0) setPrice(p);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onPop = () => setNav(readUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = useCallback((next: { view: View; place?: string | null; plan?: string | null }) => {
    const state = { view: next.view, place: next.place || null, plan: next.plan || null };
    const q = new URLSearchParams();
    if (state.view === 'owed') q.set('view', 'owed');
    if (state.place) q.set('place', state.place);
    if (state.plan) q.set('plan', state.plan);
    const qs = q.toString();
    history.pushState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}`);
    setNav(state);
    window.scrollTo({ top: 0 });
  }, []);

  const signIn = useCallback(async () => {
    setBusy(true);
    try {
      const cfg = await loadConfig();
      if (!piBridgeLikely() && cfg?.oauthClientId) {
        startOAuthSignIn(cfg.oauthClientId);
        return;
      }
      const u = await signInWithPi({ cfg, scopes: ['username', 'payments', 'wallet_address', 'in_app_notifications'] });
      setUser(u.username);
      window.dispatchEvent(new Event('cg-auth-changed'));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Sign-in failed', 'error');
    } finally {
      setBusy(false);
    }
  }, []);

  const view = nav.view;
  const owed = view === 'owed';
  const mine = useMemo(() => (groups || []).filter((g) => (g.direction === 'OWED') === owed), [groups, owed]);
  const places = useMemo(() => {
    const map = new Map<string, Place>();
    for (const g of mine) {
      const base = placeOf(g, view);
      let place = map.get(base.key);
      if (!place) {
        place = { ...base, wallet: null, groups: [] };
        map.set(base.key, place);
      }
      place.groups.push(g);
      if (!place.wallet && g.counterpartyWallet) place.wallet = g.counterpartyWallet;
    }
    return [...map.values()].sort((a, b) => summarize(b.groups).remaining - summarize(a.groups).remaining);
  }, [mine, view]);

  const place = nav.place ? places.find((p) => p.key === nav.place) || null : null;
  const plan = place && nav.plan ? place.groups.find((g) => planKey(g) === nav.plan) || null : null;
  const scope = plan ? [plan] : place ? place.groups : mine;
  const sums = summarize(scope);

  const date = (iso: string | null | undefined): string => {
    if (!iso) return t('No date');
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return t('No date');
    return d.toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const usd = (pi: number): string | null =>
    price ? `≈ $${(pi * price).toLocaleString('en-US', { maximumFractionDigits: 2 })}` : null;
  const planName = (g: Group): string => g.itemTitle || t(g.title);
  const placeName = (p: Place): string => (p.handle ? `@${p.name}` : p.kind === 'Other' || p.key === 'pi:unknown' ? t(p.name) : p.name);
  const matchesFilter = (g: Group): boolean => {
    const s = summarize([g]);
    return filter === 'all' || (filter === 'due' ? s.remaining > 0 : s.remaining === 0);
  };
  const needle = query.trim().toLowerCase();
  const shownPlaces = places.filter((p) => {
    if (!p.groups.some(matchesFilter)) return false;
    if (!needle) return true;
    return `${p.name} ${p.mall || ''} ${p.wallet || ''} ${p.groups.map((g) => `${g.itemTitle || ''} ${g.title} ${t(g.title)}`).join(' ')}`.toLowerCase().includes(needle);
  });
  const shownPlans = place ? place.groups.filter(matchesFilter) : [];

  const walletLine = (wallet: string | null) => (
    <div className="ins-wallet">
      <span className="ins-k">{t('Pi wallet (public address)')}</span>
      {wallet ? (
        <button type="button" className="ins-copy" aria-label={t('Copy the wallet address')} title={t('Copy the wallet address')} onClick={() => { copyText(wallet); toast(t('Wallet address copied'), 'ok'); }}>
          <span dir="ltr" data-no-i18n>{wallet}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>
        </button>
      ) : (
        <span className="ins-none">{t('Not recorded')}</span>
      )}
    </div>
  );

  const stat = (label: string, value: number, hint?: string | null, tone?: string) => (
    <div className={`ins-stat${tone ? ` ${tone}` : ''}`}>
      <span className="ins-k">{t(label)}</span>
      <strong dir="ltr" data-no-i18n>{fmtPi(value)} <small>Pi</small></strong>
      {hint && <span className="ins-hint">{hint}</span>}
    </div>
  );

  const summary = (
    <section className="ins-summary" aria-label={t('Summary')}>
      {stat(owed ? 'Total owed to you' : 'Total you owe', sums.total, tf('{n} installments', { n: sums.count }))}
      {stat(owed ? 'Received so far' : 'Paid so far', sums.settled, tf('{n} installments', { n: sums.settledCount }), 'ok')}
      {stat(owed ? 'Still to receive' : 'Still to pay', sums.remaining, usd(sums.remaining), 'hot')}
      {stat(owed ? 'Expected in the next 30 days' : 'Due in the next 30 days', sums.next30, usd(sums.next30))}
      <div className="ins-stat ins-next">
        <span className="ins-k">{t(owed ? 'Next payment to you' : 'Your next payment')}</span>
        {sums.next ? (
          <>
            <strong dir="ltr" data-no-i18n>{fmtPi(sums.next.amountPi)} <small>Pi</small></strong>
            <span className={`ins-hint${isLate(sums.next) ? ' late' : ''}`}>{isLate(sums.next) ? `${t('Overdue since')} ${date(sums.next.dueDate)}` : date(sums.next.dueDate)}</span>
          </>
        ) : (
          <strong className="ins-done">{t('Nothing left')}</strong>
        )}
      </div>
      {price ? (
        <p className="ins-note">
          {t('Dollar figures are approximate, at the current Pi price. They are for your information only and never change what is owed.')}
        </p>
      ) : <p className="ins-note">{t('A current Pi price is not available. Your exact Pi installments are shown above.')}</p>}
    </section>
  );

  const crumbs = (place || plan) && (
    <nav className="ins-crumbs" aria-label={t('You are here')}>
      <button type="button" onClick={() => go({ view })}>{t(owed ? 'Owed to me' : 'I owe')}</button>
      {place && (
        <>
          <Chevron />
          {plan ? (
            <button type="button" onClick={() => go({ view, place: place.key })}><bdi>{placeName(place)}</bdi></button>
          ) : (
            <span aria-current="page"><bdi>{placeName(place)}</bdi></span>
          )}
        </>
      )}
      {plan && (
        <>
          <Chevron />
          <span aria-current="page"><bdi>{planName(plan)}</bdi></span>
        </>
      )}
    </nav>
  );

  const planCard = (g: Group) => {
    const s = summarize([g]);
    return (
      <button type="button" key={planKey(g)} className="ins-row" onClick={() => go({ view, place: place?.key, plan: planKey(g) })}>
        <span className="ins-ic" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 8h14l-1 12H6L5 8Z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></svg>
        </span>
        <span className="ins-main">
          <strong><bdi>{planName(g)}</bdi></strong>
          <small>{t(g.title)} · <span dir="ltr" data-no-i18n>#{g.refId.slice(-6)}</span></small>
          <Progress done={s.settledCount} total={s.count} />
          <small>{tf('{a} of {b} installments paid', { a: s.settledCount, b: s.count })}{s.late > 0 && <em className="late"> · {tf('{n} overdue', { n: s.late })}</em>}</small>
        </span>
        <span className="ins-amt">
          <b dir="ltr" data-no-i18n>{fmtPi(s.remaining)} Pi</b>
          <small>{t(s.remaining > 0 ? 'left' : 'Completed')}</small>
        </span>
        <Chevron />
      </button>
    );
  };

  const body = () => {
    if (failed) {
      return (
        <div className="ins-empty">
          <strong>{t('We could not load your installments.')}</strong>
          <button type="button" className="btn btn-primary" onClick={load}>{t('Try again')}</button>
        </div>
      );
    }
    if (plan && place) {
      const s = summarize([plan]);
      return (
        <section className="ins-card">
          <header className="ins-card-hd">
            <div>
              <h2><bdi>{planName(plan)}</bdi></h2>
              <p>{t(owed ? 'Every payment this person owes you for this deal, in order.' : 'Every installment for this purchase, in order. Pay the next one with Pi.')}</p>
            </div>
            <span className={`pill ${s.remaining > 0 ? 'pill-orange' : 'pill-allow'}`}>{s.remaining > 0 ? tf('{a} of {b} paid', { a: s.settledCount, b: s.count }) : t('Completed')}</span>
          </header>
          <Progress done={s.settledCount} total={s.count} />
          <ol className="ins-list">
            {plan.installments.map((i, idx) => {
              const settled = isSettled(i);
              const late = isLate(i);
              const firstOpen = !settled && plan.installments.findIndex((x) => !isSettled(x)) === idx;
              return (
                <li key={`${i.seq}-${idx}`} className={settled ? 'paid' : late ? 'late' : ''}>
                  <span className="ins-seq" data-no-i18n>{i.seq}</span>
                  <span className="ins-main">
                    <strong dir="ltr" data-no-i18n>{fmtPi(i.amountPi)} Pi</strong>
                    <small>{settled ? i.paidAt ? `${t('Paid on')} ${date(i.paidAt)}` : t('Paid') : `${t(late ? 'Was due on' : 'Due on')} ${date(i.dueDate)}`}</small>
                  </span>
                  <span className="ins-act">
                    <span className={`pill ${settled ? 'pill-allow' : late ? 'pill-block' : 'pill-unknown'}`}>{t(settled ? 'Paid' : late ? 'Overdue' : 'Upcoming')}</span>
                    {settled && i.receiptId && (
                      <a className="btn btn-ghost btn-sm" href={`/verify?id=${encodeURIComponent(i.receiptId)}`}>{t('Receipt')}</a>
                    )}
                    {!settled && !owed && i.invoiceId && (
                      <a className={`btn btn-sm ${firstOpen ? 'btn-primary' : 'btn-ghost'}`} href={`/app?invoice=${encodeURIComponent(i.invoiceId)}`}>{t('Pay with Pi')}</a>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      );
    }
    if (place) {
      return (
        <section className="ins-card">
          <header className="ins-card-hd">
            <div>
              <span className="ins-kind">{t(place.kind)}</span>
              <h2><bdi dir={place.handle ? 'ltr' : undefined}>{placeName(place)}</bdi></h2>
              <p>{t(owed ? 'Each deal you financed for this person. Open one to see its payments and receipts.' : 'Each purchase you are paying for here. Open one to see its installments.')}</p>
            </div>
          </header>
          {owed && walletLine(place.wallet)}
          <div className="ins-rows">
            {shownPlans.length ? shownPlans.map(planCard) : <p className="ins-nomatch">{t('Nothing matches this filter.')}</p>}
          </div>
        </section>
      );
    }
    if (!mine.length) {
      return (
        <div className="ins-empty">
          <span className="ins-empty-ic" aria-hidden="true">π</span>
          <strong>{t(owed ? 'Nobody owes you installments yet.' : 'You have no installments to pay.')}</strong>
          <p>{t(owed ? 'When you sell in installments or record a sanad, each person and what they owe you appears here.' : 'When you buy now and pay later with Pi, every purchase and its installments appear here.')}</p>
          {owed ? (
            <>
              <a className="btn btn-primary" href="/partner">{t('Add BNPL installments to your store')}</a>
              <p className="tiny dim mt-8">
                {t('Or record a manual sanad for a direct loan:')}{' '}
                <a href="/sanad">{t('Record a sanad')}</a>
              </p>
            </>
          ) : (
            <a className="btn btn-primary" href="/bnpl">{t('Buy now, pay later')}</a>
          )}
        </div>
      );
    }
    return (
      <div className="ins-rows">
        {shownPlaces.length === 0 && <p className="ins-nomatch">{t('Nothing matches your search.')}</p>}
        {shownPlaces.map((p) => {
          const s = summarize(p.groups);
          return (
            <button type="button" key={p.key} className="ins-row" onClick={() => go({ view, place: p.key })}>
              <span className="ins-ic ins-avatar" aria-hidden="true" data-no-i18n>{p.handle ? 'π' : (p.name.match(/[A-Za-z0-9\u0600-\u06FF]/)?.[0] || '•').toUpperCase()}</span>
              <span className="ins-main">
                <strong><bdi dir={p.handle ? 'ltr' : undefined}>{placeName(p)}</bdi></strong>
                <small>{t(p.kind)}{p.mall && <> · <bdi>{p.mall}</bdi></>} · {tf(owed ? '{n} deals' : '{n} purchases', { n: p.groups.length })}</small>
                {owed && (
                  <small className="ins-w">{p.wallet ? <span dir="ltr" data-no-i18n>{`${p.wallet.slice(0, 6)}…${p.wallet.slice(-6)}`}</span> : t('Wallet not recorded')}</small>
                )}
                <Progress done={s.settled} total={s.total} />
                <small>{s.next ? `${t(owed ? 'Next payment to you' : 'Your next payment')}: ${date(s.next.dueDate)}` : t('Completed')}{s.late > 0 && <em className="late"> · {tf('{n} overdue', { n: s.late })}</em>}</small>
              </span>
              <span className="ins-amt">
                <b dir="ltr" data-no-i18n>{fmtPi(s.remaining)} Pi</b>
                <small>{t(owed ? 'to receive' : 'left')}</small>
              </span>
              <Chevron />
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <PageChrome>
      <main id="main" className="page ins">
        <div className="wrap wrap-narrow">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              {t('Installments in Pi only')}
            </span>
            <h1>{t('My installments')}</h1>
            <p>{t('Everything you owe and everything owed to you, in one place. Tap a name to see its purchases, then tap a purchase to see every installment and receipt.')}</p>
          </div>

          {user === undefined && <div className="ins-loading" aria-busy="true">{t('Loading…')}</div>}

          {user === null && (
            <div className="ins-empty">
              <span className="ins-empty-ic" aria-hidden="true">π</span>
              <strong>{t('Sign in to see your installments')}</strong>
              <p>{t('Your installments are private. Sign in with your Pi account and they appear here.')}</p>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void signIn()}>
                {busy ? t('Signing in…') : t('Sign in with Pi')}
              </button>
            </div>
          )}

          {user && (
            <>
              <div className="ins-tabs" role="tablist" aria-label={t('My installments')}>
                <button type="button" role="tab" aria-selected={!owed} className={!owed ? 'on' : ''} onClick={() => go({ view: 'owe' })}>
                  <strong>{t('I owe')}</strong>
                  <small>{t('Installments I pay')}</small>
                </button>
                <button type="button" role="tab" aria-selected={owed} className={owed ? 'on' : ''} onClick={() => go({ view: 'owed' })}>
                  <strong>{t('Owed to me')}</strong>
                  <small>{t('Installments I receive')}</small>
                </button>
              </div>

              {groups === null ? (
                <div className="ins-loading" aria-busy="true">{t('Loading…')}</div>
              ) : (
                <>
                  {crumbs}
                  {(place || plan) && (
                    <button type="button" className="ins-back" onClick={() => go(plan && place ? { view, place: place.key } : { view })}>
                      <Chevron />
                      {t('Back')}
                    </button>
                  )}
                  {mine.length > 0 && !failed && summary}
                  {mine.length > 0 && !plan && !failed && (
                    <div className="ins-tools">
                      {!place && <label htmlFor="installments-search" className="sr-only">{t(owed ? 'Search by Pi username or wallet' : 'Search by store, mall or product')}</label>}
                      {!place && (
                        <input
                          type="search" id="installments-search"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder={t(owed ? 'Search by Pi username or wallet' : 'Search by store, mall or product')}
                          aria-label={t(owed ? 'Search by Pi username or wallet' : 'Search by store, mall or product')}
                        />
                      )}
                      <div className="ins-filter" role="group" aria-label={t('Filter')}>
                        {(['all', 'due', 'paid'] as Filter[]).map((f) => (
                          <button type="button" key={f} className={filter === f ? 'on' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                            {t(f === 'all' ? 'All' : f === 'due' ? 'Still open' : 'Completed')}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {!place && mine.length > 0 && !failed && (
                    <h2 className="ins-h">{t(owed ? 'People who owe you' : 'Where you owe')}</h2>
                  )}
                  {body()}
                </>
              )}
            </>
          )}
        </div>
      </main>
    </PageChrome>
  );
}
