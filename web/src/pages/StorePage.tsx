/* Consumer storefront: any Pioneer sells unlockable digital content.
   Buyers pay through the ordinary invoice flow; the sealed receipt
   unlocks the content on the pay page. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageChrome, ModeChip } from '../components/Layout';
import { StepHead } from '../components/Experience';
import { api, copyText, fmtPi, toast } from '../lib/api';
import { initPiForMode, loadConfig, piBridgeLikely, signInWithPi } from '../lib/session';
import { TrustContract, type PriceInfo } from '../components/TrustContract';
import { fixedPlan } from '../lib/trust-plan';
import { t } from '../lib/i18n';
import { useLangTick } from '../components/EnvLabel';
import type { PublicConfig, SessionUser } from '../lib/types';

interface StoreItem {
  id: string;
  invoiceId: string;
  username: string;
  title: string;
  description?: string;
  amountPi: number;
  sellerFeePercent?: number;
  kind: 'text' | 'link';
  secret?: string;
  sales?: number;
  volumePi?: number;
}

interface Plan {
  id: string;
  itemTitle: string;
  buyerUsername: string;
  sellerUsername: string;
  totalPi: number;
  status: string;
  paidCount: number;
  installmentCount: number;
  holdbackPi?: number;
  sellerDueNowPi?: number;
  holdbackReleased?: boolean;
  depositPi?: number;
  depositInvoiceId?: string | null;
  depositStatus?: string;
  installments: Array<{ seq: number; amountPi: number; invoiceId: string; status: string }>;
}

const buyUrl = (invoiceId: string) => `${location.origin}/app.html?invoice=${encodeURIComponent(invoiceId)}`;

export default function StorePage() {
  useLangTick();
  const [reviewItem, setReviewItem] = useState<StoreItem | null>(null);
  const [priceInfo, setPriceInfo] = useState<PriceInfo | null>(null);
  const [creatingPlan, setCreatingPlan] = useState(false);
  useEffect(() => { let alive = true; api<PriceInfo>('/api/bnpl/price').then(p => { if (alive) setPriceInfo(p); }).catch(() => {}); return () => { alive = false; }; }, []);
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [items, setItems] = useState<StoreItem[] | null>(null);
  const [mine, setMine] = useState<StoreItem[] | null>(null);
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [planCounts, setPlanCounts] = useState<Record<string, number>>({});
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<'text' | 'link'>('text');
  const [secret, setSecret] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const cfgRef = useRef<PublicConfig | null>(null);

  const loadItems = useCallback(async () => {
    try {
      const { items: rows } = await api<{ items: StoreItem[] }>('/api/store/items');
      setItems(rows);
    } catch {
      setItems([]);
    }
  }, []);

  const loadMine = useCallback(async () => {
    try {
      const { items: rows } = await api<{ items: StoreItem[] }>('/api/store/mine');
      setMine(rows);
    } catch {
      setMine(null);
    }
    try {
      const { plans: rows } = await api<{ plans: Plan[] }>('/api/store/plans/mine');
      setPlans(rows);
    } catch {
      setPlans(null);
    }
  }, []);

  const buyPlan = useCallback(
    async (item: StoreItem) => {
      if (!user) {
        toast('Sign in with Pi first — the plan is recorded under your name', 'error');
        return;
      }
      if (creatingPlan) return;
      setCreatingPlan(true);
      const installments = planCounts[item.id] || 3;
      try {
        const res = await api<{ firstPayPath: string }>(`/api/store/items/${item.id}/buy-plan`, {
          method: 'POST',
          body: { installments },
        });
        toast('Installment plan created — pay the first installment to unlock', 'ok');
        location.href = res.firstPayPath;
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not create the plan', 'error');
      } finally { setCreatingPlan(false); }
    },
    [user, planCounts, creatingPlan],
  );

  const signIn = useCallback(async (): Promise<SessionUser | null> => {
    setSigningIn(true);
    try {
      const u = await signInWithPi({ cfg: cfgRef.current, scopes: ['username', 'payments', 'in_app_notifications'] });
      setUser(u);
      toast(`Signed in as ${u.username}`, 'ok');
      return u;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Sign-in failed', 'error');
      return null;
    } finally {
      setSigningIn(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const loaded = await loadConfig();
      if (!alive) return;
      cfgRef.current = loaded;
      setCfg(loaded);
      initPiForMode(loaded);
      await loadItems();
      try {
        const me = await api<{ user: SessionUser | null }>('/api/me');
        if (!alive) return;
        if (me.user) setUser(me.user);
        else if (piBridgeLikely()) await signIn();
      } catch {
        /* signed-out state stands */
      }
    })();
    return () => {
      alive = false;
    };
  }, [loadItems, signIn]);

  useEffect(() => {
    if (user) void loadMine();
  }, [user, loadMine]);

  const publish = useCallback(async () => {
    if (!user) {
      toast('Sign in with Pi first — your name goes on the item', 'error');
      return;
    }
    const amountPi = Number(amount);
    if (!title.trim() || !Number.isFinite(amountPi) || amountPi <= 0) {
      toast('Give your item a title and a positive price', 'error');
      return;
    }
    if (!secret.trim()) {
      toast('Add the content buyers will unlock after paying', 'error');
      return;
    }
    setPublishing(true);
    try {
      const res = await api<{ invoiceId: string }>('/api/store/items', {
        method: 'POST',
        body: { title: title.trim(), description: description.trim(), amountPi, kind, secret: secret.trim() },
      });
      toast('Item published — share your buy link', 'ok');
      setTitle('');
      setAmount('');
      setDescription('');
      setSecret('');
      copyText(buyUrl(res.invoiceId));
      await Promise.all([loadItems(), loadMine()]);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Publish failed', 'error');
    } finally {
      setPublishing(false);
    }
  }, [user, title, amount, description, kind, secret, loadItems, loadMine]);

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Pioneer store · <ModeChip prefix />
            </span>
            <h1>Sell your first product in three steps.</h1>
            <p>
              Add your product, share its link, and follow every Pi payment from one place. The buyer unlocks
              the content only after payment, and both of you keep a receipt.
            </p>
          </div>

          <nav className="step-links" aria-label="Product selling steps">
            <a className="step-link" href="#store-step-1"><span className="step-link-num">1</span><span><strong>Add your product</strong><small>Name, price and content</small></span></a>
            <a className="step-link" href="#store-step-2"><span className="step-link-num">2</span><span><strong>Share your link</strong><small>Send it to your customer</small></span></a>
            <a className="step-link" href="#store-step-3"><span className="step-link-num">3</span><span><strong>Follow payments</strong><small>Receipts and installments</small></span></a>
          </nav>

          <div className="split">
            <div className="stack">
              <section className="card step-card" id="store-step-1">
                <StepHead number={1} title="Add your product" icon="store" />
                <p className="small muted">Start with the name and price, then add what the buyer receives.</p>
                {!user && (
                  <div className="flex flex-wrap mt-14">
                    <button className="btn btn-primary btn-sm" disabled={signingIn} onClick={() => void signIn()}>
                      {signingIn ? 'Connecting to Pi…' : 'Sign in with Pi'}
                    </button>
                  </div>
                )}
                <div className="grid grid-2">
                  <div className="field">
                    <label htmlFor="store-title">Title</label>
                    <input
                      id="store-title"
                      type="text"
                      maxLength={120}
                      placeholder="My Pi notes — full guide"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="store-amount">Price (Pi)</label>
                    <input
                      id="store-amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="2"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </div>
                </div>
                <div className="field mt-14">
                  <label htmlFor="store-description">Description (optional)</label>
                  <input
                    id="store-description"
                    type="text"
                    maxLength={300}
                    placeholder="What the buyer gets, in one line"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
                <div className="field mt-14">
                  <label htmlFor="store-kind">What are you selling?</label>
                  <select id="store-kind" value={kind} onChange={(e) => setKind(e.target.value as 'text' | 'link')}>
                    <option value="text">Text / code / note — revealed after payment</option>
                    <option value="link">File link — revealed after payment</option>
                  </select>
                </div>
                <div className="field mt-14">
                  <label htmlFor="store-secret">Unlockable content — shown only after payment</label>
                  <textarea
                    id="store-secret"
                    rows={4}
                    placeholder={kind === 'link' ? 'https://…your file link' : 'The secret text, code, or note…'}
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                  />
                </div>
                <p className="tiny dim mt-8">
                  Only a settled payment receipt unlocks this — and only the Pioneer who paid. Pi-only settlement:
                  keep real secrets encrypted at rest in production.
                </p>
                <button className="btn btn-primary mt-14" disabled={publishing} onClick={() => void publish()}>
                  {publishing ? 'Publishing…' : 'Publish product'}
                </button>
              </section>

              <section className="card step-card" id="store-step-2">
                <StepHead number={2} title="Share your product link" icon="invoiceUp" />
                <p className="small muted">Copy the buy link and send it to your customer anywhere.</p>
                {user && mine ? (
                  mine.length ? (
                    <div className="stack-sm">
                      {mine.map((i) => (
                        <div key={i.id} className="flex-between flex-wrap" style={{ gap: 10 }}>
                          <span>
                            <strong>{i.title}</strong>{' '}
                            <span className="tiny dim">
                              {fmtPi(i.amountPi)} · {i.sales ?? 0} sales · {fmtPi(i.volumePi ?? 0)} earned
                            </span>
                          </span>
                          <button className="btn btn-ghost btn-sm" onClick={() => copyText(buyUrl(i.invoiceId))}>
                            Copy buy link
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="small muted">No items yet — publish the first one above.</p>
                  )
                ) : (
                  <div className="step-locked">Sign in above and your products will appear here.</div>
                )}
              </section>

              <section className="card step-card" id="store-step-3">
                <StepHead number={3} title="Follow payments and proof" icon="handcoin" />
                <p className="small muted">Every sale and installment gets a receipt you can check.</p>
                {user && plans && plans.length > 0 ? (
                  <div className="stack-sm">
                    {plans.map((p) => {
                      const next = p.installments.find((i) => i.status !== 'paid');
                      return (
                        <div key={p.id} className="flex-between flex-wrap" style={{ gap: 8 }}>
                          <span>
                            <strong>{p.itemTitle}</strong>{' '}
                            <span className="tiny dim">
                              {p.buyerUsername === user.username ? `from ${p.sellerUsername}` : `to ${p.buyerUsername}`} ·{' '}
                              {p.paidCount}/{p.installmentCount} paid · {fmtPi(p.totalPi)}
                              {p.holdbackPi ? ` · 15% holdback ${fmtPi(p.holdbackPi)} released on completion` : ''}
                            </span>
                          </span>
                          {p.depositStatus === 'pending' && p.depositInvoiceId && p.buyerUsername === user.username ? (
                            <a className="btn btn-primary btn-sm" href={`/app?invoice=${encodeURIComponent(p.depositInvoiceId)}`}>
                              Pay deposit {fmtPi(p.depositPi || 0)}
                            </a>
                          ) : p.status === 'active' && next && p.buyerUsername === user.username ? (
                            <a className="btn btn-primary btn-sm" href={`/app?invoice=${encodeURIComponent(next.invoiceId)}`}>
                              Pay installment {next.seq} · {fmtPi(next.amountPi)}
                            </a>
                          ) : (
                            <span className={`pill ${p.status === 'complete' ? 'pill-allow' : 'pill-neutral'}`}>
                              {p.status === 'complete' ? 'complete' : 'active'}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="small muted">Installment plans appear here after your first installment sale.</p>
                )}
              </section>
            </div>

            <aside className="sidebar stack">
              <div className="card">
                <div className="card-hd">
                  <h3>From Pioneers</h3>
                  <span className="tiny dim mono">live storefront</span>
                </div>
                <div className="stack-sm" id="store-list">
                  {!items ? (
                    <p className="small muted">loading…</p>
                  ) : !items.length ? (
                    <p className="small muted">Be the first to sell here — publish an item on the left.</p>
                  ) : (
                    items.map((i) => (
                      <div key={i.id} className="card card-tight">
                        <div className="flex-between flex-wrap" style={{ gap: 8 }}>
                          <strong>{i.title}</strong>
                          <span className="pill pill-orange">{fmtPi(i.amountPi)}</span>
                        </div>
                        {i.description && <p className="small muted mt-8">{i.description}</p>}
                        <p className="tiny dim mt-8">
                          by {i.username} · {i.sales ?? 0} sold
                        </p>
                        <a className="btn btn-primary btn-block mt-14" href={`/app?invoice=${encodeURIComponent(i.invoiceId)}`}>
                          Buy with Pi
                        </a>
                        <div className="flex mt-8" style={{ gap: 8 }}>
                          <select
                            aria-label={`Installments for ${i.title}`}
                            value={planCounts[i.id] || 3}
                            onChange={(e) => setPlanCounts((prev) => ({ ...prev, [i.id]: Number(e.target.value) }))}
                          >
                            {[2, 3, 4, 6, 12].map((n) => (
                              <option key={n} value={n}>
                                {n} installments
                              </option>
                            ))}
                          </select>
                          <button className="btn btn-ghost btn-sm" onClick={() => setReviewItem(i)}>
                            Buy in installments
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
              {reviewItem && <section className="card" aria-label={t('Review installment plan')}>
                <h2><bdi>{reviewItem.title}</bdi></h2>
                <TrustContract plan={{...fixedPlan({totalPi: Number(reviewItem.amountPi), installments: planCounts[reviewItem.id] || 3, price: priceInfo ? Number(priceInfo.priceUsd) : null}), ...(reviewItem.sellerFeePercent !== undefined ? {sellerFeeBps: reviewItem.sellerFeePercent*100} : {})}} price={priceInfo} onAccept={() => void buyPlan(reviewItem)} busy={creatingPlan} acceptLabel={t('Accept plan')} />
                <button type="button" className="btn btn-ghost mt-14" onClick={() => setReviewItem(null)}>{t('Close')}</button>
              </section>}
              <div className="note">
                <strong>How the unlock works.</strong> The buyer pays first. Pi settles on-chain, our system seals
                a receipt, and only then is your content revealed — to that buyer&rsquo;s account alone. Replaying
                the receipt to someone else unlocks nothing.
              </div>
            </aside>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
