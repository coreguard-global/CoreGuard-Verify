/* Attack lab: run one scenario, render the evidence. */

import React, { useEffect, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { ChecksTable, Pill, ReceiptBlock, Stamp } from '../components/bits';
import { api, shortId, toast } from '../lib/api';
import type { Check, Receipt } from '../lib/types';

interface Scenario {
  id: string;
  tag: string;
  title: string;
  stage: string;
  expected: string;
}

interface AttackResult {
  verdict: string;
  title: string;
  reason?: string;
  expected: string;
  lane: string;
  naive: string;
  explain: string;
  checks: Check[];
  receipt: Receipt;
}

export default function AttackPage() {
  const [scenarios, setScenarios] = useState<Scenario[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [result, setResult] = useState<AttackResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const data = await api<{ scenarios: Scenario[] }>('/api/attack/scenarios');
        if (alive) setScenarios(data.scenarios);
      } catch (err) {
        if (alive) setLoadError(err instanceof Error ? err.message : 'Could not load scenarios');
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const run = async (id: string) => {
    if (runningId) return;
    setRunningId(id);
    setRunError(null);
    try {
      const r = await api<AttackResult>(`/api/attack/${encodeURIComponent(id)}`, { method: 'POST' });
      setResult(r);
      toast(`${r.verdict} — ${r.title}`, r.verdict === 'ALLOW' ? 'ok' : '');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Attack run failed';
      toast(message, 'error');
      setRunError(message);
      setResult(null);
    } finally {
      setRunningId(null);
    }
  };

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Attack lab · sandbox lane
            </span>
            <h1>Try to steal from the store.</h1>
            <p>
              Each button runs a real attempt against the same policy engine the payment flow uses — rewritten
              amount, swapped payee, replayed authorization, dead verifier. Nothing here moves funds; the point
              is what the receipt says afterwards.
            </p>
          </div>

          <div className="split split-attack">
            <div className="stack-sm" id="scenario-list">
              {loadError ? (
                <div className="card">
                  <p className="small" style={{ color: 'var(--block)' }}>
                    {loadError}
                  </p>
                </div>
              ) : !scenarios ? (
                <div className="card">
                  <p className="small muted">Loading scenarios…</p>
                </div>
              ) : (
                scenarios.map((s) => (
                  <button
                    key={s.id}
                    className="scenario"
                    data-id={s.id}
                    style={{ opacity: runningId && runningId !== s.id ? 0.55 : 1 }}
                    disabled={Boolean(runningId)}
                    onClick={() => void run(s.id)}
                  >
                    <span className="tag">{s.tag}</span>
                    <h3>{s.title}</h3>
                    <span className="tiny dim">
                      {s.stage === 'authorization' ? 'refused before the wallet opens' : 'refused during execution'}
                    </span>
                    <span className="flex-between mt-8">
                      <Pill verdict={s.expected} />
                      <span className="tiny" style={{ color: 'var(--orange-hi)' }}>
                        run →
                      </span>
                    </span>
                  </button>
                ))
              )}
            </div>

            <div className="stack">
              <div className="card" id="result-card">
                <div className="card-hd">
                  <h3>Result</h3>
                  <span className="tiny dim mono" id="result-lane">
                    {result ? `${result.lane} · funds moved: none` : 'idle'}
                  </span>
                </div>
                <div id="result-body">
                  {runError ? (
                    <p className="small" style={{ color: 'var(--block)' }}>
                      {runError}
                    </p>
                  ) : result ? (
                    <>
                      <div className="flex-between mb-14 flex-wrap">
                        <Stamp verdict={result.verdict} />
                        <div className="result-meta">
                          <span className="label">Attempt</span>
                          <span className="value">{result.title}</span>
                        </div>
                      </div>
                      <p className="small mb-14">
                        <strong>Verdict:</strong> <span className="muted">{result.reason}</span>
                      </p>
                      <p className="tiny dim mb-14 mono">
                        expected {result.expected} · received {result.verdict}{' '}
                        {result.expected === result.verdict ? '✓' : '✗'}
                      </p>
                      <div
                        className="card"
                        style={{ padding: 14, background: 'rgba(255,194,75,.04)', borderColor: 'rgba(255,194,75,.22)' }}
                      >
                        <div className="tiny mono dim" style={{ letterSpacing: '.1em' }}>
                          WITHOUT THIS LAYER
                        </div>
                        <p className="small mt-8" style={{ color: '#ffe0a3' }}>
                          {result.naive}
                        </p>
                      </div>
                      <div className="card-hd mt-22">
                        <h3>Checks</h3>
                        <span className="tiny dim mono">
                          {result.checks.filter((c) => c.pass).length}/{result.checks.length} passed
                        </span>
                      </div>
                      <ChecksTable checks={result.checks} />
                      <div className="card-hd mt-22">
                        <h3>Why it matters</h3>
                      </div>
                      <p className="small muted">{result.explain}</p>
                    </>
                  ) : (
                    <>
                      <p className="small muted">
                        Run an attack to see the verdict, the failing check and the sealed receipt it produces.
                      </p>
                      <div className="grid grid-3 mt-14">
                        <div className="kpi">
                          <span className="label">Attack</span>
                          <span className="value" style={{ fontSize: 15 }}>
                            —
                          </span>
                        </div>
                        <div className="kpi">
                          <span className="label">Verdict</span>
                          <span className="value" style={{ fontSize: 15 }}>
                            —
                          </span>
                        </div>
                        <div className="kpi">
                          <span className="label">Funds moved</span>
                          <span className="value" style={{ fontSize: 15 }}>
                            none
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="card">
                <div className="card-hd">
                  <h3>Receipt produced by the attempt</h3>
                  <a className="tiny" href="/verify.html">
                    verifier →
                  </a>
                </div>
                <div id="result-receipt">
                  {result?.receipt ? (
                    <>
                      <ReceiptBlock receipt={result.receipt} />
                      <div className="flex-between mt-14 flex-wrap">
                        <a className="tiny" href={`/verify.html?id=${encodeURIComponent(result.receipt.receiptId)}`}>
                          verify this receipt independently →
                        </a>
                        <span className="tiny dim mono">{shortId(result.receipt.receiptId, 14, 5)}</span>
                      </div>
                    </>
                  ) : (
                    <p className="small muted">No receipt yet.</p>
                  )}
                </div>
              </div>

              <div className="note" data-i18n-html="attack.note">
                <strong>Read this honestly.</strong> These attacks run against the sandbox lane with injected
                faults. They prove the policy and receipt logic, not a live mainnet incident. Every result
                states which lane it came from.
              </div>
            </div>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
