/* Pioneer flow: Pi sign-in → invoice → authorize → complete → receipt. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageChrome, ModeChip, useConfig } from '../components/Layout';
import { ChecksTable, PiCoin, ReceiptBlock, Stamp } from '../components/bits';
import SignInGate from '../components/SignInGate';
import { api, apiRetry, copyText, fmtPi, shortId, toast, ApiError } from '../lib/api';
import { handleOAuthRedirect, initPiForMode, loadConfig, piBridgeLikely, signInWithPi, startOAuthSignIn } from '../lib/session';
import type { Intent, Invoice, PublicConfig, Receipt, SessionUser, VerdictResult } from '../lib/types';
import { richHtml } from '../lib/i18n';

type StepKind = '' | 'done' | 'warn' | 'fail';
interface StepState {
  kind: StepKind;
  detail: string;
}

const STEP_DEFS: Array<{ id: string; title: string }> = [
  { id: 'intent', title: 'Authorization intent' },
  { id: 'approval', title: 'System approval' },
  { id: 'execution', title: 'Execution check' },
  { id: 'settlement', title: 'Settlement' },
];

const initialSteps = (): Record<string, StepState> =>
  Object.fromEntries(STEP_DEFS.map((s) => [s.id, { kind: '', detail: 'waiting' }]));

export default function PayPage() {
  const ctxCfg = useConfig();
  const [cfg, setCfg] = useState<PublicConfig | null>(ctxCfg);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [booted, setBooted] = useState(false);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [steps, setSteps] = useState<Record<string, StepState>>(initialSteps);
  const [flowState, setFlowState] = useState('idle');
  const [verdict, setVerdict] = useState<VerdictResult | null>(null);
  const [verdictError, setVerdictError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [showReplay, setShowReplay] = useState(false);
  const [replayNote, setReplayNote] = useState<React.ReactNode>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [gateDismissed, setGateDismissed] = useState(false);
  // Eager config: the gate must know about the OAuth client id the moment
  // it renders (it previously raced the boot effect and hid the browser
  // fallback button, trapping users behind a hung SDK sign-in).
  useEffect(() => {
    let alive = true;
    void (async () => {
      const loaded = cfgRef.current ?? (await loadConfig());
      if (!alive || !loaded) return;
      cfgRef.current = loaded;
      setCfg(loaded);
    })();
    return () => {
      alive = false;
    };
  }, []);
  const [paying, setPaying] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [unlocked, setUnlocked] = useState<{ title: string; kind: string; secret: string } | null>(null);

  const intentRef = useRef<Intent | null>(null);
  const paymentIdRef = useRef<string | null>(null);
  const userRef = useRef<SessionUser | null>(null);
  const cfgRef = useRef<PublicConfig | null>(ctxCfg);

  const selected = invoices.find((i) => i.id === selectedId && !i.settled) || null;
  const verified = cfg?.mode === 'live' || user?.liveVerified === true;

  const markStep = useCallback((step: string, kind: StepKind, detail: string) => {
    setSteps((prev) => ({ ...prev, [step]: { kind, detail } }));
  }, []);

  const loadInvoices = useCallback(async () => {
    const data = await api<{ invoices: Invoice[] }>('/api/invoices');
    // A settled price is history, not a choice: offering it here only walks
    // the Pioneer into a duplicate-payment BLOCK. Malformed rows are dropped
    // instead of ever reaching the render path.
    const all = Array.isArray(data?.invoices) ? data.invoices : [];
    const open = all.filter((i) => Boolean(i?.id) && !i.settled);
    setInvoices(open);
    // A shared buy link (?invoice=) preselects that item — e.g. a storefront
    // listing shared by a fellow Pioneer.
    const preset = new URLSearchParams(location.search).get('invoice');
    setSelectedId(open.find((i) => i.id === preset)?.id || open[0]?.id || null);
  }, []);

  /** Storefront unlock: a settled receipt for a store item opens its content. */
  const unlockAfterPayment = useCallback(async (receiptId: string | undefined) => {
    if (!receiptId) return;
    try {
      const res = await api<{ isStoreItem?: boolean; title?: string; kind?: string; secret?: string }>(
        '/api/store/unlock',
        { method: 'POST', body: { receiptId } },
      );
      if (res.isStoreItem && res.secret) {
        setUnlocked({ title: res.title || 'Unlocked content', kind: res.kind || 'text', secret: res.secret });
      }
    } catch (err) {
      // 404 = ordinary invoice, not a store item: nothing to unlock, stay quiet.
      if (err instanceof ApiError && err.status === 404) return;
      toast(err instanceof Error ? err.message : 'Unlock failed', 'error');
    }
  }, []);

  const applyUser = useCallback(
    (u: SessionUser | null) => {
      userRef.current = u;
      setUser(u);
      if (u) void loadInvoices().catch(() => {});
    },
    [loadInvoices],
  );

  const resume = useCallback(
    async (paymentId: string) => {
      setFlowState('resuming');
      try {
        const res = await api<VerdictResult>('/api/payments/resume', { method: 'POST', body: { paymentId } });
        paymentIdRef.current = paymentId;
        if (res.receipt) {
          setReceipt(res.receipt);
          if (res.verdict === 'ALLOW') void unlockAfterPayment(res.receipt.receiptId);
        }
        setVerdict(res);
        setVerdictError(null);
        setFlowState(String(res.verdict || 'unknown').toLowerCase());
        if (res.verdict === 'ALLOW') toast('Interrupted payment completed — receipt sealed', 'ok');
        else toast(`Interrupted payment: ${res.verdict || 'UNKNOWN'}`, 'error');
        return res;
      } catch (err) {
        setFlowState('error');
        toast(err instanceof Error ? err.message : 'That payment could not be resumed', 'error');
      }
    },
    [],
  );

  const onIncompletePayment = useCallback(
    (payment: unknown) => {
      const p = payment as { identifier?: string; paymentId?: string } | null;
      const paymentId = p?.identifier || p?.paymentId;
      if (!paymentId) return;
      toast('An earlier payment was interrupted — resuming it instead of charging again');
      void resume(paymentId);
    },
    [resume],
  );

  const shareProof = useCallback(() => {
    if (!receipt) return;
    const url = `${location.origin}/verify?id=${encodeURIComponent(receipt.receiptId)}`;
    const text = `My CoreGuard payment proof — verify it yourself: ${url}`;
    const nav = navigator as Navigator & { share?: (data: { title: string; text: string; url: string }) => Promise<void> };
    if (nav.share) {
      void nav.share({ title: 'CoreGuard payment proof', text, url }).catch(() => copyText(url));
    } else {
      copyText(url);
    }
  }, [receipt]);

  const signIn = useCallback(async (): Promise<SessionUser | null> => {
    setSigningIn(true);
    try {
      const activeCfg = cfgRef.current ?? (await loadConfig());
      cfgRef.current = activeCfg;
      if (activeCfg) setCfg(activeCfg);
      // Live mode: only a real Pi access token ever reaches /api/session, and
      // it is verified server-side against GET /v2/me before a session exists.
      const u = await signInWithPi({
        cfg: activeCfg,
        scopes: ['username', 'payments', 'wallet_address', 'in_app_notifications'],
        onIncomplete: onIncompletePayment,
      });
      applyUser(u);
      toast(`Signed in as ${u.username}`, 'ok');
      return u;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Sign-in failed', 'error');
      return null;
    } finally {
      setSigningIn(false);
    }
  }, [applyUser, onIncompletePayment]);

  const signOut = useCallback(async () => {
    await api('/api/session', { method: 'DELETE' }).catch(() => {});
    location.reload();
  }, []);

  const approve = useCallback(
    async (intent: Intent, paymentId: string): Promise<VerdictResult> => {
      setFlowState('authorizing');
      paymentIdRef.current = paymentId;
      const res = await apiRetry<VerdictResult>('/api/payments/authorize', {
        method: 'POST',
        body: { intentId: intent.id, paymentId },
      });
      if (res.verdict === 'ALLOW') {
        markStep('approval', 'done', `approved system-side · ${shortId(paymentId, 12, 6)}`);
      } else {
        markStep('approval', res.verdict === 'BLOCK' ? 'fail' : 'warn', `${res.verdict} · ${res.reason ?? ''}`);
      }
      setVerdict(res);
      setVerdictError(null);
      return res;
    },
    [markStep],
  );

  const cancelPayment = useCallback(async (paymentId: string) => {
    try {
      await api('/api/payments/cancel', { method: 'POST', body: { paymentId } });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'The system did not confirm the cancellation', 'error');
    }
  }, []);

  const complete = useCallback(
    async (intent: Intent, paymentId: string, txid: string | null): Promise<VerdictResult> => {
      setFlowState('verifying execution');
      const res = await apiRetry<VerdictResult>('/api/payments/complete', {
        method: 'POST',
        body: { intentId: intent.id, paymentId, txid },
      });
      markStep(
        'execution',
        res.verdict === 'ALLOW' ? 'done' : res.verdict === 'BLOCK' ? 'fail' : 'warn',
        res.reason || '',
      );
      if (res.verdict === 'ALLOW') {
        markStep('settlement', 'done', `txid ${shortId(res.receipt?.subject?.paymentId, 8, 4)} · completed`);
      } else {
        markStep('settlement', res.verdict === 'BLOCK' ? 'fail' : 'warn', 'settlement refused');
      }
      setReceipt(res.receipt || null);
      setVerdict(res);
      setVerdictError(null);
      setFlowState(res.verdict.toLowerCase());
      setShowReplay(true);
      if (res.verdict === 'ALLOW') void unlockAfterPayment(res.receipt?.receiptId);
      // Retire the paid invoice so it is gone from the checkout right away.
      if (res.verdict === 'ALLOW') {
        const paidInvoiceId = intentRef.current?.invoiceId;
        if (paidInvoiceId) {
          setInvoices((prev) => prev.filter((i) => i.id !== paidInvoiceId));
          setSelectedId(null);
        }
      }
      return res;
    },
    [markStep],
  );

  const createIntent = useCallback(async (invoiceId: string): Promise<Intent> => {
    const res = await api<{ intent: Intent }>('/api/intents', { method: 'POST', body: { invoiceId } });
    return res.intent;
  }, []);

  const handlePay = useCallback(async () => {
    if (!selected || paying) return;
    setPaying(true);
    setSteps(initialSteps());
    setFlowState('creating intent');
    try {
      if (!userRef.current) await signIn();
      let intent: Intent;
      try {
        intent = await createIntent(selected.id);
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 401) throw err;
        // The UI believed we were signed in but the server holds no session
        // (cookie dropped by the embedded browser, or expired): reset to the
        // honest signed-out state, re-authenticate with Pi once, retry once.
        applyUser(null);
        const u = await signIn();
        if (!u) return;
        intent = await createIntent(selected.id);
      }
      intentRef.current = intent;
      markStep('intent', 'done', `${fmtPi(intent.amountPi)} · nonce ${shortId(intent.nonce, 8, 4)}`);

      if (window.CGPi && cfgRef.current?.mode === 'live') {
        window.CGPi.createPayment(
          {
            amount: intent.amountPi,
            memo: selected.memo || selected.label,
            metadata: { intentId: intent.id, invoiceId: intent.invoiceId },
          },
          {
            onReadyForServerApproval: (paymentId: string) => {
              void approve(intent, paymentId).catch((e: unknown) => {
                const msg = e instanceof Error ? e.message : 'Approval failed';
                markStep('approval', 'fail', msg);
                setVerdictError(msg);
                toast(msg, 'error');
              });
            },
            onReadyForServerCompletion: (paymentId: string, txid: string) => {
              void complete(intent, paymentId, txid).catch((e: unknown) =>
                toast(e instanceof Error ? e.message : 'Completion failed', 'error'),
              );
            },
            onCancel: (paymentId: string) => {
              markStep('intent', 'warn', 'cancelled by Pioneer');
              setFlowState('cancelled');
              toast('Payment cancelled in the wallet', 'error');
              if (paymentId) void cancelPayment(paymentId);
            },
            onError: (error: unknown) => {
              const message = error instanceof Error ? error.message : String(error);
              if (/expir/i.test(message)) {
                // Pi's approval window closed before signing finished (often
                // while the Pioneer was typing the passphrase manually).
                // Nothing was charged: clear the dead intent so the next
                // tap on Pay starts a fresh payment instead of colliding
                // with the expired one.
                markStep('intent', 'warn', 'payment window expired — start again');
                setFlowState('expired');
                intentRef.current = null;
                paymentIdRef.current = null;
                toast(
                  'Pi approval window expired before signing completed. Tap Pay again to create a new payment — nothing will be charged twice.',
                  'error',
                );
              } else {
                markStep('intent', 'fail', message);
                setFlowState('error');
              }
            },
          },
        );
      } else {
        // Sandbox lane: the server simulated the wallet, so we drive the same two calls.
        const paymentId =
          'sbx_' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(16).slice(2));
        paymentIdRef.current = paymentId;
        const a = await approve(intent, paymentId);
        if (a?.verdict === 'ALLOW') await complete(intent, paymentId, null);
      }
    } catch (err) {
      setFlowState('blocked');
      const message = err instanceof Error ? err.message : 'Payment refused';
      toast(message, 'error');
      setVerdictError(message);
      setVerdict(null);
    } finally {
      setPaying(false);
    }
  }, [selected, paying, signIn, createIntent, applyUser, approve, complete, cancelPayment, markStep]);

  const handleReplay = useCallback(async () => {
    const intent = intentRef.current;
    const paymentId = paymentIdRef.current;
    if (!intent || !paymentId || replaying) return;
    setReplaying(true);
    try {
      const again = await api<VerdictResult>('/api/payments/authorize', {
        method: 'POST',
        body: { intentId: intent.id, paymentId },
      });
      const done = await api<VerdictResult>('/api/payments/complete', {
        method: 'POST',
        body: { intentId: intent.id, paymentId },
      });
      const idempotent = Boolean(again.idempotent && done.idempotent);
      setReceipt(done.receipt || null);
      setVerdict(done);
      setVerdictError(null);
      setFlowState(String(done.verdict || 'unknown').toLowerCase());
      setReplayNote(
        idempotent ? (
          <>
            Replayed the same <code>paymentId</code>: still {done.verdict}, same receipt{' '}
            <code>{shortId(done.receipt?.receiptId, 14, 4)}</code>. Nothing was charged twice.
          </>
        ) : (
          <>Replay answered {done.verdict} without idempotency — that would be a bug.</>
        ),
      );
      toast(
        idempotent ? 'Replay returned the same sealed receipt' : `Replay: ${done.verdict}`,
        idempotent ? 'ok' : 'error',
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Replay failed', 'error');
    } finally {
      setReplaying(false);
    }
  }, [replaying]);

  /* Boot: config + SDK init, then session restore / immediate Pi sign-in. */
  useEffect(() => {
    let alive = true;
    // Boot watchdog: the gate must appear even if the Pi SDK dialog, the
    // config fetch or /api/me never answers (seen in Pi Browser as an
    // endless blank loading screen). Booting is idempotent — a late
    // finish simply applies its user when it lands.
    const bootWatchdog = setTimeout(() => {
      if (alive) setBooted(true);
    }, 12000);
    void (async () => {
      const loaded = await loadConfig();
      if (!alive) return;
      cfgRef.current = loaded;
      setCfg(loaded);
      initPiForMode(loaded);
      try {
        // OAuth redirect back lands here with the token in the fragment:
        // verify state, exchange it for a server-verified session, scrub it.
        const oauthUser = await handleOAuthRedirect().catch((err: unknown) => {
          toast(err instanceof Error ? err.message : 'Pi sign-in failed', 'error');
          return null;
        });
        if (!alive) return;
        if (oauthUser) {
          applyUser(oauthUser);
          toast(`Signed in as ${oauthUser.username}`, 'ok');
          setBooted(true);
          return;
        }
        const me = await Promise.race([
          api<{ user: SessionUser | null }>('/api/me'),
          new Promise<{ user: SessionUser | null }>((resolve) =>
            setTimeout(() => resolve({ user: null }), 8000)
          ),
        ]).catch(() => ({ user: null }));
        if (!alive) return;
        if (me.user) applyUser(me.user);
        if (piBridgeLikely()) {
          // Opened inside Pi Browser / Pi Sandbox: authenticate on every
          // boot, even with a valid cookie session. This registers the
          // onIncompletePaymentFound handler with the SDK (without it a
          // stale interrupted payment can silently block the next wallet
          // opening) and starts real Pi authentication immediately.
          // Bounded: a Pi dialog that never answers must not trap the page
          // behind the splash. The gate appears after 8s and sign-in can be
          // retried from it; a late success still applies its user.
          await Promise.race([signIn(), new Promise((resolve) => setTimeout(resolve, 8000))]);
        }
        setBooted(true);
      } catch {
        /* signed-out state stands */
        setBooted(true);
      }
    })();
    return () => {
      alive = false;
      clearTimeout(bootWatchdog);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const authCopy =
    cfg?.mode === 'live' ? (
      <>
        A Pi access token is verified system-side against <code>GET /v2/me</code>. Only your app-scoped{' '}
        <code>uid</code> and username enter the session — never a wallet key or recovery phrase.
      </>
    ) : (
      <>
        Sandbox system lane: opened inside Pi Sandbox, real Pi authentication runs and the token is verified
        system-side against <code>GET /v2/me</code>; opened in a plain browser with no Pi bridge, a local
        identity stands in instead and says so. Only an app-scoped <code>uid</code> and username enter the
        session — never a wallet key or recovery phrase.
      </>
    );

  const canRetry = verdict?.verdict === 'UNKNOWN' && Boolean(paymentIdRef.current);

  return (
    <PageChrome>
      {booted && !user && !gateDismissed && (
        <SignInGate
          signingIn={signingIn}
          showBrowserHint={cfg?.mode === 'live' && !piBridgeLikely()}
          showOAuthOption={Boolean(cfg?.oauthClientId)}
          onSignIn={() => void signIn()}
          onOAuthSignIn={() => {
            try {
              startOAuthSignIn(cfg?.oauthClientId as string);
            } catch (err) {
              toast(err instanceof Error ? err.message : 'Pi browser sign-in unavailable', 'error');
            }
          }}
          onDismiss={() => setGateDismissed(true)}
        />
      )}
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Pioneer · <ModeChip prefix />
            </span>
            <h1>Pay once. Leave with proof.</h1>
            <p>
              Choose a published invoice and pay with Pi. The system decides whether the payment is authorised;
              your browser only starts the flow. When it finishes you get a receipt you can hand to anyone.
            </p>
          </div>

          <div className="split">
            <div className="stack">
              <section className="card" id="auth-card">
                <div className="card-hd">
                  <h3>1 · Identity</h3>
                  <span
                    className={`pill pill-identity ${user ? (verified ? 'pill-allow' : 'pill-unknown') : 'pill-neutral'}`}
                  >
                    {user ? `${verified ? 'verified' : 'sandbox'} · ${user.username}` : 'not signed in'}
                  </span>
                </div>
                {richHtml('pay.identity') ? (
                  <p className="small muted" id="auth-copy" dangerouslySetInnerHTML={{ __html: richHtml('pay.identity') as string }} />
                ) : (
                  <p className="small muted" id="auth-copy">
                    {authCopy}
                  </p>
                )}
                <div className="flex flex-wrap mt-14">
                  {!user && (
                    <button className="btn btn-primary" id="btn-signin" disabled={signingIn} onClick={() => void signIn()}>
                      {signingIn ? 'Connecting to Pi…' : 'Sign in with Pi'}
                    </button>
                  )}
                  {!user && cfg?.oauthClientId && (
                    <button
                      className="btn btn-ghost btn-sm"
                      id="btn-oauth-signin"
                      onClick={() => {
                        try {
                          startOAuthSignIn(cfg.oauthClientId as string);
                        } catch (err) {
                          toast(err instanceof Error ? err.message : 'Pi browser sign-in unavailable', 'error');
                        }
                      }}
                    >
                      Sign in with Pi (browser)
                    </button>
                  )}
                  {user && (
                    <button className="btn btn-ghost btn-sm" id="btn-signout" onClick={() => void signOut()}>
                      Sign out
                    </button>
                  )}
                </div>
                <p className="tiny dim mt-8" id="auth-note">
                  {user
                    ? verified
                      ? `uid ${user.uid} · verified against the Platform API · session only`
                      : `uid ${user.uid} · sandbox identity — no Pi credentials configured, no token was verified`
                    : 'No password, no seed phrase, no wallet key ever reaches this app.'}
                </p>
              </section>

              {user && (
                <section className="card" id="pay-card">
                  <div className="card-hd">
                    <h3>2 · Invoice</h3>
                    <span className="tiny dim mono">prices come from the system</span>
                  </div>
                  <div className="stack-sm" id="invoice-list">
                    {invoices.length ? (
                      invoices.map((i) => (
                        <button
                          key={i.id}
                          className={`invoice${selected?.id === i.id ? ' selected' : ''}`}
                          onClick={() => setSelectedId(i.id)}
                        >
                          <span className="amount">
                            <PiCoin size={16} /> {fmtPi(i.amountPi).replace(' Pi', '')}
                            <small> Pi</small>
                          </span>
                          <span className="meta">
                            <span className="t">{i.label}</span>
                            <span className="s">{i.id}</span>
                          </span>
                        </button>
                      ))
                    ) : (
                      <p className="tiny dim">No open invoices left — the store owner has to publish a price.</p>
                    )}
                  </div>
                  <hr className="hr" />
                  <div className="flex-between">
                    <div className="kpi">
                      <span className="label">Total</span>
                      <span className="value" id="selected-amount">
                        {selected ? (
                          <>
                            <PiCoin size={18} /> {fmtPi(selected.amountPi)}
                          </>
                        ) : (
                          '—'
                        )}
                      </span>
                    </div>
                    <button className="btn btn-primary btn-lg" id="btn-pay" disabled={!selected || paying} onClick={() => void handlePay()}>
                      {paying ? 'Working…' : 'Pay with Pi'}
                    </button>
                  </div>
                  <p className="tiny dim mt-8">The amount is never sent from this page. It is read from the invoice id on the system.</p>
                  {cfg?.mode === 'live' && (
                    <p className="tiny dim mt-8">
                      Before paying: unlock your Pi wallet with biometrics if you can, then pay right away — the
                      signing screen that follows belongs to Pi itself, its approval window expires within
                      minutes, and a 24-word passphrase asked for there never reaches this app.
                    </p>
                  )}
                </section>
              )}

              {user && (
                <section className="card" id="flow-card">
                  <div className="card-hd">
                    <h3>3 · Execution</h3>
                    <span className="tiny dim mono" id="flow-state">
                      {flowState}
                    </span>
                  </div>
                  <div className="timeline" id="timeline">
                    {STEP_DEFS.map((s) => (
                      <div key={s.id} className={`tl-item ${steps[s.id]?.kind || ''}`} data-step={s.id}>
                        <div className="tl-dot">{STEP_DEFS.indexOf(s) + 1}</div>
                        <div className="tl-body">
                          <div className="t">{s.title}</div>
                          <div className="s" data-detail>
                            {steps[s.id]?.detail || 'waiting'}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  {showReplay && (
                    <div className="mt-14" id="replay-block">
                      <button className="btn btn-ghost btn-sm" id="btn-replay" disabled={replaying} onClick={() => void handleReplay()}>
                        {replaying ? 'Replaying…' : 'Replay the same callback'}
                      </button>
                      <p className="tiny dim mt-8" id="replay-note">
                        {replayNote ||
                          (richHtml('pay.replay') ? (
                            <span dangerouslySetInnerHTML={{ __html: richHtml('pay.replay') as string }} />
                          ) : (
                            <>
                              Sandbox: re-sends the same <code>paymentId</code> to prove a retry cannot charge or refuse twice.
                            </>
                          ))}
                      </p>
                    </div>
                  )}
                </section>
              )}
            </div>

            <aside className="sidebar stack">
              <div className="card" id="verdict-panel">
                <div className="card-hd">
                  <h3>Verdict</h3>
                </div>
                <div id="verdict-body">
                  {verdictError ? (
                    <p className="small" style={{ color: 'var(--block)' }}>
                      {verdictError}
                    </p>
                  ) : verdict ? (
                    <>
                      <div className="flex-between mb-14">
                        <Stamp verdict={verdict.verdict} />
                        <span className="tiny dim mono">{new Date().toLocaleTimeString()}</span>
                      </div>
                      <p className="small muted mb-14">{verdict.reason || ''}</p>
                      <ChecksTable checks={verdict.checks} />
                      {canRetry && (
                        <div className="mt-14">
                          <button
                            className="btn btn-ghost btn-sm"
                            id="btn-retry"
                            onClick={() => paymentIdRef.current && void resume(paymentIdRef.current)}
                          >
                            Retry verification
                          </button>
                          <p className="tiny dim mt-8">
                            Safe to press: the system re-reads the payment and returns the same receipt. It never charges twice.
                          </p>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="small muted">Nothing executed yet. Sign in and pay to produce a receipt.</p>
                  )}
                </div>
              </div>

              <div className="card">
                <div className="card-hd">
                  <h3>Evidence receipt</h3>
                  <a className="tiny" href="/verify">
                    verifier →
                  </a>
                </div>
                <div id="receipt-body">
                  {receipt ? (
                    <>
                      <ReceiptBlock receipt={receipt} />
                      <div className="flex-between mt-14">
                        <a className="tiny" href={`/verify?id=${encodeURIComponent(receipt.receiptId)}`}>
                          open in verifier →
                        </a>
                        <span className="tiny dim mono">{receipt.steps?.length || 0} steps sealed</span>
                      </div>
                      <div className="flex flex-wrap mt-14" style={{ gap: 8 }}>
                        <button className="btn btn-primary btn-sm" onClick={shareProof}>
                          Share payment proof
                        </button>
                        <button
                          className="btn btn-ghost btn-sm"
                          onClick={() => copyText(`${location.origin}/verify?id=${encodeURIComponent(receipt.receiptId)}`)}
                        >
                          Copy verifier link
                        </button>
                      </div>
                      {unlocked && (
                        <div className="card card-tight mt-14" style={{ borderColor: 'rgba(255,138,0,.45)' }}>
                          <div className="flex-between">
                            <strong>Unlocked content</strong>
                            <span className="pill pill-orange">{unlocked.title}</span>
                          </div>
                          {unlocked.kind === 'link' ? (
                            <p className="small mt-8" style={{ overflowWrap: 'anywhere' }}>
                              <a href={unlocked.secret} target="_blank" rel="noreferrer noopener">
                                {unlocked.secret}
                              </a>
                            </p>
                          ) : (
                            <pre className="code mt-8" style={{ whiteSpace: 'pre-wrap' }}>
                              {unlocked.secret}
                            </pre>
                          )}
                          <button className="btn btn-ghost btn-sm mt-8" onClick={() => copyText(unlocked.secret)}>
                            Copy content
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <p className="small muted">No receipt yet.</p>
                  )}
                </div>
              </div>

              {cfg && cfg.mode !== 'live' &&
                (richHtml('pay.sandbox') ? (
                  <div className="note" dangerouslySetInnerHTML={{ __html: richHtml('pay.sandbox') as string }} />
                ) : (
                  <div className="note">
                    <strong>Sandbox notice.</strong> When no Pi credentials are configured, the app uses a
                    deterministic local ledger and says so. No real Pi moves and nothing here is a mainnet claim.
                  </div>
                ))}
            </aside>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
