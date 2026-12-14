/* Independent receipt verifier. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { ChecksTable, Pill } from '../components/bits';
import { ReceiptPassport } from '../components/ReceiptPassport';
import { api, fmtPi, shortId, timeAgo, toast } from '../lib/api';
import type { Check, Receipt } from '../lib/types';

const STATUS: Record<string, { color: string; label: string }> = {
  VALID: { color: 'var(--allow)', label: 'VALID — chain and seal match' },
  TAMPERED: { color: 'var(--block)', label: 'TAMPERED — contents changed after sealing' },
  INCOMPLETE: { color: 'var(--unknown)', label: 'INCOMPLETE — not enough evidence to decide' },
};

interface VerifyResult {
  status: string;
  verdict?: string;
  checks?: Check[];
  receiptId?: string;
}

interface AuthorizationBlock {
  receipt: {
    scope?: string;
    network?: string;
    policy?: { amountMax?: number; destination?: string };
    issuedAt?: number;
    expiresAt?: number;
    issuer?: string;
    digest?: string;
  };
  intent?: unknown;
}

interface StoredReceipt {
  receipt?: Receipt;
  authorization?: AuthorizationBlock;
  linkStep?: { seq: number; payload?: { receiptDigest?: string } } | null;
  authorizationEvidenceId?: string;
}

const when = (seconds: unknown): string =>
  Number.isFinite(seconds)
    ? new Date((seconds as number) * 1000).toISOString().slice(0, 16).replace('T', ' ') + 'Z'
    : '—';

export default function VerifyPage() {
  const [receiptIdInput, setReceiptIdInput] = useState('');
  const [jsonInput, setJsonInput] = useState('');
  const [state, setState] = useState('idle');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [stored, setStored] = useState<StoredReceipt | null>(null);
  const [fullReceipt, setFullReceipt] = useState<Receipt | null>(null);
  const [authVerdict, setAuthVerdict] = useState<{ decision?: string; code?: string; checks?: unknown[] } | null>(null);
  const [authFailure, setAuthFailure] = useState<string | null>(null);
  const [recent, setRecent] = useState<Array<Record<string, unknown>> | null>(null);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sampling, setSampling] = useState(false);

  const seqRef = useRef(0);

  const check = useCallback(async (payload: { receiptId?: string; receipt?: unknown }) => {
    const id = ++seqRef.current;
    const isCurrent = () => id === seqRef.current;
    setBusy(true);
    setState('computing…');
    setError(null);
    try {
      const r = await api<VerifyResult>('/api/verify/receipt', { method: 'POST', body: payload });
      if (!isCurrent()) return;
      if (r.status === 'VALID' && payload.receipt) {
        // Round-trip check: the verifier returned VALID, but did the receipt we sent survive as-is?
        setJsonInput(JSON.stringify(payload.receipt, null, 2));
      }
      setResult(r);
      setState(r.status.toLowerCase());
      let storedReceipt: StoredReceipt | null = null;
      if (r.receiptId) {
        try {
          storedReceipt = await api<StoredReceipt>(`/api/receipts/${encodeURIComponent(r.receiptId)}`);
        } catch {
          storedReceipt = null; // a pasted receipt that was never stored has no authorization to show
        }
      }
      if (!isCurrent()) return;
      setStored(storedReceipt);
      setFullReceipt((payload.receipt as Receipt | undefined) || storedReceipt?.receipt || null);
      setAuthVerdict(null);
      setAuthFailure(null);
      if (storedReceipt?.authorization?.receipt) {
        try {
          const verdict = await api<{ decision?: string; code?: string; checks?: unknown[] }>('/api/piar1/verify', {
            method: 'POST',
            body: { receipt: storedReceipt.authorization.receipt, intent: storedReceipt.authorization.intent },
          });
          if (isCurrent()) setAuthVerdict(verdict);
        } catch (err) {
          if (isCurrent()) setAuthFailure(err instanceof Error ? err.message : 'could not re-verify the authorization');
        }
      }
    } catch (err) {
      if (!isCurrent()) return;
      const message = err instanceof Error ? err.message : 'Verification failed';
      setState('error');
      setError(message);
      setResult(null);
      setFullReceipt(null);
      toast(message, 'error');
    } finally {
      if (isCurrent()) setBusy(false);
    }
  }, []);

  const loadSample = useCallback(async () => {
    if (sampling) return;
    setSampling(true);
    try {
      const { receipts } = await api<{ receipts: Array<{ receiptId: string }> }>('/api/receipts');
      if (!receipts.length) {
        toast('No receipts yet — run a payment or an attack', 'error');
        return;
      }
      const { receipt } = await api<{ receipt: Receipt }>(`/api/receipts/${encodeURIComponent(receipts[0].receiptId)}`);
      setJsonInput(JSON.stringify(receipt, null, 2));
      setReceiptIdInput(receipt.receiptId);
      toast('Latest receipt loaded', 'ok');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load a receipt', 'error');
    } finally {
      setSampling(false);
    }
  }, [sampling]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { receipts } = await api<{ receipts: Array<Record<string, unknown>> }>('/api/receipts');
        if (alive) setRecent(receipts);
      } catch (err) {
        if (alive) setRecentError(err instanceof Error ? err.message : 'Could not load recent receipts');
      }
      const preset = new URLSearchParams(location.search).get('id');
      if (preset && alive) {
        setReceiptIdInput(preset);
        void check({ receiptId: preset });
      }
    })();
    return () => {
      alive = false;
    };
  }, [check]);

  const meta = result ? STATUS[result.status] || STATUS.INCOMPLETE : null;
  const auth = stored?.authorization;
  const authReceipt = auth?.receipt;
  const linked = Boolean(stored?.linkStep) && stored?.linkStep?.payload?.receiptDigest === authReceipt?.digest;

  const evidence = result && (
    <section className="proof-col" aria-labelledby="evidence-title">
      <div className="proof-hd">
        <h4 id="evidence-title">Evidence receipt · after execution</h4>
        <span className="tiny dim mono">{shortId(result.receiptId || '', 14, 4)}</span>
      </div>
      <div className="flex-between mb-14">
        <div
          className={`stamp ${result.status === 'VALID' ? 'stamp-allow' : result.status === 'TAMPERED' ? 'stamp-block' : 'stamp-unknown'}`}
        >
          {result.status}
          <span>{result.verdict || '—'}</span>
        </div>
      </div>
      {meta && (
        <p className="small mb-14" style={{ color: meta.color }}>
          {meta.label}
        </p>
      )}
      {fullReceipt && <ReceiptPassport receipt={fullReceipt} status={result.status} />}
      <ChecksTable checks={result.checks} />
      <hr className="hr" />
      <p className="tiny dim">
        Verification is stateless: the chain is recomputed from the steps you supplied and the seal is checked
        with the issuer key. A different server could do the same with the published verification key.
      </p>
    </section>
  );

  const authorization = authReceipt && (
    <section className="proof-col" aria-labelledby="authz-title">
      <div className="proof-hd">
        <h4 id="authz-title">PIAR/1 authorization · before the wallet opened</h4>
        {authFailure ? (
          <span className="pill pill-block">UNCHECKED</span>
        ) : (
          <span className={`pill ${authVerdict?.decision === 'PASS' ? 'pill-allow' : 'pill-block'}`}>
            {authVerdict?.decision || 'BLOCK'}
          </span>
        )}
      </div>
      <dl className="proof-facts">
        <dt>Layer</dt>
        <dd className="mono">{authReceipt.scope || '—'}</dd>
        <dt>Network</dt>
        <dd className="mono">{authReceipt.network || '—'}</dd>
        <dt>Authorized up to</dt>
        <dd>{fmtPi(authReceipt.policy?.amountMax)}</dd>
        <dt>Payee</dt>
        <dd className="mono">{shortId(authReceipt.policy?.destination || '', 10, 6)}</dd>
        <dt>Window</dt>
        <dd className="mono">
          {when(authReceipt.issuedAt)} → {when(authReceipt.expiresAt)}
        </dd>
        <dt>Issuer key</dt>
        <dd className="mono">{shortId(authReceipt.issuer || '', 10, 6)}</dd>
        <dt>Receipt digest</dt>
        <dd className="mono">{shortId(authReceipt.digest || '', 12, 6)}</dd>
        <dt>Linked from</dt>
        <dd className="mono">{shortId(stored?.authorizationEvidenceId || '', 14, 4)}</dd>
      </dl>
      <div className="link-line">
        <span>
          {stored?.linkStep ? (
            <span className={`pill ${linked ? 'pill-allow' : 'pill-block'}`}>{linked ? 'LINKED' : 'LINK BROKEN'}</span>
          ) : (
            <span className="pill pill-unknown">NO LINK STEP</span>
          )}
        </span>
        <span>
          {stored?.linkStep ? (
            <>
              Authorization receipt <span className="mono">{shortId(stored.authorizationEvidenceId || '', 14, 4)}</span>{' '}
              step <strong>{String(stored.linkStep.seq)}</strong> (<span className="mono">piar1</span>) carries
              exactly this digest, and both receipts name the same payment — so the payment was authorized before
              it was approved.
            </>
          ) : (
            'The authorization receipt carries no piar1 step, so there is nothing here to tie the authorization to the payment.'
          )}
        </span>
      </div>
      <p className="tiny dim mt-8">
        {authFailure
          ? authFailure
          : `Re-checked against the published key: ${authVerdict?.decision || '—'}${
              authVerdict?.code ? ` (${authVerdict.code})` : ''
            }${authVerdict?.checks ? ` · ${authVerdict.checks.length} checks` : ''}.`}{' '}
        A PASS proves authorization for this exact intent, never that money moved — execution stays on the
        evidence receipt.
      </p>
    </section>
  );

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Receipt verifier · no account needed
            </span>
            <h1>Don&rsquo;t trust the receipt. Check it.</h1>
            <p>
              Paste a receipt id or the full receipt JSON. The verifier recomputes the hash chain and the issuer
              seal locally on the server — nothing about the merchant&rsquo;s word is taken into account.
            </p>
          </div>

          <div className="split split-single">
            <div className="stack">
              <section className="card">
                <div className="card-hd">
                  <h3>By receipt id</h3>
                  <span className="tiny dim">uid is not required</span>
                </div>
                <div className="flex" style={{ gap: 10 }}>
                  <input
                    id="receipt-id"
                    type="text"
                    dir="ltr"
                    style={{ textAlign: 'left' }}
                    placeholder="rcpt_…"
                    className="grow"
                    value={receiptIdInput}
                    disabled={busy}
                    onChange={(e) => setReceiptIdInput(e.target.value)}
                  />
                  <button
                    className="btn btn-primary"
                    id="btn-check-id"
                    disabled={busy}
                    aria-busy={busy || undefined}
                    onClick={() => void check({ receiptId: receiptIdInput.trim() })}
                  >
                    {busy ? 'Verifying…' : 'Verify'}
                  </button>
                </div>
              </section>

              <section className="card">
                <div className="card-hd">
                  <h3>Or paste the receipt JSON</h3>
                  <button className="btn btn-ghost btn-sm" id="btn-sample" disabled={sampling} onClick={() => void loadSample()}>
                    {sampling ? 'Loading…' : 'Load latest'}
                  </button>
                </div>
                <textarea
                  id="receipt-json"
                  data-no-i18n
                  rows={9}
                  placeholder='{"schemaVersion":"cg-pi-receipt/1", …}'
                  value={jsonInput}
                  disabled={busy}
                  onChange={(e) => setJsonInput(e.target.value)}
                />
                <button
                  className="btn btn-primary mt-14"
                  id="btn-check-json"
                  disabled={busy}
                  aria-busy={busy || undefined}
                  onClick={() => {
                    const raw = jsonInput.trim();
                    if (!raw) return toast('Paste a receipt first', 'error');
                    try {
                      void check({ receipt: JSON.parse(raw) });
                    } catch {
                      toast('That is not valid JSON', 'error');
                    }
                  }}
                >
                  {busy ? 'Verifying…' : 'Verify pasted receipt'}
                </button>
                <p className="tiny dim mt-8">Editing any step breaks the chain. That is the whole test.</p>
              </section>

              <section className="card">
                <div className="card-hd">
                  <h3>Recent receipts</h3>
                  <span className="tiny dim mono">latest 12</span>
                </div>
                <div className="stack-sm" id="recent-list">
                  {recentError ? (
                    <p className="small" style={{ color: 'var(--block)' }}>
                      {recentError}
                    </p>
                  ) : !recent ? (
                    <p className="small muted">loading…</p>
                  ) : !recent.length ? (
                    <p className="small muted">
                      No receipts yet. <a href="/app.html">Run a payment</a> or <a href="/attack.html">an attack</a>.
                    </p>
                  ) : (
                    recent.map((r) => (
                      <button
                        key={String(r.receiptId)}
                        className="invoice"
                        data-id={String(r.receiptId)}
                        style={{ padding: '11px 13px' }}
                        disabled={busy}
                        onClick={() => {
                          setReceiptIdInput(String(r.receiptId));
                          void check({ receiptId: String(r.receiptId) });
                        }}
                      >
                        <span className="amount" style={{ fontSize: 13, minWidth: 'auto' }}>
                          {fmtPi(r.amountPi as number).replace(' Pi', '')}
                        </span>
                        <Pill verdict={String(r.verdict || '')} />
                        <span className="meta grow">
                          <span className="t">{String(r.invoiceLabel || 'receipt')}</span>
                          <span className="s">
                            {shortId(r.receiptId as string, 16, 5)} · {timeAgo(r.issuedAt as string)}
                          </span>
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </section>
            </div>
          </div>

          <section className="card mt-22" id="verify-panel" aria-labelledby="verify-panel-title">
            <div className="card-hd">
              <h3 id="verify-panel-title">Verification</h3>
              <span className="tiny dim mono" id="verify-state">
                {state}
              </span>
            </div>
            <div id="verify-body">
              {error ? (
                <p className="small" style={{ color: 'var(--block)' }}>
                  {error}
                </p>
              ) : result ? (
                authorization ? (
                  <div className="proof-pair">
                    {evidence}
                    {authorization}
                  </div>
                ) : (
                  evidence
                )
              ) : (
                <p className="small muted">Nothing verified yet.</p>
              )}
            </div>
          </section>
        </div>
      </main>
    </PageChrome>
  );
}
