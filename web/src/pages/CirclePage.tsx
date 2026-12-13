/* Savings circles (جمعية/تحويش): documented rotating contributions in Pi. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageChrome, ModeChip } from '../components/Layout';
import { api, fmtPi, toast } from '../lib/api';
import { initPiForMode, loadConfig, piBridgeLikely, signInWithPi } from '../lib/session';
import type { SessionUser } from '../lib/types';

interface Contribution {
  username: string;
  invoiceId: string;
  amountPi: number;
  status: string;
}

interface Round {
  seq: number;
  recipientUsername: string;
  dueDate: string;
  status: string;
  contributions: Contribution[];
  paidCount?: number;
  contributionCount?: number;
}

interface Circle {
  id: string;
  title: string;
  organizerUsername: string;
  contributionPi: number;
  intervalDays: number;
  members: string[];
  rounds: Round[];
  status: string;
  completedRounds?: number;
  roundCount?: number;
  guaranteeFundPi?: number;
  guaranteeAvailablePi?: number;
  guaranteeUsedPi?: number;
  guaranteeDeposits?: Array<{ username: string; invoiceId: string; amountPi: number }>;
}

export default function CirclePage() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [circles, setCircles] = useState<Circle[] | null>(null);
  const [title, setTitle] = useState('');
  const [membersText, setMembersText] = useState('');
  const [contribution, setContribution] = useState('');
  const [roundsInput, setRoundsInput] = useState('');
  const [intervalDays, setIntervalDays] = useState(30);
  const [creating, setCreating] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const cfgRef = useRef<Awaited<ReturnType<typeof loadConfig>>>(null);

  const load = useCallback(async () => {
    try {
      const { circles: rows } = await api<{ circles: Circle[] }>('/api/circles/mine');
      setCircles(rows);
    } catch {
      setCircles(null);
    }
  }, []);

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

  useEffect(() => {
    if (user) void load();
  }, [user, load]);

  const create = useCallback(async () => {
    if (!user) return toast('Sign in with Pi first', 'error');
    const members = membersText.split(/[\s,]+/).map((m) => m.trim()).filter(Boolean);
    const contributionPi = Number(contribution);
    if (!title.trim()) return toast('Give the circle a name', 'error');
    if (members.length < 2 || members.length > 20) return toast('List 2 to 20 Pi usernames (one per line or comma-separated)', 'error');
    if (!Number.isFinite(contributionPi) || contributionPi <= 0) return toast('Write the per-round contribution in Pi', 'error');
    setCreating(true);
    try {
      await api('/api/circles', {
        method: 'POST',
        body: {
          title: title.trim(),
          members,
          contributionPi,
          rounds: roundsInput.trim() ? Number(roundsInput) : undefined,
          intervalDays,
        },
      });
      toast('Circle created — open the first round when the members are ready', 'ok');
      setTitle('');
      setMembersText('');
      setContribution('');
      setRoundsInput('');
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create the circle', 'error');
    } finally {
      setCreating(false);
    }
  }, [user, title, membersText, contribution, roundsInput, intervalDays, load]);

  const openRound = useCallback(
    async (circleId: string, seq: number) => {
      try {
        await api(`/api/circles/${circleId}/rounds/${seq}/open`, { method: 'POST' });
        toast(`Round ${seq} opened — contribution invoices are live`, 'ok');
        await load();
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Could not open the round', 'error');
      }
    },
    [load],
  );

  const me = user?.username || '';

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              <span>Savings circle ·</span> <ModeChip prefix />
            </span>
            <h1>The circle everyone can verify.</h1>
            <p>
              A rotating savings circle in Pi — documented. Each round opens with one contribution invoice per
              member; settled receipts mark who paid, and a round counts complete only when every contribution
              has settled. The organizer pays out between members — the record here proves who paid into which
              round, so nobody&rsquo;s share disappears into chat screenshots.
            </p>
          </div>

          <div className="grid grid-3 mb-14">
            <div className="card card-tight">
              <h3 style={{ fontSize: 15 }}>1 · Form the circle</h3>
              <p className="small muted mt-8">Pi usernames, a contribution per round, weekly or monthly rounds.</p>
            </div>
            <div className="card card-tight">
              <h3 style={{ fontSize: 15 }}>2 · Open each round</h3>
              <p className="small muted mt-8">The organizer opens a round; every member gets their own Pi invoice link.</p>
            </div>
            <div className="card card-tight">
              <h3 style={{ fontSize: 15 }}>3 · Receipts seal it</h3>
              <p className="small muted mt-8">A round completes only when all contributions settled — the pot&rsquo;s turn is proven.</p>
            </div>
          </div>

          <div className="split">
            <div className="stack">
              <section className="card">
                <div className="card-hd">
                  <h3>Start a circle</h3>
                  {!user && (
                    <button className="btn btn-ghost btn-sm" disabled={signingIn} onClick={() => void signIn()}>
                      {signingIn ? 'Connecting to Pi…' : 'Sign in with Pi'}
                    </button>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="circle-title">Circle name</label>
                  <input id="circle-title" type="text" maxLength={120} placeholder="Family circle — 10 Pi a month" value={title} onChange={(e) => setTitle(e.target.value)} />
                </div>
                <div className="field mt-14">
                  <label htmlFor="circle-members">Members — Pi usernames, one per line</label>
                  <textarea id="circle-members" rows={4} placeholder={'username_one\nusername_two'} value={membersText} onChange={(e) => setMembersText(e.target.value)} />
                </div>
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="circle-contribution">Contribution per round (Pi)</label>
                    <input id="circle-contribution" type="number" min="0.01" step="0.01" placeholder="10" value={contribution} onChange={(e) => setContribution(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="circle-rounds">Rounds (leave empty = one per member)</label>
                    <input id="circle-rounds" type="number" min="1" max="36" placeholder={String(Math.max(2, membersText.split(/[\s,]+/).filter(Boolean).length))} value={roundsInput} onChange={(e) => setRoundsInput(e.target.value)} />
                  </div>
                </div>
                <div className="field mt-14">
                  <label htmlFor="circle-interval">Round interval</label>
                  <select id="circle-interval" value={intervalDays} onChange={(e) => setIntervalDays(Number(e.target.value))}>
                    <option value={7}>Weekly</option>
                    <option value={30}>Monthly</option>
                  </select>
                </div>
                <button className="btn btn-primary mt-14" disabled={creating} onClick={() => void create()}>
                  {creating ? 'Creating…' : 'Create circle'}
                </button>
              </section>

              {user && (
                <section className="card">
                  <div className="card-hd">
                    <h3>My circles</h3>
                    <span className="tiny dim mono">signed in as {me}</span>
                  </div>
                  {!circles ? (
                    <p className="small muted">loading…</p>
                  ) : !circles.length ? (
                    <p className="small muted">No circles yet — start one above, or wait for an organizer to add you.</p>
                  ) : (
                    <div className="stack">
                      {circles.map((c) => (
                        <div key={c.id} className="card card-tight">
                          <div className="flex-between flex-wrap" style={{ gap: 8 }}>
                            <strong>{c.title}</strong>
                            <span className={`pill ${c.status === 'complete' ? 'pill-allow' : 'pill-orange'}`}>
                              {c.completedRounds ?? 0}/{c.roundCount ?? c.rounds.length} rounds
                            </span>
                          </div>
                          <p className="tiny dim mt-8">
                            {fmtPi(c.contributionPi)} per round · every {c.intervalDays === 7 ? 'week' : 'month'} · {c.members.length} members
                          </p>
                          <p className="tiny dim mt-8">
                            Guarantee fund: {fmtPi(c.guaranteeFundPi ?? 0)} settled · {fmtPi(c.guaranteeAvailablePi ?? 0)} available to cover one missed share
                          </p>
                          {c.guaranteeDeposits && c.guaranteeDeposits.length > 0 && user && (
                            <div className="flex flex-wrap mt-8" style={{ gap: 8 }}>
                              {c.guaranteeDeposits
                                .filter((g) => g.username.toLowerCase() === me.toLowerCase())
                                .map((g) => (
                                  <a key={g.invoiceId} className="btn btn-ghost btn-sm" href={`/app.html?invoice=${encodeURIComponent(g.invoiceId)}`}>
                                    Pay guarantee deposit {fmtPi(g.amountPi)}
                                  </a>
                                ))}
                            </div>
                          )}
                          <div className="stack-sm mt-14">
                            {c.rounds.map((r) => (
                              <div key={r.seq} className="card card-tight">
                                <div className="flex-between flex-wrap" style={{ gap: 8 }}>
                                  <span>
                                    Round {r.seq} → <strong>@{r.recipientUsername}</strong>
                                  </span>
                                  {r.status === 'complete' ? (
                                    <span className="pill pill-allow">complete</span>
                                  ) : r.status === 'open' ? (
                                    <span className="pill pill-orange">
                                      {r.paidCount ?? r.contributions.filter((x) => x.status === 'paid').length}/{r.contributionCount ?? r.contributions.length} paid
                                    </span>
                                  ) : (
                                    <span className="pill pill-neutral">scheduled</span>
                                  )}
                                </div>
                                {r.status === 'open' && (
                                  <div className="stack-sm tiny mt-8">
                                    {r.contributions.map((x) => {
                                      const mineToPay = x.username.toLowerCase() === me.toLowerCase() && x.status !== 'paid';
                                      return (
                                        <div key={x.username} className="flex-between flex-wrap" style={{ gap: 8 }}>
                                          <span className="mono">{x.username}</span>
                                          {x.status === 'paid' ? (
                                            <span className="pill pill-allow">paid</span>
                                          ) : mineToPay ? (
                                            <a className="btn btn-primary btn-sm" href={`/app.html?invoice=${encodeURIComponent(x.invoiceId)}`}>
                                              Pay {fmtPi(x.amountPi)}
                                            </a>
                                          ) : (
                                            <span className="tiny dim">waiting</span>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                                {r.status === 'scheduled' && c.organizerUsername === me && (
                                  <button className="btn btn-ghost btn-sm mt-14" onClick={() => void openRound(c.id, r.seq)}>
                                    Open round {r.seq}
                                  </button>
                                )}
                                {r.status === 'open' && c.organizerUsername === me && (
                                  <button
                                    className="btn btn-ghost btn-sm mt-14"
                                    onClick={() =>
                                      void api(`/api/circles/${c.id}/rounds/${r.seq}/cover`, { method: 'POST' })
                                        .then(() => {
                                          toast('Missed share covered from the guarantee fund', 'ok');
                                          return load();
                                        })
                                        .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Cover failed', 'error'))
                                }
                                  >
                                    Cover a missed share from the fund
                                  </button>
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
            </div>

            <aside className="sidebar stack">
              <div className="card">
                <div className="card-hd">
                  <h3>Why documented circles win</h3>
                </div>
                <p className="small muted">
                  Cash circles run on trust and memory — and die on both. Here every contribution is a settled Pi
                  payment with a receipt, each round completes only in public, and the rotation order is fixed
                  in the record from day one.
                </p>
                <p className="small muted mt-14">
                  Organizers are accountable to evidence: anyone in the circle can recount the round from
                  receipts alone.
                </p>
              </div>
              <div className="note">
                <strong>Honest limits.</strong> CoreGuard documents the circle and its contributions; it does not
                hold the pot or pay members out — the organizer settles payouts member-to-member as the receipts
                complete. Testnet prototype, everything denominated in Pi.
              </div>
            </aside>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
