/* Merchant hub: public price book, owner-only ledger, badge snippet. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageChrome, ModeChip } from '../components/Layout';
import { StepHead } from '../components/Experience';
import { CollarBreakdown, Pill, collarPayloadFromEntry } from '../components/bits';
import { api, copyText, fmtPi, shortId, timeAgo, toast, ApiError } from '../lib/api';
import { tf } from '../lib/i18n';
import { initPiForMode, loadConfig, piBridgeLikely, signInWithPi } from '../lib/session';
import type { Invoice, PublicConfig, SessionUser } from '../lib/types';

const BADGE_INVOICE = 'inv_checkout_50';

interface MerchantIdentity {
  isOwner?: boolean;
  owner?: { username: string } | null;
  claimable?: boolean;
  claimPolicy?: string;
  [key: string]: unknown;
}

interface Summary {
  payments: Array<Record<string, unknown>>;
  events: Array<{ type: string; at: string }>;
  totals: { paidPi: number; paid: number; blocked: number; unknown: number };
}

interface CollarEntry {
  seq: number;
  receiptId?: string | null;
  [key: string]: unknown;
}

interface SettlementInstruction {
  instructionId: string;
  facilityId: string;
  model?: string;
  payoutAsset?: string;
  executionStatus?: string;
  collar?: {
    entries?: CollarEntry[];
    totals?: { tranchesSettled?: number; sellerPayoutUsd?: string; reserveTopUpUsd?: string; reserveCreditUsd?: string; residualUsd?: string };
  };
  [key: string]: unknown;
}

interface PlatformRevenue {
  feePercent: number;
  sanadIssueFeePi: number;
  reservePercent?: number;
  reservePi?: number;
  accruedPi: number;
  settledPi: number;
  byKind: Record<string, { accruedPi: number; settledPi: number; count: number }>;
}

type BadgeState = 'verified' | 'unverified' | 'unavailable' | 'loading';

function badgeWording(state: BadgeState, payments: number | null): string {
  if (state === 'verified') {
    if (payments === 1) return tf('Rendered from 1 settled receipt on {invoice}.', { invoice: BADGE_INVOICE });
    if (payments && payments > 1) return tf('Rendered from {n} settled receipts on {invoice}.', { n: payments, invoice: BADGE_INVOICE });
    return tf('Rendered from settled receipts on {invoice}.', { invoice: BADGE_INVOICE });
  }
  if (state === 'unverified') {
    return tf(
      'Withheld: no settled receipt exists yet for {invoice}, so the badge renders nothing. Pay that invoice from Pay & Verify to turn it on.',
      { invoice: BADGE_INVOICE },
    );
  }
  if (state === 'unavailable') {
    return 'The badge preview could not load here, so nothing is drawn. The snippet below still works in a storefront that can reach this system.';
  }
  return 'Loading the badge preview…';
}

export default function MerchantPage() {
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [session, setSession] = useState<SessionUser | null>(null);
  const [identity, setIdentity] = useState<MerchantIdentity | null>(null);
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [bookError, setBookError] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [settlements, setSettlements] = useState<SettlementInstruction[]>([]);
  const [spProfile, setSpProfile] = useState<Record<string, unknown> | null>(null);
  const [spMerchantId, setSpMerchantId] = useState('');
  const [spMallId, setSpMallId] = useState('');
  const [spWallet, setSpWallet] = useState('');
  const [spModel, setSpModel] = useState<'PLATFORM_FUNDED' | 'MERCHANT_FUNDED'>('PLATFORM_FUNDED');
  const [spBusy, setSpBusy] = useState(false);
  const [pool, setPool] = useState<Record<string, unknown> | null>(null);
  const [poolAmount, setPoolAmount] = useState('');
  const [revenue, setRevenue] = useState<PlatformRevenue | null>(null);
  const [settleUsername, setSettleUsername] = useState('');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [notifUid, setNotifUid] = useState('');
  const [notifSubroute, setNotifSubroute] = useState('/sanad');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [badge, setBadge] = useState<{ state: BadgeState; payments: number | null }>({ state: 'loading', payments: null });

  const badgeMountRef = useRef<HTMLDivElement | null>(null);
  const cfgRef = useRef<PublicConfig | null>(null);
  const sessionRef = useRef<SessionUser | null>(null);
  const owner = Boolean(identity?.isOwner);

  const snippet = `<div id="cg-badge"></div>\n<script src="${location.origin}/embed-badge.js" data-invoice="${BADGE_INVOICE}" data-target="cg-badge"><\/script>`;

  const refreshIdentity = useCallback(async () => {
    try {
      setIdentity(await api<MerchantIdentity>('/api/merchant'));
    } catch {
      setIdentity(null);
    }
  }, []);

  const loadBook = useCallback(async () => {
    try {
      const { invoices: rows } = await api<{ invoices: Invoice[] }>('/api/invoices');
      setInvoices(rows);
      setBookError(null);
    } catch (err) {
      setBookError(err instanceof Error ? err.message : 'Could not load the price book');
    }
  }, []);

  const loadSummary = useCallback(async () => {
    if (!owner) return;
    try {
      setSummary(await api<Summary>('/api/merchant/summary'));
    } catch (err) {
      // The session expired or the store changed hands: re-read the identity
      // so the ledger disappears instead of showing a stale copy.
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        if (err.status === 401) {
          sessionRef.current = null;
          setSession(null);
        }
        await refreshIdentity();
      }
    }
  }, [owner, refreshIdentity]);

  const loadPool = useCallback(async () => {
    try {
      setPool(await api<Record<string, unknown>>('/api/bnpl/funding-pool'));
    } catch {
      setPool(null);
    }
  }, []);

  const contributePool = useCallback(async () => {
    const amount = poolAmount.trim();
    if (!amount || Number(amount) <= 0) {
      toast('Enter a positive USD-value amount to credit the pool', 'error');
      return;
    }
    try {
      const res = await api<{ balanceUsd?: string }>('/api/bnpl/funding-pool/contribute', { method: 'POST', body: { amountUsd: amount } });
      setPoolAmount('');
      toast(`Pool credited — balance ${res.balanceUsd || ''} USD value`, 'ok');
      await loadPool();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not credit the pool', 'error');
    }
  }, [poolAmount, loadPool]);

  const loadSettlements = useCallback(async () => {
    if (!sessionRef.current) {
      setSettlements([]);
      return;
    }
    void loadPool();
    try {
      const res = await api<{ instructions?: SettlementInstruction[]; profiles?: Array<Record<string, unknown>> }>('/api/partners/settlement-profile/mine');
      setSettlements(Array.isArray(res.instructions) ? res.instructions : []);
      const mine = (res.profiles || [])[0] || null;
      setSpProfile(mine);
      if (mine) {
        setSpMerchantId(String(mine.merchantId || ''));
        setSpMallId(String(mine.mallId || ''));
        const payout = (mine.payout || {}) as Record<string, unknown>;
        setSpWallet(String(payout.destination || ''));
        if (mine.model === 'MERCHANT_FUNDED' || mine.model === 'PLATFORM_FUNDED') setSpModel(mine.model);
      }
    } catch {
      // No settlement profile for this account is not an error: the card stays hidden.
      setSettlements([]);
    }
  }, []);

  const saveSettlementSetup = useCallback(async () => {
    const merchantId = spMerchantId.trim();
    const wallet = spWallet.trim();
    if (!merchantId) {
      toast('Enter your store ID first (e.g. my-store)', 'error');
      return;
    }
    if (!/^G[A-Z2-7]{55}$/.test(wallet)) {
      toast('Enter a valid Pi wallet address (G…, 56 chars) — settlements arrive there in Pi only', 'error');
      return;
    }
    setSpBusy(true);
    try {
      const res = await api<{ profile?: Record<string, unknown> }>('/api/partners/settlement-profile', {
        method: 'POST',
        body: {
          merchantId,
          mallId: spMallId.trim() || undefined,
          model: spModel,
          payoutAsset: 'PI',
          payoutDestination: wallet,
          confirmWalletRotation: true,
        },
      });
      setSpProfile(res.profile || null);
      toast('Store setup saved — add the BNPL card snippet below to your website or app', 'ok');
      await loadSettlements();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save store setup', 'error');
    } finally {
      setSpBusy(false);
    }
  }, [spMerchantId, spMallId, spWallet, spModel, loadSettlements]);

  const signIn = useCallback(async (): Promise<SessionUser | null> => {
    setSigningIn(true);
    try {
      // Live mode sends only a real Pi access token (verified system-side
      // against GET /v2/me); no bridge means a clear error, never a fake token.
      const u = await signInWithPi({ cfg: cfgRef.current, scopes: ['username', 'payments', 'in_app_notifications'], sandboxToken: 'sandbox.merchant' });
      sessionRef.current = u;
      setSession(u);
      await refreshIdentity();
      await loadSettlements();
      toast(`Signed in as ${u.username}`, 'ok');
      return u;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Sign-in failed', 'error');
      return null;
    } finally {
      setSigningIn(false);
    }
  }, [refreshIdentity, loadSettlements]);

  const signOut = useCallback(async () => {
    await api('/api/session', { method: 'DELETE' }).catch(() => {});
    sessionRef.current = null;
    setSession(null);
    setSummary(null);
    setSettlements([]);
    await refreshIdentity();
    toast('Signed out — the price book stays public to read', 'ok');
  }, [refreshIdentity]);

  const claim = useCallback(async () => {
    try {
      await api('/api/merchant/claim', { method: 'POST' });
      toast('Store claimed — the ledger is yours', 'ok');
      await refreshIdentity();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Claim failed', 'error');
      // 409: someone claimed it between the button appearing and the click.
      if (err instanceof ApiError && err.status === 409) await refreshIdentity();
    }
  }, [refreshIdentity]);

  const createInvoice = useCallback(async () => {
    if (!sessionRef.current) {
      toast('Sign in with Pi first — a published price is a signed statement', 'error');
      return;
    }
    if (!owner) {
      toast(
        identity?.owner
          ? `Only ${identity.owner.username} can publish to this store`
          : 'This store has no owner configured — the operator must set one before anything can be published',
        'error',
      );
      return;
    }
    const amountPi = Number(amount);
    if (!label.trim() || !Number.isFinite(amountPi) || amountPi <= 0) {
      toast('Label and a positive amount are required', 'error');
      return;
    }
    try {
      await api('/api/invoices', { method: 'POST', body: { label: label.trim(), amountPi } });
      setLabel('');
      setAmount('');
      toast('Invoice published to the price book', 'ok');
      await Promise.all([loadBook(), loadSummary()]);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Publish failed', 'error');
    }
  }, [amount, identity, label, loadBook, loadSummary, owner]);

  /* Boot: config, public book, session restore / immediate Pi sign-in. */
  useEffect(() => {
    let alive = true;
    void (async () => {
      const loaded = await loadConfig();
      if (!alive) return;
      cfgRef.current = loaded;
      setCfg(loaded);
      initPiForMode(loaded);
      await loadBook();
      try {
        const me = await api<{ user: SessionUser | null }>('/api/me');
        if (me.user) {
          sessionRef.current = me.user;
          setSession(me.user);
        } else if (piBridgeLikely()) {
          // Inside Pi Browser / Pi Sandbox: real Pi authentication starts immediately.
          await signIn();
        }
      } catch {
        /* signed-out state stands */
      }
      await refreshIdentity();
      await loadSettlements();
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Owner ledger: load now and poll, exactly like the vanilla hub. */
  useEffect(() => {
    if (!owner) return;
    void loadSummary();
    void api<PlatformRevenue>('/api/platform/revenue')
      .then(setRevenue)
      .catch(() => setRevenue(null));
    const t = window.setInterval(() => void loadSummary(), 15000);
    return () => window.clearInterval(t);
  }, [owner, loadSummary]);

  const sendNotification = useCallback(async () => {
    if (!notifTitle.trim() || !notifBody.trim() || !notifUid.trim()) {
      return toast('Title, body and recipient uid are required', 'error');
    }
    try {
      await api('/api/notifications', {
        method: 'POST',
        body: { notifications: [{ title: notifTitle.trim(), body: notifBody.trim(), user_uid: notifUid.trim(), subroute: notifSubroute.trim() || '/sanad' }] },
      });
      toast('Notification sent through Pi', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Notification failed', 'error');
    }
  }, [notifTitle, notifBody, notifUid, notifSubroute]);

  const settleFees = useCallback(async () => {
    const username = settleUsername.trim();
    if (!username) return toast('Write the Pioneer whose fees to settle', 'error');
    try {
      const res = await api<{ invoiceId: string; totalPi: number; count: number }>('/api/platform/settle', {
        method: 'POST',
        body: { username },
      });
      toast(`Settlement invoice created: ${fmtPi(res.totalPi)} across ${res.count} fee(s) — send its pay link`, 'ok');
      copyText(`${location.origin}/app.html?invoice=${res.invoiceId}`);
      setSettleUsername('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Settlement failed', 'error');
    }
  }, [settleUsername]);

  /* Live badge preview using the same embed script merchants would ship. */
  useEffect(() => {
    const mount = badgeMountRef.current;
    if (!mount) return;
    const sync = () => {
      const state = mount.getAttribute('data-cg-badge');
      const payments = Number(mount.getAttribute('data-cg-payments'));
      if (state === 'verified' || state === 'unverified' || state === 'unavailable') {
        setBadge({ state, payments: Number.isFinite(payments) ? payments : null });
      }
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(mount, { attributes: true, attributeFilter: ['data-cg-badge', 'data-cg-payments'] });
    const s = document.createElement('script');
    s.src = '/embed-badge.js';
    s.dataset.invoice = BADGE_INVOICE;
    s.dataset.target = 'badge-mount';
    document.body.appendChild(s);
    return () => {
      observer.disconnect();
      s.remove();
    };
  }, []);

  const authNote = !session
    ? 'Reading the price book needs no account. The payment ledger and every price-book write belong to the store owner — sign in to check whether that is you.'
    : !identity
      ? 'Could not read the store identity — reload to check whether this account owns the store.'
      : owner
        ? `Owner session: ${session.username}. The ledger and price-book writes are enabled for this account, and only this account.`
        : identity?.owner
          ? `This store is owned by ${identity.owner.username}. The ledger and price-book writes are theirs; the price book stays readable by anyone.`
          : identity?.claimPolicy === 'sandbox-demo'
            ? 'This store has no owner yet. Claim it to unlock the ledger and price-book writes — the demo claim can only happen once.'
            : 'This store has no owner configured, so nobody can read the ledger or change prices yet. The operator sets the owner with PI_MERCHANT_UID or scripts/set-merchant.mjs — a visitor cannot claim it.';

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Merchant · <ModeChip prefix />
            </span>
            <h1>Your store in three simple steps.</h1>
            <p>
              Sign in, choose how you receive Pi, then add your first product. Your sales and receipts stay
              below, clearly recorded.
            </p>
          </div>

          <nav className="step-links" aria-label="Merchant setup steps">
            <a className="step-link" href="#merchant-step-1"><span className="step-link-num">1</span><span><strong>Sign in</strong><small>Your Pi account</small></span></a>
            <a className="step-link" href="#store-setup-card"><span className="step-link-num">2</span><span><strong>Set up Pi</strong><small>Wallet and installments</small></span></a>
            <a className="step-link" href="#pricebook-card"><span className="step-link-num">3</span><span><strong>Add a product</strong><small>Name and price</small></span></a>
          </nav>

          {owner && (
            <div className="grid grid-4 mb-14" id="kpi-grid">
              <div className="card card-tight">
                <div className="kpi">
                  <span className="label">Settled volume</span>
                  <span className="value" id="kpi-paidPi">
                    {summary ? (
                      <>
                        {summary.totals.paidPi}
                        <small>Pi</small>
                      </>
                    ) : (
                      <>
                        —<small>Pi</small>
                      </>
                    )}
                  </span>
                </div>
              </div>
              <div className="card card-tight">
                <div className="kpi">
                  <span className="label">Settled payments</span>
                  <span className="value" id="kpi-paid" style={{ color: 'var(--allow)' }}>
                    {summary?.totals.paid ?? '—'}
                  </span>
                </div>
              </div>
              <div className="card card-tight">
                <div className="kpi">
                  <span className="label">Refused attempts</span>
                  <span className="value" id="kpi-blocked" style={{ color: 'var(--block)' }}>
                    {summary?.totals.blocked ?? '—'}
                  </span>
                </div>
              </div>
              <div className="card card-tight">
                <div className="kpi">
                  <span className="label">Unproven</span>
                  <span className="value" id="kpi-unknown" style={{ color: 'var(--unknown)' }}>
                    {summary?.totals.unknown ?? '—'}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="split">
            <div className="stack">
              <section className="card step-card" id="merchant-step-1">
                <StepHead number={1} title="Sign in with Pi" icon="profile" />
                <p className="small muted">Your Pi account keeps your store, prices and sales private to you.</p>
                <div className="flex flex-wrap mt-14">
                  {!session && (
                    <button className="btn btn-primary" id="btn-merchant-signin" disabled={signingIn} onClick={() => void signIn()}>
                      {signingIn ? 'Connecting to Pi…' : 'Sign in with Pi'}
                    </button>
                  )}
                  {session && <span className="pill pill-orange">Signed in</span>}
                  {session && <button className="btn btn-ghost btn-sm" id="btn-merchant-signout" onClick={() => void signOut()}>Sign out</button>}
                  {identity?.claimable && <button className="btn btn-ghost btn-sm" id="btn-claim" onClick={() => void claim()}>Claim this store</button>}
                </div>
                <p className="tiny dim mt-8" id="merchant-auth-note">{authNote}</p>
              </section>

              <section className="card step-card" id="store-setup-card">
                <StepHead number={2} title="Set up how you receive Pi" icon="handcoin" />
                <p className="small muted">One-time setup. Choose your wallet and how you want installments to arrive.</p>
                {session ? (
                  <div className="stack-sm mt-14">
                    <label className="oc-field" htmlFor="sp-merchant">Store ID (your name in the mall/app)
                      <input id="sp-merchant" className="oc-input" dir="ltr" value={spMerchantId} onChange={(e) => setSpMerchantId(e.target.value)} placeholder="my-store" />
                    </label>
                    <label className="oc-field" htmlFor="sp-mall">Mall/app ID (optional — leave empty for your own store)
                      <input id="sp-mall" className="oc-input" dir="ltr" value={spMallId} onChange={(e) => setSpMallId(e.target.value)} placeholder="grand-mall" />
                    </label>
                    <label className="oc-field" htmlFor="sp-wallet">Your Pi wallet address (G…, where Pi settlements arrive)
                      <input id="sp-wallet" className="oc-input mono" dir="ltr" value={spWallet} onChange={(e) => setSpWallet(e.target.value)} placeholder="G…" />
                    </label>
                    <fieldset>
                      <legend className="small muted">How you want to be paid</legend>
                      <label className="tiny" htmlFor="sp-model-platform">
                        <input id="sp-model-platform" type="radio" name="sp-model" checked={spModel === 'PLATFORM_FUNDED'} onChange={() => setSpModel('PLATFORM_FUNDED')} />{' '}
                        Most money upfront — about 80% at sale, the rest as installments settle
                      </label>
                      <br />
                      <label className="tiny" htmlFor="sp-model-merchant">
                        <input id="sp-model-merchant" type="radio" name="sp-model" checked={spModel === 'MERCHANT_FUNDED'} onChange={() => setSpModel('MERCHANT_FUNDED')} />{' '}
                        Tranche by tranche — you receive each installment as your customer pays it
                      </label>
                    </fieldset>
                    <button type="button" className="btn btn-primary" disabled={spBusy} onClick={() => void saveSettlementSetup()}>
                      {spBusy ? 'Saving…' : 'Save store setup'}
                    </button>
                    {spProfile && (
                      <p className="tiny dim">
                        Saved for <span className="mono" dir="ltr">{String(spProfile.merchantId || '')}</span> ·{' '}
                        {String(spProfile.model || '')} · Pi wallet{' '}
                        <span className="mono" dir="ltr">{String(((spProfile.payout || {}) as Record<string, unknown>).destination || '')}</span>.{' '}
                        Add the BNPL card to your website or app —{' '}
                        <a href="/integrate">integration guide</a> · follow dues in{' '}
                        <a href="/installments">My installments</a>.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="step-locked">Sign in in step 1 to open your store setup.</div>
                )}
              </section>

              <section className="card step-card" id="pricebook-card">
                <StepHead number={3} title="Add a product or price" icon="tag" />
                <p className="small muted">Write what you are selling and its price in Pi. That is all you need.</p>
                <div className="grid grid-2">
                  <div className="field">
                    <label htmlFor="new-label">Product or service name</label>
                    <input id="new-label" type="text" placeholder="Example: Logo design" maxLength={120} value={label} onChange={(e) => setLabel(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="new-amount">Price in Pi</label>
                    <input id="new-amount" type="number" min="0.01" step="0.01" placeholder="5" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  </div>
                </div>
                <div className="flex flex-wrap mt-14">
                  <button className="btn btn-primary" id="btn-create" disabled={!owner} title={owner ? '' : 'Only the store owner can publish a price'} onClick={() => void createInvoice()}>
                    Publish product
                  </button>
                </div>
                <hr className="hr" />
                <div className="card-hd"><h3>Your products and prices</h3><span className="tiny dim">Saved by CoreGuard</span></div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Invoice</th>
                        <th>Amount</th>
                        <th className="col-id">Id</th>
                      </tr>
                    </thead>
                    <tbody id="invoice-rows">
                      {bookError ? (
                        <tr>
                          <td colSpan={3} className="dim small">
                            {bookError}
                          </td>
                        </tr>
                      ) : !invoices ? (
                        <tr>
                          <td colSpan={3} className="dim small">
                            loading…
                          </td>
                        </tr>
                      ) : !invoices.length ? (
                        <tr>
                          <td colSpan={3} className="dim small">
                            The price book is empty.
                          </td>
                        </tr>
                      ) : (
                        invoices.map((i) => (
                          <tr key={i.id}>
                            <td>
                              <strong>{i.label}</strong>
                              <br />
                              <span className="tiny dim">{i.memo || ''}</span>
                              <br />
                              <span className="tiny dim mono id-inline">{i.id}</span>
                            </td>
                            <td className="nowrap">
                              <strong>{fmtPi(i.amountPi)}</strong>
                              {i.settled ? (
                                <>
                                  <br />
                                  <span className="tiny dim">settled</span>
                                </>
                              ) : null}
                            </td>
                            <td className="mono col-id">{i.id}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {session && pool && (
                <section className="card" id="funding-pool-card">
                  <div className="card-hd">
                    <h3>Seller guarantee pool — 80% upfront</h3>
                    <span className="pill pill-orange">Pi only</span>
                  </div>
                  <p className="small muted">
                    {tf('With {m}, the pool pays you about 80% of each sale when the customer confirms, and the rest releases as installments settle — you never chase the customer. If a customer defaults, the published waterfall pays in order: guarantor stake → member lock → any remainder is reported openly, never hidden.', { m: tf('Most money upfront') })}
                  </p>
                  <p className="tiny dim mt-8">
                    {tf('Pool balance')} <span className="mono">{String(pool.balanceUsd || '0')}</span> {tf('USD value')} ·{' '}
                    {tf('open funded exposure')} <span className="mono">{String(pool.openExposureUsd || '0')}</span> · {tf('cap')}{' '}
                    <span className="mono">{String(pool.capUsd || '0')}</span>
                  </p>
                  <div className="flex mt-8" style={{ gap: 8, alignItems: 'end' }}>
                    <label className="oc-field" htmlFor="pool-amount">Credit the pool (USD value)
                      <input id="pool-amount" className="oc-input" dir="ltr" inputMode="decimal" value={poolAmount} onChange={(e) => setPoolAmount(e.target.value)} placeholder="1000" />
                    </label>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void contributePool()}>Credit pool</button>
                  </div>
                  {(pool.entries as Array<Record<string, unknown>> | undefined)?.slice(0, 5).map((e) => (
                    <p className="tiny dim mono" key={String(e.id)} dir="ltr">
                      {String(e.at || '').slice(0, 16)} {String(e.kind)} {String(e.amountUsd)} → {String(e.balanceAfterUsd)}
                    </p>
                  ))}
                </section>
              )}

              {settlements.length > 0 && (
                <section className="card" id="settlement-receipts-card">
                  <div className="card-hd">
                    <h3>Settlement receipts</h3>
                    <span className="tiny dim">sealed instructions</span>
                  </div>
                  <p className="small muted">
                    Each settled tranche shows the exchange rate used, the collar bounds and the reserve movement.
                    The instruction digest stays unchanged.
                  </p>
                  <div className="stack-sm mt-14">
                    {settlements.map((inst) => (
                      <div className="card card-tight" key={inst.instructionId}>
                        <div className="flex-between" style={{ gap: 10 }}>
                          <strong className="mono">{shortId(inst.instructionId, 16, 5)}</strong>
                          <span className="tiny dim">
                            {inst.model || '—'} · {inst.payoutAsset || '—'}
                          </span>
                        </div>
                        <p className="tiny dim mono">{inst.facilityId}</p>
                        {(inst.collar?.entries || []).length ? (
                          (inst.collar?.entries || []).map((entry) => (
                            <div className="receipt mt-8" key={entry.seq}>
                              <div>
                                <span className="k">tranche   </span>{' '}
                                <span className="v">
                                  #{entry.seq} · {entry.receiptId || '—'}
                                </span>
                              </div>
                              <CollarBreakdown payload={collarPayloadFromEntry(entry)} />
                            </div>
                          ))
                        ) : (
                          <p className="tiny dim">No settled tranche yet.</p>
                        )}
                        {inst.collar?.totals && (
                          <p className="tiny dim mt-8">
                            totals: {inst.collar.totals.tranchesSettled ?? 0} tranches · top-up{' '}
                            {inst.collar.totals.reserveTopUpUsd ?? '0'} USD · surplus{' '}
                            {inst.collar.totals.reserveCreditUsd ?? '0'} USD · seller{' '}
                            {inst.collar.totals.sellerPayoutUsd ?? '0'} USD
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {owner && (
                <section className="card" id="ledger-card">
                  <div className="card-hd">
                    <h3>Payment ledger</h3>
                    <span className="tiny dim mono">newest first</span>
                  </div>
                  <div className="table-wrap">
                    <table className="table table-ledger">
                      <thead>
                        <tr>
                          <th>Payment</th>
                          <th>Invoice</th>
                          <th>Amount</th>
                          <th>Verdict</th>
                          <th>Status</th>
                          <th>When</th>
                        </tr>
                      </thead>
                      <tbody id="payment-rows">
                        {!summary?.payments?.length ? (
                          <tr>
                            <td colSpan={6} className="dim small">
                              No payments yet. <a href="/app">Run one from Pay &amp; Verify →</a>
                            </td>
                          </tr>
                        ) : (
                          summary.payments.map((p, idx) => (
                            <tr key={String(p.id || idx)}>
                              <td className="mono">{shortId(p.id as string, 12, 5)}</td>
                              <td className="mono">{shortId(p.invoiceId as string, 12, 4)}</td>
                              <td className="nowrap">{fmtPi(p.amountPi as number)}</td>
                              <td>
                                <Pill verdict={String(p.verdict || p.status || '')} />
                              </td>
                              <td className="mono">{String(p.status || '')}</td>
                              <td className="dim nowrap">{timeAgo(p.createdAt as string)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>

            <aside className="sidebar stack">
              <div className="card">
                <div className="card-hd">
                  <h3>Verification badge</h3>
                  <span className="pill pill-orange">embed</span>
                </div>
                <p className="small muted">
                  Renders only from settled receipts and hides itself otherwise. If the store has no proven
                  payment, the badge does not lie.
                </p>
                <div className="mt-14" id="badge-mount" ref={badgeMountRef} />
                <p className="tiny dim mt-8" id="badge-note">
                  {badgeWording(badge.state, badge.payments)}
                </p>
                <div className="field mt-14">
                  <label>Copy this into any Pi app storefront</label>
                  <label className="visually-hidden" htmlFor="badge-snippet">
                    Badge embed snippet
                  </label>
                  <textarea id="badge-snippet" readOnly rows={4} style={{ minHeight: 'auto' }} value={snippet} />
                </div>
                <button className="btn btn-ghost btn-sm mt-8" id="btn-copy-badge" onClick={() => copyText(snippet)}>
                  Copy snippet
                </button>
              </div>

              {owner && (
                <div className="card" id="activity-card">
                  <div className="card-hd">
                    <h3>Recent activity</h3>
                  </div>
                  <div className="stack-sm tiny" id="event-list">
                    {summary?.events?.length ? (
                      summary.events.map((e, idx) => (
                        <div className="flex-between" style={{ gap: 10 }} key={idx}>
                          <span className="mono dim">{e.type}</span>
                          <span className="dim">{timeAgo(e.at)}</span>
                        </div>
                      ))
                    ) : (
                      <span className="dim">no activity yet</span>
                    )}
                  </div>
                </div>
              )}

              {owner && revenue && (
                <div className="card">
                  <div className="card-hd">
                    <h3>Platform revenue</h3>
                    <span className="pill pill-orange">owner only</span>
                  </div>
                  <p className="small muted">
                    Service fees in Pi — store commission {revenue.feePercent}% on settled sales, sanad issuance{' '}
                    {fmtPi(revenue.sanadIssueFeePi)} per accepted promise. Charity donations are always fee-free.
                    Accruals become cash only when the debtor pays the settlement invoice.
                  </p>
                  {typeof revenue.reservePi === 'number' && (
                    <p className="tiny dim mt-8">
                      Reserve allocation {revenue.reservePercent}% of settled fees = {fmtPi(revenue.reservePi)} — informational; real reserves are partner-held.
                    </p>
                  )}
                  <div className="grid grid-2 mt-14">
                    <div className="kpi">
                      <span className="label">Accrued (unsettled)</span>
                      <span className="value">{fmtPi(revenue.accruedPi)}</span>
                    </div>
                    <div className="kpi">
                      <span className="label">Settled in Pi</span>
                      <span className="value" style={{ color: 'var(--allow)' }}>
                        {fmtPi(revenue.settledPi)}
                      </span>
                    </div>
                  </div>
                  <div className="flex mt-14" style={{ gap: 8 }}>
                    <input
                      type="text"
                      aria-label="Username whose fees to settle"
                      placeholder="Pioneer username to settle"
                      value={settleUsername}
                      onChange={(e) => setSettleUsername(e.target.value)}
                    />
                    <button className="btn btn-ghost btn-sm" onClick={() => void settleFees()}>
                      Create settlement invoice
                    </button>
                  </div>
                  <div className="card card-tight mt-14">
                    <p className="tiny dim mono">IN-APP NOTIFICATION (OWNER)</p>
                    <div className="grid grid-2 mt-8">
                      <div className="field">
                        <label htmlFor="notif-title">Title</label>
                        <input id="notif-title" type="text" maxLength={120} value={notifTitle} onChange={(e) => setNotifTitle(e.target.value)} />
                      </div>
                      <div className="field">
                        <label htmlFor="notif-uid">Recipient user_uid</label>
                        <input id="notif-uid" type="text" placeholder="app-scoped uid" value={notifUid} onChange={(e) => setNotifUid(e.target.value)} />
                      </div>
                    </div>
                    <div className="field mt-8">
                      <label htmlFor="notif-body">Body</label>
                      <input id="notif-body" type="text" maxLength={300} value={notifBody} onChange={(e) => setNotifBody(e.target.value)} />
                    </div>
                    <div className="field mt-8">
                      <label htmlFor="notif-subroute">Open route (starts with /)</label>
                      <input id="notif-subroute" type="text" placeholder="/sanad" value={notifSubroute} onChange={(e) => setNotifSubroute(e.target.value)} />
                    </div>
                    <button className="btn btn-ghost btn-sm mt-8" onClick={() => void sendNotification()}>
                      Send notification
                    </button>
                  </div>
                </div>
              )}

              <div className="note" data-i18n-html="merchant.refuse">
                <strong>Why refuse instead of refund?</strong> A refused attempt costs a support ticket. A refund
                costs trust, float and time. Refusal happens before the wallet opens, so no funds ever move.
              </div>
            </aside>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
