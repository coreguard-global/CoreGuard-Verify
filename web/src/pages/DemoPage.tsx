/* Judge demo: the whole CoreGuard claim in one run. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { api, apiRetry, shortId, toast } from '../lib/api';
import { initPiForMode, loadConfig, piBridgeLikely, signInWithPi } from '../lib/session';
import type { Intent, PublicConfig, Receipt, SessionUser } from '../lib/types';

type StepStatus = 'idle' | 'done' | 'fail';
interface Step {
  id: string;
  label: string;
  detail: string;
}

const STEP_DEFS = [
  { id: 'intent', label: 'Intent — a priced invoice becomes a payment intent' },
  { id: 'authorize', label: 'Authorization — deterministic replay decides ALLOW/BLOCK before settlement' },
  { id: 'complete', label: 'Completion — only after ALLOW; the receipt is sealed' },
  { id: 'replay', label: 'Replay — the same receipt re-verifies to the identical result, twice' },
  { id: 'anchor', label: "Anchor — today's receipts fold into one signed Merkle root" },
];

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function pillCls(kind: string): string {
  return `pill pill-${kind === 'allow' ? 'allow' : kind === 'block' ? 'block' : kind === 'unknown' ? 'unknown' : 'neutral'}`;
}

export default function DemoPage() {
  const [cfg, setCfg] = useState<PublicConfig | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [envPill, setEnvPill] = useState<{ text: string; kind: string }>({ text: 'checking…', kind: 'neutral' });
  const [envDetail, setEnvDetail] = useState('Reading system mode and Pi Browser presence.');
  const [signNote, setSignNote] = useState('Reading system mode and Pi Browser presence.');
  const [steps, setSteps] = useState<Record<string, Step>>(() =>
    Object.fromEntries(STEP_DEFS.map((s) => [s.id, { ...s, detail: '' }])),
  );
  const [runPill, setRunPill] = useState<{ text: string; kind: string }>({ text: 'idle', kind: 'neutral' });
  const [runNote, setRunNote] = useState<React.ReactNode>('');
  const [running, setRunning] = useState(false);

  const [adBusy, setAdBusy] = useState(false);
  const [adNote, setAdNote] = useState('');
  const cfgRef = useRef<PublicConfig | null>(null);

  const watchAd = useCallback(async () => {
    setAdBusy(true);
    setAdNote('');
    try {
      const cg = window.CGPi;
      if (!cg?.sdkLoaded?.()) throw new Error('Pi SDK is not loaded here — open this page in Pi Browser');
      const shown = await cg.showAd('rewarded');
      if (shown.result !== 'AD_REWARDED' || !shown.adId) {
        setAdNote(`Ad ended without a reward (${shown.result}). Nothing is granted client-side — ever.`);
        return;
      }
      const verified = await api<{ granted: boolean; mediatorAckStatus: string | null }>('/api/ads/verify', {
        method: 'POST',
        body: { adId: shown.adId },
      });
      setAdNote(
        verified.granted
          ? 'Mediator granted the reward — verified system-side with Pi, not taken from the page.'
          : `Pi mediator has not granted this ad yet (${verified.mediatorAckStatus || 'pending'}).`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ad flow failed';
      setAdNote(message);
      toast(message, 'error');
    } finally {
      setAdBusy(false);
    }
  }, []);
  const userRef = useRef<SessionUser | null>(null);
  const autoTried = useRef(false);

  const setStep = useCallback((id: string, status: StepStatus, detail = '') => {
    setSteps((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], detail: status === 'idle' ? '' : detail, status } as Step & { status: StepStatus } } : prev));
  }, []);

  const signIn = useCallback(async (): Promise<SessionUser> => {
    // Live mode: only a real Pi token (verified at GET /v2/me) reaches the
    // session endpoint; without a Pi bridge this throws instead of faking one.
    const u = await signInWithPi({ cfg: cfgRef.current, scopes: ['username', 'payments', 'in_app_notifications'], onIncomplete: () => {} });
    userRef.current = u;
    setUser(u);
    const verified = cfgRef.current?.mode === 'live' || u.liveVerified === true;
    setEnvPill({
      text: `${verified ? 'verified' : 'sandbox'} · ${u.username}`,
      kind: verified ? 'allow' : 'unknown',
    });
    setSignNote(
      verified
        ? `uid ${u.uid} · verified against the Platform API · session only`
        : `uid ${u.uid} · sandbox identity — no Pi credentials configured, no token was verified`,
    );
    return u;
  }, []);

  const authorize = useCallback(async (intent: Intent, paymentId: string) => {
    const res = await apiRetry<{ verdict: string; reason?: string }>('/api/payments/authorize', {
      method: 'POST',
      body: { intentId: intent.id, paymentId },
    });
    setStep('authorize', res.verdict === 'ALLOW' ? 'done' : 'fail', `${res.verdict} · ${res.reason || ''}`);
    return res;
  }, [setStep]);

  const completeSandbox = useCallback(
    async (intent: Intent, paymentId: string) => {
      const res = await apiRetry<{ verdict: string; receipt?: Receipt }>('/api/payments/complete', {
        method: 'POST',
        body: { intentId: intent.id, paymentId },
      });
      setStep('complete', res.verdict === 'ALLOW' ? 'done' : 'fail', `${res.verdict} · receipt ${shortId(res.receipt?.receiptId, 14, 4)}`);
      return res;
    },
    [setStep],
  );

  const payWithPiWallet = useCallback(
    (intent: Intent) =>
      new Promise<{ receipt?: Receipt }>((resolve, reject) => {
        window.CGPi?.createPayment(
          { amount: intent.amountPi, memo: intent.memo || 'CoreGuard demo', metadata: { intentId: intent.id } },
          {
            onReadyForServerApproval: async (paymentId: string) => {
              try {
                const approved = await authorize(intent, paymentId);
                if (approved.verdict !== 'ALLOW') reject(new Error(`authorization verdict ${approved.verdict}`));
              } catch (e) {
                reject(e);
              }
            },
            onReadyForServerCompletion: async (paymentId: string, txid: string) => {
              try {
                const res = await apiRetry<{ verdict: string; receipt?: Receipt }>('/api/payments/complete', {
                  method: 'POST',
                  body: { intentId: intent.id, paymentId, txid },
                });
                setStep(
                  'complete',
                  res.verdict === 'ALLOW' ? 'done' : 'fail',
                  `${res.verdict} · receipt ${shortId(res.receipt?.receiptId, 14, 4)}`,
                );
                resolve(res);
              } catch (e) {
                reject(e);
              }
            },
            onCancel: () => reject(new Error('payment cancelled in the Pi wallet')),
            onError: (error: unknown) => reject(new Error(error instanceof Error ? error.message : String(error))),
          },
        );
      }),
    [authorize, setStep],
  );

  const runDemo = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setRunPill({ text: 'running', kind: 'unknown' });
    setRunNote('');
    try {
      if (!userRef.current) await signIn();

      const { invoices } = await api<{ invoices: Array<{ id: string; settled?: boolean }> }>('/api/invoices');
      const invoice = (invoices || []).find((i) => !i.settled);
      if (!invoice) throw new Error('no open invoice — publish a price on the merchant page first');

      const { intent } = await api<{ intent: Intent }>('/api/intents', { method: 'POST', body: { invoiceId: invoice.id } });
      setStep('intent', 'done', `${intent.amountPi} Pi · nonce ${shortId(intent.nonce, 8, 4)}`);

      let completion: { receipt?: Receipt };
      if (window.CGPi && cfgRef.current?.mode === 'live') {
        completion = await payWithPiWallet(intent);
      } else {
        const paymentId = `sbx_demo_${crypto.randomUUID?.() || Math.random().toString(16).slice(2)}`;
        const approved = await authorize(intent, paymentId);
        if (approved.verdict !== 'ALLOW') {
          throw new Error(`authorization refused: ${approved.verdict} (${approved.reason || 'no reason given'})`);
        }
        completion = await completeSandbox(intent, paymentId);
      }

      const receiptId = completion.receipt?.receiptId;
      if (!receiptId) throw new Error('completion returned no receipt');
      const { receipt } = await api<{ receipt: Receipt }>(`/api/receipts/${encodeURIComponent(receiptId)}`);

      // Deterministic replay: verify the identical receipt twice.
      const first = await api<{ status: string; verdict: string; checks: unknown }>('/api/verify/receipt', {
        method: 'POST',
        body: { receipt },
      });
      const second = await api<{ status: string; verdict: string; checks: unknown }>('/api/verify/receipt', {
        method: 'POST',
        body: { receipt },
      });
      const digestOf = async (r: { status: string; verdict: string; checks: unknown }): Promise<string> =>
        sha256Hex(JSON.stringify([r.status, r.verdict, r.checks]));
      const [d1, d2] = [await digestOf(first), await digestOf(second)];
      const deterministic = d1 === d2 && first.status === second.status;
      setStep(
        'replay',
        deterministic ? 'done' : 'fail',
        deterministic
          ? `identical on both runs · digest ${shortId(d1, 10, 6)}`
          : 'results differ between runs — refuse settlement',
      );
      if (!deterministic) throw new Error('replay diverged');

      // Daily anchor over today's receipts.
      const { anchor } = await api<{ anchor: { count: number; root: string } }>('/api/anchor');
      const check = await api<{ valid: boolean }>('/api/anchor/verify', { method: 'POST', body: { anchor } });
      setStep(
        'anchor',
        check.valid ? 'done' : 'fail',
        `${anchor.count} receipts · root ${shortId(anchor.root, 10, 6)} · verify ${check.valid ? 'PASS' : 'FAIL'}`,
      );
      if (!check.valid) throw new Error('anchor verification failed');

      setRunPill({ text: 'PASS', kind: 'allow' });
      setRunNote(
        <>
          Receipt <code>{shortId(receiptId, 16, 6)}</code> authorized before settlement, replayed identically,
          and folded into today&rsquo;s anchor. Open it in the{' '}
          <a href={`/verify?id=${encodeURIComponent(receiptId)}`}>verifier</a> or the{' '}
          <a href="/attack">attack lab</a>.
        </>,
      );
    } catch (err) {
      setRunPill({ text: 'BLOCK', kind: 'block' });
      setRunNote(err instanceof Error ? err.message : 'demo run failed');
    } finally {
      setRunning(false);
    }
  }, [authorize, completeSandbox, payWithPiWallet, running, setStep, signIn]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const loaded = await loadConfig();
      if (!alive) return;
      cfgRef.current = loaded;
      setCfg(loaded);
      const live = loaded?.mode === 'live';
      const piBrowser = piBridgeLikely();
      const sdkPresent = Boolean(window.CGPi?.sdkLoaded?.());
      // Sandbox flag from the real environment: Pi Sandbox or a sandbox
      // server -> true; production URL inside Pi Browser -> false.
      initPiForMode(loaded);
      setEnvPill({ text: live ? 'LIVE' : 'SANDBOX', kind: live ? 'allow' : 'unknown' });
      setEnvDetail(
        `System mode: ${loaded?.mode || 'unreachable'} · Pi Browser: ${piBrowser ? 'yes' : 'no'} · Pi SDK: ${
          sdkPresent ? 'loaded' : 'not loaded'
        } · ` +
          (piBrowser
            ? 'payments run through the Pioneer wallet via Pi.createPayment.'
            : live ? 'Pi sign-in is unavailable here — open this app inside Pi Browser (or the Pi Sandbox) to sign in with Pi. No token was sent to the system.' : 'payments run through the sandbox lane — the same system calls, no Pi credentials involved.'),
      );
      setSignNote(
        live
          ? 'Live mode: the access token is verified against the Pi Platform API.'
          : 'Sandbox sign-in verifies nothing against Pi and says so.',
      );
      if (piBrowser && !autoTried.current) {
        autoTried.current = true;
        // Inside Pi Browser / Pi Sandbox the real Pi sign-in starts immediately.
        try {
          await signIn();
        } catch (err) {
          if (alive) setSignNote(err instanceof Error ? err.message : 'Pi sign-in failed');
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [signIn]);

  return (
    <PageChrome footer="none" extraLinks={[{ href: '/demo', label: 'Judge demo' }]}>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Pi Browser DApp · two-minute proof
            </span>
            <h1>Authorize first. Settle second. Replay anytime.</h1>
            <p>
              One run through the whole claim: a payment intent is authorized deterministically{' '}
              <em>before</em> any settlement, the sealed receipt re-verifies identically on replay, and the
              day&rsquo;s receipts fold into one anchor root. In Pi Browser this uses your wallet; everywhere
              else it drives the same system calls through the sandbox lane, and says so.
            </p>
          </div>

          <div className="split split-single">
            <div className="stack">
              <section className="card">
                <div className="card-hd">
                  <h3>1 · Environment</h3>
                  <span id="env-pill" className={`pill pill-identity ${pillCls(envPill.kind)}`}>
                    {envPill.text}
                  </span>
                </div>
                <p className="small" id="env-detail">
                  {envDetail}
                </p>
                <div className="flex">
                  {!user && (
                    <button
                      className="btn btn-ghost"
                      id="btn-signin"
                      onClick={() =>
                        void signIn().catch((err: unknown) =>
                          setSignNote(err instanceof Error ? err.message : 'sign-in failed'),
                        )
                      }
                    >
                      Sign in with Pi
                    </button>
                  )}
                  <span className="tiny dim" id="sign-note">
                    {signNote}
                  </span>
                </div>
              </section>

              <section className="card">
                <div className="card-hd">
                  <h3>2 · The run</h3>
                  <span id="run-pill" className={pillCls(runPill.kind)}>
                    {runPill.text}
                  </span>
                </div>
                <ol className="steps" id="steps">
                  {STEP_DEFS.map((s) => {
                    const st = steps[s.id] as (Step & { status?: StepStatus }) | undefined;
                    return (
                      <li key={s.id} data-step={s.id} data-state={st?.status || 'idle'}>
                        <span>
                          {s.label}
                          {st?.detail ? ` — ${st.detail}` : ''}
                        </span>
                      </li>
                    );
                  })}
                </ol>
                <div className="flex mt-14">
                  <button className="btn btn-primary" id="btn-run" disabled={running} onClick={() => void runDemo()}>
                    Run the full demo
                  </button>
                  <a className="btn btn-ghost" href="/app">
                    Open the full checkout
                  </a>
                </div>
                <p className="small" id="run-note">
                  {runNote}
                </p>
              </section>

              <section className="card">
                <div className="card-hd">
                  <h3>3 · Use it in your Pi app</h3>
                  <span className="tiny dim mono">coreguard-verify-sdk</span>
                </div>
                <pre className="code">
                  {`import { verifyPiTransaction, replayPiVerification }
  from "coreguard-verify-sdk";

const r = verifyPiTransaction({
  receipt, issuerPublicKeys: [ISSUER_KEY], nowSeconds,
});
if (r.decision !== "PASS") return refuse(r); // fail closed

const replay = replayPiVerification({ receipt, issuerPublicKeys, nowSeconds });
// replay.deterministic === true, every time, on any machine.
// PASS proves authorization — executionProof stays NOT_INCLUDED.`}
                </pre>
                <p className="small">
                  Zero dependencies, browser + Node. See <code>sdk/README.md</code> in the repo and{' '}
                  <code>docs/HACKATHON.md</code> for the evidence map behind every claim on this page.
                </p>
                <div className="flex mt-14" style={{ gap: 10, alignItems: 'center' }}>
                  <button className="btn btn-ghost btn-sm" disabled={adBusy} onClick={() => void watchAd()}>
                    {adBusy ? 'Showing ad…' : 'Watch a rewarded ad'}
                  </button>
                  <span className="tiny dim">{adNote || 'Reward is granted only after Pi mediator confirms system-side.'}</span>
                </div>
              </section>
            </div>
          </div>
        </div>
      </main>
      <footer className="foot">
        <div className="wrap">
          <span>Pi-only settlement · world-readable evidence · no revenue or partners claimed</span>
        </div>
      </footer>
    </PageChrome>
  );
}
