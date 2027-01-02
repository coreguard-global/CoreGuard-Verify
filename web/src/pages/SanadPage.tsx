/* Sanad: a documented promise between two Pioneers. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageChrome, ModeChip } from '../components/Layout';
import { TrustContract, type PriceInfo } from '../components/TrustContract';
import { issuedTrustPlan, fixedPlan } from '../lib/trust-plan';
import { useLangTick } from '../components/EnvLabel';
import { Fold } from '../components/Experience';
import { api, fmtPi, toast } from '../lib/api';
import { t } from '../lib/i18n';
import { initPiForMode, loadConfig, piBridgeLikely, signInWithPi } from '../lib/session';
import { buildSchedule } from '../lib/finance';
import { PiCoin } from '../components/bits';
import { AdRewardButton, AdRewardHint } from '../components/AdBanner';
import type { SessionUser } from '../lib/types';

interface SanadInstallment {
  seq: number;
  amountPi: number;
  dueDate: string;
  invoiceId: string;
  status: string;
  paidAt?: string | null;
}

interface Sanad {
  id: string;
  lenderUsername: string;
  borrowerUsername: string;
  amountPi: number;
  dueDate: string;
  note?: string;
  status: string;
  computedStatus?: string;
  onTime?: boolean;
  repayInvoiceId?: string;
  installments?: SanadInstallment[];
  paidCount?: number;
  installmentCount?: number;
  lateFeePercent?: number;
  lateFeeAfterDays?: number;
  lateFeePi?: number;
  effectiveTotalPi?: number;
  ackHash?: string;
  purpose?: string;
  collateralPi?: number;
  collateralInvoiceId?: string | null;
  collateralStatus?: string;
  guarantorUsername?: string | null;
  guarantorUid?: string | null;
  guarantorStakePi?: number;
  guarantorStakeInvoiceId?: string | null;
  guarantorStakeStatus?: string;
}

interface OwnProfile {
  level: string;
  limits: { active: number; exposurePi: number };
  usage: { activeAsLender: number; activeAsBorrower: number; exposurePi: number };
}

interface Facility {
  id: string;
  purpose: string;
  totalPi: number;
  status: string;
  paidCount?: number;
  trancheCount?: number;
  tranches: Array<{ seq: number; amountPi: number; dueDate: string; invoiceId: string; status: string }>;
}

const STATUS_LABEL: Record<string, string> = {
  pending: 'Waiting for the borrower to accept',
  open: 'Open — repayment pending',
  overdue: 'Overdue',
  repaid: 'Repaid',
  cancelled: 'Cancelled',
};

const STATUS_CLASS: Record<string, string> = {
  pending: 'pill-unknown',
  open: 'pill-orange',
  overdue: 'pill-block',
  repaid: 'pill-allow',
  cancelled: 'pill-neutral',
};

export default function SanadPage() {
  useLangTick();
  const [quotePrice, setQuotePrice] = useState<PriceInfo | null>(null);
  const [quoteCollateral, setQuoteCollateral] = useState(0);
  const [facilityReview, setFacilityReview] = useState<{amountPi:number; collateralPi:number} | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [sanads, setSanads] = useState<Sanad[] | null>(null);
  const [borrower, setBorrower] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');
  const [installmentCount, setInstallmentCount] = useState(1);
  const [intervalDays, setIntervalDays] = useState(30);
  const [lateFeePercent, setLateFeePercent] = useState(0);
  const [lateFeeAfterDays, setLateFeeAfterDays] = useState(30);
  const [lenderLegalName, setLenderLegalName] = useState('');
  const [securityNote, setSecurityNote] = useState('');
  const [purpose, setPurpose] = useState('loan');
  const [guarantorUsername, setGuarantorUsername] = useState('');
  const [governingLaw, setGoverningLaw] = useState('');
  const [guarantorLegalName, setGuarantorLegalName] = useState('');
  const [countryCode, setCountryCode] = useState('');
  const [lenderWallet, setLenderWallet] = useState('');
  const [facPurpose, setFacPurpose] = useState('study');
  const [itemTitle, setItemTitle] = useState('');
  const [facAmount, setFacAmount] = useState('');
  const [facTranches, setFacTranches] = useState(4);
  const [facInterval, setFacInterval] = useState(30);
  const [facilities, setFacilities] = useState<Facility[] | null>(null);
  const [acceptLegalName, setAcceptLegalName] = useState('');
  const [ackText, setAckText] = useState<string | null>(null);
  const [ownProfile, setOwnProfile] = useState<OwnProfile | null>(null);
  const [creating, setCreating] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const cfgRef = useRef<Awaited<ReturnType<typeof loadConfig>>>(null);

  const loadMine = useCallback(async () => {
    try {
      const { sanads: rows } = await api<{ sanads: Sanad[] }>('/api/sanads/mine');
      setSanads(rows);
    } catch {
      setSanads(null);
    }
  }, []);

  const [bnplQuery, setBnplQuery] = useState<{ amountUsd: string; tranches: string; referencePriceUsd: string; merchantId?: string; mallId?: string } | null>(null);
  const [bnplPlan, setBnplPlan] = useState<any>(null);
  const [bnplPaused, setBnplPaused] = useState(false);
  const [bnplQuoteError, setBnplQuoteError] = useState(false);
  const [bnplPq, setBnplPq] = useState<any>(null);
  const [bnplBusy, setBnplBusy] = useState(false);
  const [bnplCreditLine, setBnplCreditLine] = useState<any>(null);
  const [mineGroups, setMineGroups] = useState<any[]>([]);
  const [mineTotals, setMineTotals] = useState<any>(null);

  // BNPL deep link from a partner widget: ?bnpl=1&amountUsd=..&tranches=..&referencePriceUsd=..
  // The plan itself is always re-issued by the server after Pi sign-in;
  // the widget only carried the customer's chosen parameters.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (q.get('bnpl') !== '1') return;
    setItemTitle((q.get('itemTitle') || '').slice(0, 120));
    setBnplQuery({
      amountUsd: q.get('amountUsd') || '',
      tranches: q.get('tranches') || '4',
      referencePriceUsd: q.get('referencePriceUsd') || '1',
      merchantId: q.get('merchantId') || undefined,
      mallId: q.get('mallId') || undefined,
    });
  }, []);

  useEffect(() => {
    if (!bnplQuery || !user) return;
    let alive = true;
    void (async () => {
      try {
        const res = await api<any>('/api/bnpl/quote', {
          method: 'POST',
          body: { amountUsd: bnplQuery.amountUsd, tranches: Number(bnplQuery.tranches), ...(cfgRef.current?.mode === 'live' ? {} : {referencePriceUsd: bnplQuery.referencePriceUsd}), merchantId: bnplQuery.merchantId, mallId: bnplQuery.mallId },
        });
        if (alive) {
          setBnplPlan(res.plan || null);
          setBnplPaused(res.origination?.acceptsNewOriginations === false);
          setBnplQuoteError(false);
          setBnplPq(res.pq || null);
          setBnplCreditLine(res.creditLine || null);
          setQuotePrice(res.plan ? {priceUsd: res.plan.referencePriceUsd, source: res.priceSource || '', sourcesUsed: res.priceSourcesUsed || [], fetchedAt: res.priceFetchedAt || undefined, stale: /STALE/.test(res.priceSource || '')} : null);
          if (res.plan) {
            const amountPi = Math.round(Number(res.plan.valueUsd) / Number(res.plan.referencePriceUsd) * 100) / 100;
            const terms = await api<{collateralPi:number}>('/api/finance/eligibility', {method:'POST',body:{purpose:'purchase',amountPi}});
            if (alive) setQuoteCollateral(terms.collateralPi);
          }
        }
      } catch {
        if (alive) { setBnplPlan(null); setBnplQuoteError(true); }
      }
    })();
    return () => {
      alive = false;
    };
  }, [bnplQuery, user]);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void (async () => {
      try {
        const res = await api<any>('/api/bnpl/mine');
        if (alive) {
          setMineGroups(res.groups || []);
          setMineTotals(res.totals || null);
        }
      } catch {
        /* the panel simply stays empty */
      }
    })();
    return () => {
      alive = false;
    };
  }, [user]);

  const confirmBnpl = useCallback(async () => {
    if (!bnplPlan || bnplBusy) return;
    setBnplBusy(true);
    try {
      const amountPi = Number((Number(bnplPlan.valueUsd) / Number(bnplPlan.referencePriceUsd)).toFixed(7));
      await api('/api/finance/facilities', {
        method: 'POST',
        body: {
          itemTitle,
          purpose: 'purchase',
          amountPi,
          tranches: bnplPlan.tranches.length,
          bnplValueUsd: bnplPlan.valueUsd,
          referencePriceUsd: bnplPlan.referencePriceUsd,
          quote: bnplPlan,
          pq: bnplPq,
          merchantId: bnplQuery?.merchantId,
          mallId: bnplQuery?.mallId,
        },
      });
      toast('Installment plan created', 'ok');
      const url = new URL(location.href);
      for (const k of ['bnpl', 'amountUsd', 'tranches', 'referencePriceUsd', 'merchantId', 'mallId', 'itemTitle']) url.searchParams.delete(k);
      history.replaceState(null, '', url.pathname + url.search + url.hash);
      setBnplQuery(null);
      setBnplPlan(null);
      setBnplPq(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create the plan', 'error');
    } finally {
      setBnplBusy(false);
    }
  }, [itemTitle, bnplPlan, bnplPq, bnplQuery]);

  const signIn = useCallback(async (): Promise<SessionUser | null> => {
    setSigningIn(true);
    try {
      const u = await signInWithPi({ cfg: cfgRef.current, scopes: ['username', 'payments', 'wallet_address', 'in_app_notifications'] });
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
      initPiForMode(loaded);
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
  }, [signIn]);

  const loadFacilities = useCallback(async () => {
    try {
      const { facilities: rows } = await api<{ facilities: Facility[] }>('/api/finance/mine');
      setFacilities(rows);
    } catch {
      setFacilities(null);
    }
  }, []);

  useEffect(() => {
    if (user) void loadMine();
  }, [user, loadMine]);

  useEffect(() => {
    if (user) void loadFacilities();
  }, [user, loadFacilities]);

  const createFacility = useCallback(async () => {
    const amountPi = Number(facAmount);
    if (!Number.isFinite(amountPi) || amountPi <= 0) return toast('Write the facility amount in Pi', 'error');
    try {
      const res = await api<{ firstPayPath: string }>('/api/finance/facilities', {
        method: 'POST',
        body: { itemTitle, purpose: facPurpose, amountPi, tranches: facTranches, intervalDays: facInterval },
      });
      toast('Facility opened — tranche 1 is payable now, later tranches unlock as you settle', 'ok');
      await loadFacilities();
      location.href = res.firstPayPath;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open the facility', 'error');
    }
  }, [itemTitle, facPurpose, facAmount, facTranches, facInterval, loadFacilities]);

  useEffect(() => {
    if (!user) return;
    let alive = true;
    void api<OwnProfile>(`/api/profile/${encodeURIComponent(user.username)}`)
      .then((p) => {
        if (alive) setOwnProfile(p);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [user]);

  const create = useCallback(async () => {
    if (!user) {
      toast('Sign in with Pi first', 'error');
      return;
    }
    const amountPi = Number(amount);
    if (!borrower.trim()) return toast('Write the borrower’s Pi username', 'error');
    if (!Number.isFinite(amountPi) || amountPi <= 0) return toast('Write a positive amount', 'error');
    if (!dueDate) return toast('Pick the date they will pay you back', 'error');
    setCreating(true);
    try {
      await api('/api/sanads', {
        method: 'POST',
        body: {
          borrowerUsername: borrower.trim(),
          amountPi,
          dueDate: new Date(dueDate).toISOString(),
          note: note.trim(),
          installments: installmentCount,
          intervalDays,
          lateFeePercent,
          lateFeeAfterDays,
          lenderLegalName: lenderLegalName.trim() || undefined,
          securityNote: securityNote.trim() || undefined,
          purpose,
          guarantorUsername: guarantorUsername.trim() || undefined,
          governingLaw: governingLaw.trim() || undefined,
          countryCode: countryCode || undefined,
          lenderWalletAddress: lenderWallet.trim() || undefined,
        },
      });
      toast('Sanad created — share it and wait for their acceptance', 'ok');
      setBorrower('');
      setAmount('');
      setDueDate('');
      setNote('');
      setInstallmentCount(1);
      await loadMine();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create the sanad', 'error');
    } finally {
      setCreating(false);
    }
  }, [user, borrower, amount, dueDate, note, loadMine]);

  const act = useCallback(
    async (path: string, okMsg: string, body?: Record<string, unknown>) => {
      try {
        await api(path, { method: 'POST', body });
        toast(okMsg, 'ok');
        await loadMine();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Action failed', 'error');
      }
    },
    [loadMine],
  );

  const me = user?.username || '';

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Sanad · documented promises · <ModeChip prefix />
            </span>
            <h1>Lent Pi to a Pioneer? Put it on a sanad.</h1>
            <p>
              Record who owes what and by when. The borrower accepts with their verified Pi sign-in, repays with
              Pi, and the sealed receipt closes the promise — no more &ldquo;I never received it&rdquo;.
              A sanad is proof, not enforcement: it records the trust, it does not collect the debt.
            </p>
          </div>

          {bnplQuery && (
            <section className="card showcase-card" style={{ marginBottom: 22 }}>
              <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#FFB03A,#FF8A00 55%,#E85D04)' }}>
                <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                <div className="showcase-top">
                  <span className="pill pill-orange">BNPL</span>
                </div>
                <div className="showcase-name">Buy Now, Pay Later — in Pi only</div>
              </div>
              <div className="showcase-body">
                {user && bnplQuoteError ? <p role="alert">{t("The price quote is unavailable. Request a fresh quote before accepting.")}</p> : user && bnplPlan ? (
                  <>
                    <p className="small muted mt-8">
                      {bnplPlan.tranches.length} × {bnplPlan.tranches[0].valueUsd} USD · up to {bnplPlan.tranches[0].maxPiAtFloor} Pi per
                      tranche · fee {bnplPlan.totals.feeUsd}
                    </p>
                    {bnplCreditLine && (
                      <>
                        <p className="small muted mt-8">
                          <span>Your limit:</span> {bnplCreditLine.limitPi} Pi · {bnplCreditLine.tier}
                        </p>
                        <p className="small muted mt-8">
                          Your limit is set by your settled payment history and grows as you pay on time — it is never sold or bought.
                        </p>
                      </>
                    )}
                    <div className="field mt-14"><label htmlFor="bnpl-item-title">{t('Product name')}</label><input id="bnpl-item-title" maxLength={120} value={itemTitle} onChange={(e) => setItemTitle(e.target.value)} placeholder={t('Name of the product you are buying')} /><p className="small muted">{t('Saved with this purchase, even if the store changes its listing later.')}</p></div>
                    <TrustContract plan={issuedTrustPlan(bnplPlan, quoteCollateral)} price={quotePrice} blockedReason={bnplPaused ? "New plans are paused until the reserve is sufficient. Existing installments can still be paid." : undefined} onAccept={() => void confirmBnpl()} acceptLabel={t('Create my plan')} busy={bnplBusy} />
                  </>
                ) : (
                  <>
                    <p className="small muted mt-8">Sign in with Pi to confirm your installment plan.</p>
                    <button type="button" className="btn btn-primary btn-block mt-14" disabled={signingIn} onClick={() => void signIn()}>
                      {signingIn ? 'Signing in…' : 'Sign in with Pi'}
                    </button>
                  </>
                )}
              </div>
            </section>
          )}

          {user && (
            <section className="card" style={{ marginBottom: 22 }}>
              <div className="card-hd">
                <h3>My installments</h3>
                <span className="pill pill-orange">{mineGroups.length} plans</span>
              </div>
              {mineGroups.length === 0 ? (
                <p className="small muted">No installments yet.</p>
              ) : (
                <>
                  {mineTotals && (
                    <div className="inst-summary">
                      <div className="inst-tile owe">
                        <div className="k">You owe</div>
                        <div className="v">
                          <PiCoin size={20} /> {mineTotals.outstandingPi} Pi
                        </div>
                        <div className="tiny dim">
                          {mineTotals.nextDueDate ? `next ${String(mineTotals.nextDueDate).slice(0, 10)}` : 'nothing pending'}
                        </div>
                      </div>
                      <div className="inst-tile owed">
                        <div className="k">Owed to you</div>
                        <div className="v">
                          <PiCoin size={20} /> {mineTotals.receivablePi || '0'} Pi
                        </div>
                        <div className="tiny dim">
                          {mineTotals.nextReceivableDate ? `next ${String(mineTotals.nextReceivableDate).slice(0, 10)}` : 'nothing owed to you'}
                        </div>
                      </div>
                      <div className="inst-tile">
                        <div className="k">Settled so far</div>
                        <div className="v">
                          <PiCoin size={20} /> {mineTotals.paidCount} installments
                        </div>
                        <div className="tiny dim">of {mineTotals.count} total</div>
                      </div>
                    </div>
                  )}
                  {mineGroups.map((g) => {
                    const paidN = g.installments.filter((i: any) => i.status === 'paid' || i.status === 'covered').length;
                    const pct = g.count ? Math.round((paidN / g.count) * 100) : 0;
                    const isOwed = g.direction === 'OWED';
                    return (
                      <div key={`${g.source}:${g.refId}`} className={`inst-plan${Number(g.outstandingPi || 0) === 0 ? ' complete' : ''}`}>
                        <div className="inst-head">
                          <span className="inst-title">
                            {g.title || (g.source === 'sanad' ? 'Sanad promise' : 'Installment plan')}
                            {g.counterpartyUsername ? ` · ${isOwed ? 'from' : 'to'} ${g.counterpartyUsername}` : ''}
                          </span>
                          <span className={`pill ${isOwed ? 'pill-allow' : 'pill-orange'}`}>{isOwed ? 'Owed to you' : 'You owe'}</span>
                        </div>
                        <p className="small muted mt-8">
                          {paidN} of {g.count} settled · outstanding {g.outstandingPi} Pi
                          {g.nextDueDate ? ` · next ${String(g.nextDueDate).slice(0, 10)}` : ''}
                        </p>
                        <div className="inst-bar" aria-hidden="true">
                          <span style={{ width: `${pct}%` }} />
                        </div>
                        {g.installments.map((inst: any, idx: number) => {
                          const paid = inst.status === 'paid' || inst.status === 'covered';
                          const late = !paid && inst.dueDate && Date.parse(inst.dueDate) < Date.now();
                          return (
                            <div key={idx} className="inst-row">
                              <span className="seq">#{inst.seq}</span>
                              <span className="amt">
                                <PiCoin size={16} /> {inst.amountPi} Pi
                              </span>
                              <span className="due">{String(inst.dueDate || '').slice(0, 10)}</span>
                              <span className={`pill ${paid ? 'pill-allow' : late ? 'pill-block' : 'pill-neutral'}`}>
                                {paid ? 'paid' : late ? 'overdue' : 'pending'}
                              </span>
                              {inst.receiptId && (
                                <a className="tiny" href={`/verify?receipt=${encodeURIComponent(inst.receiptId)}`}>
                                  receipt
                                </a>
                              )}
                            </div>
                          );
                        })}
                        {g.source === 'facility' && !isOwed && Number(g.outstandingPi || 0) > 0 && (
                          <div className="flex flex-wrap mt-8" style={{ gap: 8 }}>
                            <p className="small muted">{t("Pay all uses the same price and limits as each remaining installment. The amount is recalculated before payment; no early-settlement fee is added.")}</p>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={async () => {
                                try {
                                  const res = await api<any>('/api/bnpl/early-settle', { method: 'POST', body: { facilityId: g.refId, mode: 'next' } });
                                  location.href = res.firstPayPath;
                                } catch (err) {
                                  toast(err instanceof Error ? err.message : 'Could not prepare early settlement', 'error');
                                }
                              }}
                            >
                              Pay next early
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={async () => {
                                try {
                                  const res = await api<any>('/api/bnpl/early-settle', { method: 'POST', body: { facilityId: g.refId, mode: 'all' } });
                                  location.href = res.firstPayPath;
                                } catch (err) {
                                  toast(err instanceof Error ? err.message : 'Could not prepare early settlement', 'error');
                                }
                              }}
                            >
                              Pay all remaining — no extra fee
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </section>
          )}

          <div style={{ marginBottom: 22 }}>
            <Fold icon="sanad" title="What is a sanad?" sub="How a documented promise works, what it protects, and why not just pay directly.">
            <p className="small muted">
              A sanad is a documented promise between two Pioneers: who owes what, how much, and by when — signed by
              both Pi identities and closed only by real Pi payment receipts. It replaces chat screenshots and
              &ldquo;I never received it&rdquo; disputes with evidence anyone can verify.
            </p>
            <div className="grid grid-2 mt-14">
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>How it works, step by step</h3>
                <p className="small muted mt-8">
                  1) The lender writes the sanad: borrower username, amount in Pi, due date, and the agreed terms —
                  installments, an optional documented late charge, a guarantor, or a collateral deposit for larger
                  or purpose-bound promises. 2) The borrower accepts with their verified Pi sign-in; the system
                  seals the acknowledgment with both identities and the exact terms. 3) The borrower repays in Pi,
                  tranche by tranche if agreed; every payment settles against its invoice and the sealed receipt
                  marks that installment paid. 4) When the last installment settles, the sanad closes for good.
                </p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>What the sanad protects — and what it does not</h3>
                <p className="small muted mt-8">
                  It proves the promise existed and whether it was kept: settled history feeds your portable trust
                  passport and your credit limit everywhere in the ecosystem. Larger promises can require a 20%
                  collateral deposit or a guarantor stake that stands behind them. What it never does: CoreGuard
                  never lends, holds, collects, or guarantees repayment — the money always moves between the two
                  Pioneers through Pi payments. Honest bound, stated plainly: no system can guarantee that everyone
                  pays; the sanad makes evasion expensive and visible instead of silent.
                </p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Your side at a glance</h3>
                <p className="small muted mt-8">
                  As a lender, your sanads show what is owed to you, what has settled, and what is overdue. As a
                  borrower, your installments show each amount, date and status — and paying early is always free,
                  with a credit against future platform fees. Late terms are exactly what both sides agreed and
                  signed; nothing is added silently. Your settled outcomes travel with you in your trust profile.
                </p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Why not just pay directly?</h3>
                <p className="small muted mt-8">
                  A direct Pi transfer moves money but proves nothing: no agreed amount lock, no schedule, no
                  record of who promised what. A sanad seals the terms first, binds every installment to evidence,
                  and turns one payment into a reusable reputation — the passport that raises your limit at every
                  partner who trusts settled receipts.
                </p>
              </div>
            </div>
            </Fold>
          </div>

          <section className="card" style={{ marginBottom: 22 }}>
            <div className="card-hd">
              <h3>Installment alerts in Pi</h3>
              <span className="pill pill-orange">14H BEFORE · AT SETTLEMENT</span>
            </div>
            <p className="small muted">
              Get a Pi notification 14 hours before each installment is due and again the moment it settles —
              for what you owe and for what is owed to you. Amounts stay honest: the due-soon notice shows the
              approximate Pi figure (it floats inside your agreed collar until pull time) and the settled notice
              states the exact amount deducted. Enable once; change or turn off any time.
            </p>
            <div className="flex flex-wrap mt-14" style={{ gap: 8 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  try {
                    await api('/api/bnpl/notifications/opt-in', { method: 'POST', body: { enabled: true } });
                    toast('Installment alerts enabled', 'ok');
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Could not enable alerts', 'error');
                  }
                }}
              >
                Enable installment alerts
              </button>
              <AdRewardButton />
            </div>
            <AdRewardHint />
          </section>

          <div className="grid grid-3 mb-14">
            <div className="card card-tight">
              <h3 style={{ fontSize: 15 }}>1 · Write the sanad</h3>
              <p className="small muted mt-8">Borrower username, amount, and the day they will pay you back.</p>
            </div>
            <div className="card card-tight">
              <h3 style={{ fontSize: 15 }}>2 · They accept</h3>
              <p className="small muted mt-8">Acceptance needs their real Pi sign-in — a name typed in a chat proves nothing.</p>
            </div>
            <div className="card card-tight">
              <h3 style={{ fontSize: 15 }}>3 · Repay &amp; close</h3>
              <p className="small muted mt-8">Repayment settles in Pi and its receipt closes the sanad for good.</p>
            </div>
          </div>

          {ackText && (
            <section className="card" style={{ marginBottom: 22 }}>
              <div className="card-hd">
                <h3>Digital acknowledgment</h3>
                <button className="btn btn-ghost btn-sm" onClick={() => setAckText(null)}>
                  Close
                </button>
              </div>
              <pre className="code" style={{ whiteSpace: 'pre-wrap' }}>
                {ackText}
              </pre>
              <button className="btn btn-ghost btn-sm mt-14" onClick={() => void navigator.clipboard?.writeText(ackText)}>
                Copy acknowledgment
              </button>
            </section>
          )}

          <div className="split">
            <div className="stack">
              <section className="card">
                <div className="card-hd">
                  <h3>New sanad</h3>
                  {!user && (
                    <button className="btn btn-ghost btn-sm" disabled={signingIn} onClick={() => void signIn()}>
                      {signingIn ? 'Connecting to Pi…' : 'Sign in with Pi'}
                    </button>
                  )}
                </div>
                <div className="grid grid-2">
                  <div className="field">
                    <label htmlFor="sanad-borrower">Borrower Pi username</label>
                    <input
                      id="sanad-borrower"
                      type="text"
                      placeholder="their_username"
                      value={borrower}
                      onChange={(e) => setBorrower(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="sanad-amount">Amount (Pi)</label>
                    <input
                      id="sanad-amount"
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="10"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </div>
                </div>
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="sanad-due">They will pay back by</label>
                    <input id="sanad-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="sanad-note">Note (optional)</label>
                    <input
                      id="sanad-note"
                      type="text"
                      maxLength={300}
                      placeholder="For the phone repair"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  </div>
                </div>
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="sanad-installments">Repay in installments</label>
                    <select
                      id="sanad-installments"
                      value={installmentCount}
                      onChange={(e) => setInstallmentCount(Number(e.target.value))}
                    >
                      {Array.from({ length: 36 }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          {n === 1 ? 'One payment' : `${n} installments`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="sanad-interval">Between installments</label>
                    <select
                      id="sanad-interval"
                      value={intervalDays}
                      disabled={installmentCount === 1}
                      onChange={(e) => setIntervalDays(Number(e.target.value))}
                    >
                      <option value={1}>Daily</option>
                      <option value={7}>Weekly</option>
                      <option value={14}>Every two weeks</option>
                      <option value={30}>Monthly</option>
                    </select>
                  </div>
                </div>
                <Fold compact icon="shield" title="Optional terms & guarantor" sub="Late charge, purpose, guarantor, country and legal wording.">
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="sanad-late-percent">Late charge agreed between you (%)</label>
                    <input
                      id="sanad-late-percent"
                      type="number"
                      min="0"
                      max="30"
                      step="0.5"
                      value={lateFeePercent}
                      onChange={(e) => setLateFeePercent(Number(e.target.value))}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="sanad-late-window">Late charge starts after</label>
                    <select id="sanad-late-window" value={lateFeeAfterDays} onChange={(e) => setLateFeeAfterDays(Number(e.target.value))}>
                      <option value={7}>7 days</option>
                      <option value={30}>1 month (no late fee inside the month)</option>
                      <option value={60}>2 months</option>
                      <option value={90}>3 months</option>
                      <option value={180}>6 months</option>
                      <option value={365}>1 year</option>
                      <option value={730}>2 years</option>
                      <option value={1095}>3 years</option>
                    </select>
                  </div>
                </div>
                <p className="tiny dim mt-8">
                  The late charge is a documented term both Pi identities accept — CoreGuard never lends, holds, or
                  collects it. Inside the window there is no late fee at all.
                </p>
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="sanad-purpose">Purpose</label>
                    <select id="sanad-purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                      <option value="loan">Personal loan between Pioneers</option>
                      <option value="purchase">Purchase from a merchant</option>
                      <option value="study">Study fees</option>
                      <option value="vehicle">Vehicle</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="sanad-guarantor">Guarantor Pi username (required above 500 Pi, and for study / vehicle)</label>
                    <input
                      id="sanad-guarantor"
                      type="text"
                      placeholder="guarantor_username"
                      value={guarantorUsername}
                      onChange={(e) => setGuarantorUsername(e.target.value)}
                    />
                  </div>
                </div>
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="sanad-country">Country (ISO code)</label>
                    <select id="sanad-country" value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
                      <option value="">Not recorded</option>
                      {['EG', 'NG', 'KE', 'GH', 'IN', 'ID', 'VN', 'PH', 'FR', 'US', 'GB', 'AE', 'SA'].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="sanad-lender-wallet">Your Pi wallet address (optional, G…)</label>
                    <input
                      id="sanad-lender-wallet"
                      type="text"
                      maxLength={56}
                      placeholder="G…"
                      value={lenderWallet}
                      onChange={(e) => setLenderWallet(e.target.value)}
                    />
                  </div>
                </div>
                <div className="field mt-14">
                  <label htmlFor="sanad-law">Governing law for the arbitration clause (optional)</label>
                  <input
                    id="sanad-law"
                    type="text"
                    maxLength={120}
                    placeholder="e.g. Laws of Egypt"
                    value={governingLaw}
                    onChange={(e) => setGoverningLaw(e.target.value)}
                  />
                </div>
                {(Number(amount) > 100 || purpose === 'study' || purpose === 'vehicle') && (
                  <p className="tiny mt-8" style={{ color: 'var(--unknown)' }}>
                    Receipt-Backed Security: this size or purpose needs a 20% collateral deposit in Pi settled
                    before acceptance — the deposit is what stands behind the promise.
                  </p>
                )}
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="sanad-legal-name">Your legal name (optional, for the acknowledgment)</label>
                    <input
                      id="sanad-legal-name"
                      type="text"
                      maxLength={120}
                      placeholder="As on your ID"
                      value={lenderLegalName}
                      onChange={(e) => setLenderLegalName(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="sanad-security">Security agreed (optional)</label>
                    <input
                      id="sanad-security"
                      type="text"
                      maxLength={300}
                      placeholder="e.g. guarantor @friend, or 20% deposit held by seller"
                      value={securityNote}
                      onChange={(e) => setSecurityNote(e.target.value)}
                    />
                  </div>
                </div>
                </Fold>
                {Number(amount) > 0 && dueDate && installmentCount > 1 && (
                  <div className="card card-tight mt-14">
                    <p className="tiny dim mono">SCHEDULE PREVIEW — system confirms exact terms on creation</p>
                    {buildSchedule(Number(amount), installmentCount, intervalDays, new Date(dueDate).toISOString()).map((i) => (
                      <p className="tiny dim mt-8" key={i.seq}>
                        #{i.seq} · {fmtPi(i.amountPi)} · {new Date(i.dueDate).toLocaleDateString()}
                      </p>
                    ))}
                    <p className="tiny dim mt-8">
                      Total cost stays {fmtPi(Number(amount))} inside the grace window
                      {lateFeePercent > 0 ? `; documented late charge ${lateFeePercent}% of unpaid after ${lateFeeAfterDays} grace days` : ''}.
                    </p>
                  </div>
                )}
                <p className="tiny dim mt-8">
                  The lending itself happens between you — the sanad documents it. Each installment settles
                  through the checkout page; the last settled receipt closes the sanad.
                </p>
                {ownProfile && (
                  <p className="tiny dim mt-8">
                    Your documentation limit ({ownProfile.level}): {ownProfile.limits.active} active sanads ·{' '}
                    {ownProfile.limits.exposurePi} Pi exposure. You currently use {ownProfile.usage.activeAsLender}{' '}
                    as lender and {ownProfile.usage.activeAsBorrower} as borrower ({ownProfile.usage.exposurePi} Pi open).
                  </p>
                )}
                <button className="btn btn-primary mt-14" disabled={creating} onClick={() => void create()}>
                  {creating ? 'Creating…' : 'Create sanad'}
                </button>
              </section>

              {user && (
                <section className="card">
                  <div className="card-hd">
                    <h3>Facility — study, vehicle, or a bigger purchase</h3>
                    <span className="pill pill-orange">pilot</span>
                  </div>
                  <p className="small muted">
                    A documented facility released in tranches: each tranche unlocks only after the previous one
                    settled. Indicative and partner-gated — CoreGuard disburses nothing; eligibility comes from
                    your settled-receipt history.
                  </p>
                  <div className="grid grid-2 mt-14">
                    <div className="field">
                      <label htmlFor="fac-product">{t('Product name')}</label><input id="fac-product" maxLength={120} value={itemTitle} onChange={(e) => setItemTitle(e.target.value)} placeholder={t('Name of the product you are buying')} />
                      <label htmlFor="fac-purpose">Purpose</label>
                      <select id="fac-purpose" value={facPurpose} onChange={(e) => setFacPurpose(e.target.value)}>
                        <option value="study">Study fees</option>
                        <option value="vehicle">Vehicle</option>
                        <option value="purchase">Purchase</option>
                        <option value="loan">Personal loan</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="fac-amount">Total amount (Pi)</label>
                      <input id="fac-amount" type="number" min="0.01" step="0.01" placeholder="300" value={facAmount} onChange={(e) => setFacAmount(e.target.value)} />
                    </div>
                  </div>
                  <div className="grid grid-2 mt-14">
                    <div className="field">
                      <label htmlFor="fac-tranches">Tranches</label>
                      <select id="fac-tranches" value={facTranches} onChange={(e) => setFacTranches(Number(e.target.value))}>
                        {[2, 3, 4, 6, 12].map((n) => (
                          <option key={n} value={n}>
                            {n} tranches
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="fac-interval">Tranche interval</label>
                      <select id="fac-interval" value={facInterval} onChange={(e) => setFacInterval(Number(e.target.value))}>
                        <option value={7}>Weekly</option>
                        <option value={30}>Monthly</option>
                      </select>
                    </div>
                  </div>
                  <button className="btn btn-primary mt-14" onClick={() => void createFacility()}>
                    Open facility
                  </button>
                  {facilities && facilities.length > 0 && (
                    <div className="stack-sm mt-14">
                      {facilities.map((f) => (
                        <div key={f.id} className="card card-tight">
                          <div className="flex-between flex-wrap" style={{ gap: 8 }}>
                            <strong>
                              {f.purpose} · {fmtPi(f.totalPi)}
                            </strong>
                            <span className={`pill ${f.status === 'complete' ? 'pill-allow' : 'pill-orange'}`}>
                              {f.paidCount ?? 0}/{f.trancheCount ?? f.tranches.length} tranches
                            </span>
                          </div>
                          <div className="stack-sm tiny mt-8">
                            {f.tranches.map((t) => (
                              <div key={t.seq} className="flex-between flex-wrap" style={{ gap: 8 }}>
                                <span>
                                  Tranche {t.seq} · {fmtPi(t.amountPi)} · due {new Date(t.dueDate).toLocaleDateString()}
                                </span>
                                {t.status === 'paid' ? (
                                  <span className="pill pill-allow">paid</span>
                                ) : (
                                  <a className="btn btn-ghost btn-sm" href={`/app?invoice=${encodeURIComponent(t.invoiceId)}`}>
                                    Pay tranche {t.seq}
                                  </a>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {user && (
                <section className="card">
                  <div className="card-hd">
                    <h3>My sanads</h3>
                    <span className="tiny dim mono">signed in as {me}</span>
                  </div>
                  {!sanads ? (
                    <p className="small muted">loading…</p>
                  ) : !sanads.length ? (
                    <p className="small muted">No sanads yet — create the first one above, or accept one sent to you.</p>
                  ) : (
                    <div className="stack-sm">
                      {sanads.map((s) => {
                        const status = s.computedStatus || s.status;
                        const iAmLender = s.lenderUsername === me;
                        const iAmBorrower = s.borrowerUsername.toLowerCase() === me.toLowerCase();
                        return (
                          <div key={s.id} className="card card-tight">
                            <div className="flex-between flex-wrap" style={{ gap: 8 }}>
                              <strong>
                                {fmtPi(s.amountPi)} — {iAmLender ? `to ${s.borrowerUsername}` : `from ${s.lenderUsername}`}
                              </strong>
                              <span className={`pill ${STATUS_CLASS[status] || 'pill-neutral'}`}>{STATUS_LABEL[status] || status}</span>
                            </div>
                            <p className="tiny dim mt-8">
                              Due {new Date(s.dueDate).toLocaleDateString()}
                              {s.note ? ` · ${s.note}` : ''}
                              {status === 'repaid' ? (s.onTime ? ' · repaid on time' : ' · repaid late') : ''}
                            </p>
                            {(s.lateFeePi ?? 0) > 0 && (
                              <p className="tiny mt-8" style={{ color: 'var(--block)' }}>
                                Documented late charge now {fmtPi(s.lateFeePi)} ({s.lateFeePercent}% of unpaid) — agreed term, recorded on the acknowledgment.
                              </p>
                            )}
                            <div className="flex flex-wrap mt-8" style={{ gap: 8 }}>
                              <button
                                className="btn btn-ghost btn-sm"
                                onClick={() =>
                                  void api<{ text: string }>(`/api/sanads/${s.id}/acknowledgment`)
                                    .then((r) => setAckText(r.text))
                                    .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Could not load the acknowledgment', 'error'))
                                }
                              >
                                Digital acknowledgment
                              </button>
                              {s.ackHash && <span className="tiny dim mono">ack {s.ackHash.slice(0, 12)}…</span>}
                            </div>
                            {(s.installments?.length || 0) > 1 && (
                              <p className="tiny dim mt-8">
                                Installment {s.paidCount ?? 0} of {s.installmentCount ?? 1} paid
                              </p>
                            )}
                            {s.installments?.map((inst) => {
                              const instOverdue = inst.status !== 'paid' && Date.parse(inst.dueDate) < Date.now();
                              return (
                                <div key={inst.seq} className="flex-between flex-wrap mt-8" style={{ gap: 8 }}>
                                  <span className="tiny dim">
                                    #{inst.seq} · {fmtPi(inst.amountPi)} · due {new Date(inst.dueDate).toLocaleDateString()}
                                  </span>
                                  {inst.status === 'paid' ? (
                                    <span className="pill pill-allow">paid</span>
                                  ) : iAmBorrower && s.status === 'open' ? (
                                    <a className="btn btn-primary btn-sm" href={`/app?invoice=${encodeURIComponent(inst.invoiceId)}`}>
                                      Pay installment {inst.seq}
                                      {instOverdue ? ' (overdue)' : ''}
                                    </a>
                                  ) : (
                                    <span className={`pill ${instOverdue ? 'pill-block' : 'pill-neutral'}`}>
                                      {instOverdue ? 'overdue' : 'waiting'}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                            <div className="flex flex-wrap mt-14" style={{ gap: 8 }}>
                              {s.collateralStatus === 'pending' && iAmBorrower && s.collateralInvoiceId && (
                                <a className="btn btn-primary btn-sm" href={`/app?invoice=${encodeURIComponent(s.collateralInvoiceId)}`}>
                                  Pay collateral deposit {fmtPi(s.collateralPi || 0)}
                                </a>
                              )}
                              {s.guarantorStakeStatus === 'pending' && s.guarantorStakeInvoiceId && s.guarantorUsername?.toLowerCase() === me.toLowerCase() && (
                                <a className="btn btn-primary btn-sm" href={`/app?invoice=${encodeURIComponent(s.guarantorStakeInvoiceId)}`}>
                                  Pay guarantor stake {fmtPi(s.guarantorStakePi || 0)}
                                </a>
                              )}
                              {iAmLender && s.status === 'open' && s.guarantorStakeStatus === 'paid' && (
                                <button
                                  className="btn btn-ghost btn-sm"
                                  onClick={() => void act(`/api/sanads/${s.id}/stake-apply`, 'Guarantor stake claim recorded')}
                                >
                                  Apply guarantor stake
                                </button>
                              )}
                              {s.guarantorUsername && s.guarantorUsername.toLowerCase() === me.toLowerCase() && !s.guarantorUid && (
                                <>
                                  <input
                                    type="text"
                                    aria-label="Guarantor legal name"
                                    placeholder="Guarantor legal name"
                                    maxLength={120}
                                    style={{ maxWidth: 200 }}
                                    value={guarantorLegalName}
                                    onChange={(e) => setGuarantorLegalName(e.target.value)}
                                  />
                                  <button
                                    className="btn btn-ghost btn-sm"
                                    onClick={() =>
                                      void act(`/api/sanads/${s.id}/guarantor-accept`, 'Guarantor recorded on the acknowledgment', {
                                        legalName: guarantorLegalName.trim() || undefined,
                                      })
                                    }
                                  >
                                    Accept as guarantor
                                  </button>
                                </>
                              )}
                              {iAmLender && s.status === 'open' && (
                                <button className="btn btn-ghost btn-sm" onClick={() => void act(`/api/sanads/${s.id}/remind`, 'Reminder recorded on the sanad')}>
                                  Record reminder
                                </button>
                              )}
                              {iAmBorrower && s.status === 'pending' && (
                                <>
                                  <input
                                    type="text"
                                    aria-label="Your legal name for the acknowledgment"
                                    placeholder="Your legal name (for the acknowledgment)"
                                    maxLength={120}
                                    style={{ maxWidth: 220 }}
                                    value={acceptLegalName}
                                    onChange={(e) => setAcceptLegalName(e.target.value)}
                                  />
                                  <button
                                    className="btn btn-primary btn-sm"
                                    onClick={() =>
                                      void act(`/api/sanads/${s.id}/accept`, 'Sanad accepted — it is now open', {
                                        legalName: acceptLegalName.trim() || undefined,
                                        walletAddress: user?.walletAddress || undefined,
                                      })
                                    }
                                  >
                                    Accept sanad
                                  </button>
                                </>
                              )}
                              {iAmBorrower && s.status === 'open' && !s.installments?.length && s.repayInvoiceId && (
                                <a className="btn btn-primary btn-sm" href={`/app?invoice=${encodeURIComponent(s.repayInvoiceId)}`}>
                                  Repay {fmtPi(s.amountPi)}
                                </a>
                              )}
                              {iAmLender && s.status === 'pending' && (
                                <button className="btn btn-ghost btn-sm" onClick={() => void act(`/api/sanads/${s.id}/cancel`, 'Sanad cancelled')}>
                                  Cancel
                                </button>
                              )}
                              {s.status === 'repaid' && (
                                <span className="tiny dim">Closed by settled repayment receipt</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}
            </div>

            <aside className="sidebar stack">
              <Fold compact icon="sanad" title="Why a sanad?" sub="Why a documented promise beats chat screenshots.">
                <p className="small muted">
                  Most Pioneer-to-Pioneer lending dies in chat screenshots. A sanad pins three facts that nobody
                  can rewrite later: who promised, how much, and by when — acknowledged by both Pi identities,
                  closed only by a real payment receipt.
                </p>
                <p className="small muted mt-14">
                  Repaid-on-time sanads also build your <a href="/profile">trust profile</a> — the one
                  reputation in Pi nobody can buy or fake, because it is counted from settled receipts alone.
                </p>
              </Fold>
              <div className="note">
                <strong>Honest limits.</strong> A sanad documents a promise; it does not enforce it, hold funds,
                or contact anyone. Pi-only settlement — keep the real conversation, keep the sanad as the record.
              </div>
            </aside>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
