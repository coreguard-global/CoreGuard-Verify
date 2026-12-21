/* Owner administration — rendered only with data when the server-verified
 * Pi session belongs to the configured owner username. The tab itself is
 * hidden for everyone else (Layout), and this page shows a restricted
 * notice instead of any metric when the server says 403. */

import React, { useEffect, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { api, toast } from '../lib/api';
import { loadConfig, signInWithPi } from '../lib/session';
import type { SessionUser } from '../lib/types';

interface AdminOverview {
  admin: { username: string };
  metrics: {
    knownPioneers: number;
    installmentPlans: number;
    totalInstallmentValuePi: string;
    outstandingPi: string;
    directDealsAwaiting: number;
    peopleWithOutstanding: number;
  };
  people: Array<{ username: string; outstandingPi: string; plans: number }>;
  bnplReserveUsd: string;
  bnplOpenValueUsd: string;
  reserveStatus: string;
  partnersProgram?: {
    foundingSlotsUsed: number;
    foundingSlotsLeft: number;
    partners: Array<{ merchantId: string; model: string; tier: string; slot: number; feeWaived: boolean }>;
  };
  revenue?: { accruals: number; settledPi: number; accruedPi: number };
  settlement?: { cgPoints?: { points: string } };
}

type ViewState = 'loading' | 'signin' | 'restricted' | 'ok';

export default function AdminPage() {
  const [view, setView] = useState<ViewState>('loading');
  const [data, setData] = useState<AdminOverview | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const me = await api<{ user: SessionUser | null }>('/api/me');
      if (!me.user) {
        setView('signin');
        return;
      }
      const overview = await api<AdminOverview>('/api/admin/overview');
      setData(overview);
      setView('ok');
    } catch (err) {
      const status = (err as { status?: number })?.status;
      setView(status === 401 ? 'signin' : 'restricted');
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signIn = async () => {
    setBusy(true);
    try {
      const cfg = await loadConfig();
      await signInWithPi({ cfg, scopes: ['username', 'payments', 'wallet_address', 'in_app_notifications'] });
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Sign-in failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <h1>App administration</h1>
            <p>Owner dashboard — visible only to eslamheshamX.</p>
          </div>

          {view === 'loading' && <p className="small muted">Loading administration…</p>}

          {view === 'signin' && (
            <section className="card">
              <p className="small muted">Sign in with the owner Pi account to open the dashboard.</p>
              <button type="button" className="btn btn-primary mt-14" disabled={busy} onClick={() => void signIn()}>
                {busy ? 'Signing in…' : 'Sign in with Pi'}
              </button>
            </section>
          )}

          {view === 'restricted' && (
            <section className="card">
              <p className="small muted">This page is restricted to the app owner.</p>
            </section>
          )}

          {view === 'ok' && data && (
            <>
              <div className="grid grid-3">
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">Known Pioneers</span>
                    <span className="value">{data.metrics.knownPioneers}</span>
                  </div>
                </div>
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">Installment plans</span>
                    <span className="value">{data.metrics.installmentPlans}</span>
                  </div>
                </div>
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">Total installment value</span>
                    <span className="value">{data.metrics.totalInstallmentValuePi} Pi</span>
                  </div>
                </div>
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">Outstanding now</span>
                    <span className="value">{data.metrics.outstandingPi} Pi</span>
                  </div>
                </div>
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">Open BNPL value</span>
                    <span className="value">${data.bnplOpenValueUsd}</span>
                  </div>
                </div>
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">Reserve status</span>
                    <span className="value">{data.reserveStatus}</span>
                  </div>
                </div>
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">Direct deals awaiting</span>
                    <span className="value">{data.metrics.directDealsAwaiting}</span>
                  </div>
                </div>
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">Founding partners</span>
                    <span className="value">{data.partnersProgram?.foundingSlotsUsed ?? 0}/5</span>
                  </div>
                </div>
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">Revenue settled (Pi)</span>
                    <span className="value">{data.revenue?.settledPi ?? 0}</span>
                  </div>
                </div>
                <div className="card card-tight">
                  <div className="kpi">
                    <span className="label">CG Points issued</span>
                    <span className="value">{data.settlement?.cgPoints?.points ?? '0'}</span>
                  </div>
                </div>
              </div>

              <section className="card mt-14">
                <div className="card-hd">
                  <h3>Partner program — live</h3>
                  <span className="pill pill-orange">{data.partnersProgram?.foundingSlotsLeft ?? 0} founding slots left</span>
                </div>
                {(data.partnersProgram?.partners?.length ?? 0) === 0 ? (
                  <p className="small muted">No partners yet. The first five settlement profiles get FOUNDING tier (zero fees forever).</p>
                ) : (
                  <div className="table-wrap">
                    <table className="matrix table-api">
                      <thead>
                        <tr>
                          <th>Slot</th>
                          <th>Store</th>
                          <th>Model</th>
                          <th>Tier</th>
                          <th>Fees</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(data.partnersProgram?.partners || []).map((p) => (
                          <tr key={p.merchantId + p.slot}>
                            <td>#{p.slot}</td>
                            <td>{p.merchantId}</td>
                            <td>{p.model}</td>
                            <td>{p.tier}</td>
                            <td>{p.feeWaived ? 'waived (founding)' : 'standard'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="card mt-14">
                <div className="card-hd">
                  <h3>Who owes what</h3>
                </div>
                {data.people.length === 0 ? (
                  <p className="small muted">No outstanding balances right now.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="matrix table-api">
                      <thead>
                        <tr>
                          <th>Pioneer</th>
                          <th>Outstanding (Pi)</th>
                          <th>Plans</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.people.map((person) => (
                          <tr key={person.username}>
                            <td>{person.username}</td>
                            <td>{person.outstandingPi}</td>
                            <td>{person.plans}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </main>
    </PageChrome>
  );
}
