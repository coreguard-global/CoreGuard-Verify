/* My installments — one place for every installment a Pioneer owes and
 * every installment a Pioneer is owed, across merchant BNPL plans, direct
 * deals, store plans and sanads.
 *
 * Read-only by design: it lists what GET /api/bnpl/mine returns and links
 * each due installment to the existing checkout (/app?invoice=…). It never
 * creates, changes or settles a payment, and the approximate USD figures
 * are a display convenience that changes no amount owed.
 */

import { BuyerCase } from '../components/BuyerCase';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { evidenceState } from '../lib/trust-plan';
import { PriceSourceCard, type PriceInfo } from '../components/TrustContract';
import '../components/trust.css';
import { PiCoin } from '../components/bits';
import { PageChrome } from '../components/Layout';
import { api, copyText, toast } from '../lib/api';
import { currentLang, onLangChange, t, tf } from '../lib/i18n';
import { loadConfig, piBridgeLikely, signInWithPi, startOAuthSignIn } from '../lib/session';
import './installments.css';
import { statementCsv, calendarFile, deliverInstallmentFile, type FileRow } from '../lib/installment-files';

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
  paymentId?: string | null;
  txid?: string | null;
  evidenceVerdict?: string | null;
  refunds?: Array<{id: string; amountPi: string; status: string; receiptId: string | null; createdAt: string | null; settledAt: string | null}>;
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
const isSettled = (i: Inst): boolean => (i.status === 'paid' || i.status === 'covered') && !!i.receiptId;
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
  const [priceInfo, setPriceInfo] = useState<PriceInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [nav, setNav] = useState(readUrl);
  const [query, setQuery] = useState('');
  const [alerts, setAlerts] = useState<{ enabled: boolean; leadHours: number }>({ enabled: false, leadHours: 24 });
  const [consentRead, setConsentRead] = useState(false);
  const [previewText, setPreviewText] = useState('');
  const [cases, setCases] = useState<{refunds:any[];disputes:any[]}>({refunds:[],disputes:[]});
  const [transfers, setTransfers] = useState<any[]>([]);
  const loadCases = () => { api<{refunds:any[];disputes:any[]}>('/api/buyer/cases').then(setCases).catch(()=>{}); api<{transfers:any[]}>('/api/transfers/mine').then(r=>setTransfers(r.transfers)).catch(()=>{}); };
  useEffect(()=>{ if(user)loadCases(); },[user]);
  const [alertBusy, setAlertBusy] = useState(false);
  const [alertFailed, setAlertFailed] = useState(false);
  const [alertLoaded, setAlertLoaded] = useState(false);
  const [network, setNetwork] = useState('');
  const [deliveryReady, setDeliveryReady] = useState(false);
  const [schedulerReady, setSchedulerReady] = useState(false);
  const [delivery, setDelivery] = useState<{ status: string; plannedAt: string }[]>([]);
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => { let alive = true; api<PriceInfo>('/api/bnpl/price').then(p => { if (alive) setPriceInfo(p); }).catch(() => {}); return () => { alive = false; }; }, []);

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

  const loadAlerts = useCallback(() => {
    setAlertFailed(false);
    api<{ consent: { enabled: boolean; leadHours?: number } | null; network: string; deliveryReady: boolean; schedulerConfigured: boolean; delivery?: { status: string; plannedAt: string }[] }>('/api/bnpl/notifications/mine')
      .then((res) => { setAlerts({ enabled: !!res.consent?.enabled, leadHours: res.consent?.leadHours || 24 }); setNetwork(res.network); setDeliveryReady(res.deliveryReady); setSchedulerReady(res.schedulerConfigured); setDelivery(res.delivery || []); setAlertLoaded(true); })
      .catch(() => { setAlertFailed(true); setAlertLoaded(false); });
  }, []);
  useEffect(() => { if (user) loadAlerts(); else { setAlertLoaded(false); setAlerts({ enabled:false, leadHours:24 }); setDelivery([]); } }, [user, loadAlerts]);
  const saveAlerts = async (enabled: boolean, leadHours = alerts.leadHours) => {
    setAlertBusy(true);
    try {
      if (enabled) {
        const cfg = await loadConfig();
        if (!piBridgeLikely()) { toast(t('Open this app in Pi Browser to allow Pi notifications.'), 'error'); return; }
        const verified = await signInWithPi({ cfg, scopes: ['username', 'payments', 'wallet_address', 'in_app_notifications'] });
        if (verified.username.replace(/^@/, '').toLowerCase() !== String(user).replace(/^@/, '').toLowerCase()) { setUser(verified.username); window.dispatchEvent(new Event('cg-auth-changed')); return; }
      }
      await api('/api/bnpl/notifications/opt-in', { method:'POST', body: { enabled, leadHours, language:lang, consentExplained:consentRead } });
      setAlerts({ enabled, leadHours });
      toast(t(enabled ? 'Pi reminder preference saved' : 'Pi reminders turned off'), 'ok');
      // Saving a preference never sends anything; the test is a separate action.
      loadAlerts();
    } catch { toast(t('Could not save reminder preferences. Try again.'), 'error'); }
    finally { setAlertBusy(false); }
  };
  const rehearseAlerts = async (send = false) => {
    setAlertBusy(true);
    try {
      if(send){
        if(!consentRead || !piBridgeLikely()) { toast(t('Open this app in Pi Browser to allow Pi notifications.'),'error'); return; }
        const cfg=await loadConfig();
        const verified=await signInWithPi({cfg,scopes:['username','payments','wallet_address','in_app_notifications']});
        if(verified.username.replace(/^@/,'').toLowerCase()!==String(user).replace(/^@/,'').toLowerCase()) { setUser(verified.username);return; }
      }
      const res=await api<{simulation?:boolean;sent?:number;test?:{status:string}}>('/api/bnpl/notifications/'+(send?'test':'preview'),{method:'POST',body:{language:lang,leadHours:alerts.leadHours,consentExplained:consentRead}});
      setPreviewText(res.simulation ? 'Rehearsal complete. No notification was sent and no consent was saved.' : res.test?.status==='SENT' ? 'Pi confirmed the test. Check your Pi notification center; automatic reminders are still off until activation.' : 'Test delivery is not confirmed. Do not enable automatic reminders yet.');
      loadAlerts();
    } catch { setPreviewText('Test delivery is not confirmed. Do not enable automatic reminders yet.'); }
    finally {setAlertBusy(false);}
  };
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
    if (!user) return;
    const refresh = () => { if (document.visibilityState === 'visible') { load(); loadAlerts(); } };
    window.addEventListener('focus', refresh); document.addEventListener('visibilitychange', refresh);
    return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [user, load, loadAlerts]);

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
    return d.toLocaleDateString(lang === 'ar' ? 'ar-EG' : lang === 'en' ? 'en-GB' : lang, { day: 'numeric', month: 'short', year: 'numeric' });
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
      <PriceSourceCard price={priceInfo} />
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

  const fileRows: FileRow[] = scope.flatMap((g) => g.installments.map((i) => ({ ...i, product: planName(g), party: g.counterpartyUsername || g.merchantId || g.mallId || t('Not recorded'), wallet: g.counterpartyWallet || '', status:isLate(i) ? 'overdue' : i.status, direction:g.direction })));
  const upcoming = fileRows.filter((i) => !isSettled(i) && i.dueDate && Date.parse(i.dueDate) > Date.now());
  const near = scope.flatMap((g) => g.installments.map((i) => ({ ...i, product:planName(g) }))).filter((i) => !isSettled(i) && i.dueDate && Date.parse(i.dueDate) <= Date.now()+alerts.leadHours*3600000);
  const exportCsv = () => {
    const labels = ['Product name','Counterparty','Pi wallet (public address)','Direction','Plan ID','Installment number','Amount (Pi)','Due date','Status','Paid on','Invoice ID','Receipt ID'].map(t);
    const rows = [[t('Statement for'), user || ''], [t('Network'),network], [t('Generated at'),new Date().toISOString()], [t('Total (Pi)'),String(sums.total)], [t('Paid (Pi)'),String(sums.settled)], [t('Remaining (Pi)'),String(sums.remaining)], [t('Next 30 days (Pi)'),String(sums.next30)], [t('This file includes all installments in the selected tab, person or purchase. Search filters do not change the statement.')]];
    void deliverInstallmentFile(statementCsv(fileRows.map((r) => ({ ...r, direction:t(r.direction === 'OWED' ? 'Owed to me' : 'I owe') })),labels,(state) => t(state === 'paid' || state === 'covered' ? 'Paid' : state === 'cancelled' ? 'Cancelled' : state === 'overdue' ? 'Overdue' : 'Upcoming'),rows),'text/csv;charset=utf-8',`CoreGuard-installments-${network}-${view}-${new Date().toISOString().slice(0,10)}.csv`).catch(() => toast(t('Could not download the file. Try again.'),'error'));
  };
  const exportCalendar = () => {
    void deliverInstallmentFile(calendarFile(fileRows,alerts.leadHours,lang,network),'text/calendar;charset=utf-8',`CoreGuard-installments-${network}-${view}.ics`).catch(() => toast(t('Could not download the file. Try again.'),'error'));
  };
  const reminderTools = (
    <section className="ins-card ins-reminders" aria-label={t('Reminders and statement')}>
      <header className="ins-card-hd"><div><span className="ins-kind">{t('Stay ahead of your installments')}</span><h2>{t('Reminders and statement')}</h2><p>{t('Save your statement, add dates to your phone calendar, and choose Pi reminders. None of these actions makes a payment.')}</p></div></header>
      {near.length > 0 && <div className="ins-alert" role="status"><strong>{tf('{n} installments need your attention', { n:near.length })}</strong><ul>{near.slice(0,3).map((i) => <li key={`${i.source}:${i.refId}:${i.seq}`}><bdi>{i.product}</bdi> · <bdi>{fmtPi(i.amountPi)} Pi</bdi> · {date(i.dueDate)}</li>)}</ul><p>{t('Open the purchase below for its current amount, due date and payment receipt.')}</p></div>}
      <div className="ins-export"><button type="button" className="btn btn-ghost" disabled={!fileRows.length || failed || !network} onClick={exportCsv}>{t('Download statement (CSV)')}</button><button type="button" className="btn btn-ghost" disabled={!upcoming.length || failed || !network} onClick={exportCalendar}>{t('Add dates to my calendar')}</button><button type="button" className="btn btn-ghost" onClick={() => { load(); loadAlerts(); }}>{t('Refresh installments')}</button></div>
      <p className="ins-note">{t('The statement includes all installments in this tab, person or purchase, with exact Pi amounts and receipt IDs. Search filters do not change it.')}</p>
      <p className="ins-note">{t('With your permission, Pi reminders include the purchase name, Pi amount and due date. You may receive one advance reminder, one due reminder and one overdue reminder per installment. They never pay or add a late fee. Turn them off here at any time; Pi permission is separate.')}</p>
      <label className="ins-note"><input type="checkbox" checked={consentRead} onChange={e=>setConsentRead(e.target.checked)} /> {t('I have read and agree to these reminder permissions.')}</label>
      <div className="ins-export"><button className="btn btn-ghost" type="button" disabled={alertBusy||!alertLoaded} onClick={()=>void rehearseAlerts()}>{t('Rehearse without sending')}</button><button className="btn btn-ghost" type="button" disabled={alertBusy||!consentRead||!alertLoaded} onClick={()=>void rehearseAlerts(true)}>{t('Send one Pi test notification')}</button></div>
      {previewText && <p role="status" className="ins-note">{t(previewText)}</p>}
      <div className="ins-reminder-settings"><div className="field"><label htmlFor="reminder-lead">{t('Remind me before the due date')}</label><select id="reminder-lead" value={alerts.leadHours} disabled={alertBusy} onChange={(e) => setAlerts((a) => ({ ...a,leadHours:Number(e.target.value) }))}>{[14,24,48,72].map((h) => <option key={h} value={h}>{tf('{n} hours before', { n:h })}</option>)}</select></div><button type="button" className="btn btn-primary" disabled={alertBusy || !alertLoaded || !consentRead} onClick={() => void saveAlerts(true, alerts.leadHours)}>{alertBusy ? t('Saving…') : t(alerts.enabled ? 'Save Pi reminder settings' : 'Enable Pi reminders')}</button>{alerts.enabled && <button type="button" className="btn btn-ghost" disabled={alertBusy} onClick={() => void saveAlerts(false)}>{t('Turn off Pi reminders')}</button>}</div>
      {alertFailed && <p className="ins-note" role="alert">{t('We could not load reminder preferences. Refresh to try again.')}</p>}
      <p className="ins-note">{t('Import the calendar file into your phone calendar and allow its reminders. It is a snapshot: re-export after a payment or date change, replacing the old calendar entries.')}</p>
      <p className="ins-note">{t(alerts.enabled ? 'Pi reminders are enabled for your account.' : 'Pi reminders are off. You choose whether to allow them in Pi Browser.')}{' '}{t(deliveryReady && schedulerReady ? 'Pi sending is available. Delivery depends on the scheduled service and your Pi permissions.' : 'Automatic Pi delivery still needs the scheduled service configured on this deployment. A saved preference is not a delivery confirmation.')}</p>
      {delivery.length > 0 && <p className="ins-note">{t('Latest Pi delivery status')}: {t(delivery[0].status === 'SENT' ? 'Confirmed by Pi' : delivery[0].status === 'SENDING' || delivery[0].status === 'FAILED' ? 'Delivery not confirmed' : 'Not delivered')}</p>}
    </section>
  );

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
          <div className="ins-passport" aria-label={t('Repayment passport')}>
            <div><b>{s.settledCount}</b><span>{t('Recorded paid with receipts')}</span></div>
            <div><b>{s.late}</b><span>{t('Overdue')}</span></div>
            <div><b>{plan.installments.filter(i => evidenceState(i) === 'NOT_VERIFIED').length}</b><span>{t('Not verified')}</span></div>
            <div><b>{plan.installments.flatMap(i => i.refunds || []).filter(r => r.status === 'SETTLED').length}</b><span>{t('Settled refunds')}</span></div>
          </div>
          <p className="tc-fine">{t('This passport summarizes recorded data, not a guarantee or independent verification.')}</p>
          <button className="btn btn-ghost mt-14" type="button" onClick={() => copyText([t('Repayment passport'), planName(plan), ...plan.installments.map(i => `${i.seq}: ${fmtPi(i.amountPi)} Pi · ${date(i.dueDate)} · ${t(evidenceState(i))} · ${i.receiptId || t('Not recorded')}`), 'UNKNOWN never success.'].join('\n'))}>{t('Copy repayment passport')}</button>
          <ol className="ins-list">
            {plan.installments.map((i, idx) => {
              const settled = isSettled(i);
              const late = isLate(i);
              const firstOpen = !settled && plan.installments.findIndex((x) => !isSettled(x)) === idx;
              return (
                <li key={`${i.seq}-${idx}`} className={`has-trail ${settled ? 'paid' : late ? 'late' : ''}`}>
                  <span className="ins-seq" data-no-i18n>{i.seq}</span>
                  <span className="ins-main">
                    <strong dir="ltr" data-no-i18n>{fmtPi(i.amountPi)} Pi</strong>
                    <small>{settled ? i.paidAt ? `${t('Paid on')} ${date(i.paidAt)}` : t('Paid') : `${t(late ? 'Was due on' : 'Due on')} ${date(i.dueDate)}`}</small>
                  </span>
                  <span className="ins-act">
                    <span className={`pill ${settled ? 'pill-allow' : late ? 'pill-block' : 'pill-unknown'}`}>{t(settled ? 'Recorded paid' : evidenceState(i) === 'NOT_VERIFIED' ? 'Not verified' : late ? 'Overdue' : 'Upcoming')}</span>
                    {settled && i.receiptId && (
                      <a className="btn btn-ghost btn-sm" href={`/verify?id=${encodeURIComponent(i.receiptId)}`}>{t('Receipt')}</a>
                    )}
                    {!settled && !owed && i.invoiceId && (
                      <a className={`btn btn-sm ${firstOpen ? 'btn-primary' : 'btn-ghost'}`} href={`/app?invoice=${encodeURIComponent(i.invoiceId)}`}>{t('Pay with Pi')}</a>
                    )}
                  </span>
                  {settled && !owed && i.paymentId && <BuyerCase paymentId={i.paymentId} amountPi={i.amountPi} onSaved={()=>{load();loadCases();}} />}
                  {!owed && i.paymentId && [...cases.disputes.filter(d=>d.paymentId===i.paymentId),...cases.refunds.filter(r=>r.paymentId===i.paymentId)].map(c=><p key={c.id} className="ins-note">{t('Request status')}: {t(c.status)} · <bdi>{c.id}</bdi>{c.resolution && <> · {t(c.resolution.outcome)} · {c.resolution.note}</>}</p>)}
                  {i.paymentId && transfers.filter(x=>x.paymentId===i.paymentId).map(x=><p key={x.id} className="ins-note">{t('Pi transfer status')}: {t(x.status)} · <bdi>{x.amountPi} Pi</bdi>{x.txid && <> · <bdi>{x.txid}</bdi></>}</p>)}
                  <details className="ev-trail">
                    <summary>{t('Payment evidence trail')}</summary>
                    <ol className="ev-trail">
                      <li><i /><div><strong>{t('Scheduled')}</strong><span>{date(i.dueDate)} · <bdi>{fmtPi(i.amountPi)} Pi</bdi></span></div></li>
                      <li><i /><div><strong>{t('Payment requested')}</strong><span>{i.invoiceId ? <bdi dir="ltr">{i.invoiceId}</bdi> : t('Not recorded')}</span></div></li>
                      <li><i /><div><strong>{t('Payment submitted')}</strong><span>{i.paymentId ? <bdi dir="ltr">{i.paymentId}</bdi> : t('Not recorded')} · {i.txid ? <bdi dir="ltr">{i.txid}</bdi> : t('Transaction not recorded')}</span></div></li>
                      <li className="hold"><i /><div><strong>{t(settled ? 'Recorded paid — verify the receipt' : 'Not independently verified')}</strong><span>{i.paidAt ? date(i.paidAt) : t('Payment time not recorded')}</span><p>{t('UNKNOWN never success. A receipt identifier alone is not a verification result.')}</p>{i.receiptId && <a href={`/verify?id=${encodeURIComponent(i.receiptId)}`}>{t('Verify a receipt')}</a>}</div></li>
                      {(i.refunds || []).map(r => <li key={r.id}><i /><div><strong>{t('Refund')} · <bdi>{r.amountPi} Pi</bdi></strong><span>{t(r.status)} · {r.settledAt ? date(r.settledAt) : t('Transfer not confirmed')}</span>{r.receiptId && <a href={`/verify?id=${encodeURIComponent(r.receiptId)}`}>{t('Refund receipt')}</a>}</div></li>)}
                    </ol>
                  </details>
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
          <span className="ins-empty-ic" aria-hidden="true"><PiCoin size={28} /></span>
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
              <span className="ins-ic ins-avatar" aria-hidden="true" data-no-i18n>{p.handle ? <PiCoin size={22} /> : (p.name.match(/[A-Za-z0-9\u0600-\u06FF]/)?.[0] || '•').toUpperCase()}</span>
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
            <p className="trust-rule">{t('UNKNOWN never success. A receipt identifier alone is not a verification result.')}</p>
            <p>{t('Everything you owe and everything owed to you, in one place. Tap a name to see its purchases, then tap a purchase to see every installment and receipt.')}</p>
          </div>

          {user === undefined && <div className="ins-loading" aria-busy="true">{t('Loading…')}</div>}

          {user === null && (
            <div className="ins-empty">
              <span className="ins-empty-ic" aria-hidden="true"><PiCoin size={28} /></span>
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
                  {!failed && reminderTools}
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
