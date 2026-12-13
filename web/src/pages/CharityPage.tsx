/* Charity box: donations settle as receipts; the ledger is built from them. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PageChrome, ModeChip } from '../components/Layout';
import { api, fmtPi, timeAgo, toast } from '../lib/api';
import { initPiForMode, loadConfig, piBridgeLikely, signInWithPi } from '../lib/session';
import type { SessionUser } from '../lib/types';

interface Campaign {
  id: string;
  title: string;
  description?: string;
  goalPi: number | null;
  organizer: string;
  createdAt: string;
  raisedPi: number;
  donorCount: number;
  progress: number | null;
  recentDonations: Array<{ username: string; amountPi: number; at: string | null; receiptId: string }>;
}

export default function CharityPage() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [goal, setGoal] = useState('');
  const [creating, setCreating] = useState(false);
  const [donateAmounts, setDonateAmounts] = useState<Record<string, string>>({});
  const [signingIn, setSigningIn] = useState(false);
  const cfgRef = useRef<Awaited<ReturnType<typeof loadConfig>>>(null);

  const load = useCallback(async () => {
    try {
      const { campaigns: rows } = await api<{ campaigns: Campaign[] }>('/api/charity/campaigns');
      setCampaigns(rows);
    } catch {
      setCampaigns([]);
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
      await load();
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
  }, [load, signIn]);

  const create = useCallback(async () => {
    if (!user) return toast('Sign in with Pi first', 'error');
    if (!title.trim()) return toast('Give the campaign a title', 'error');
    const goalPi = goal.trim() ? Number(goal) : null;
    if (goalPi !== null && (!Number.isFinite(goalPi) || goalPi <= 0)) {
      return toast('Goal must be positive, or leave it empty', 'error');
    }
    setCreating(true);
    try {
      await api('/api/charity/campaigns', {
        method: 'POST',
        body: { title: title.trim(), description: description.trim(), goalPi },
      });
      toast('Campaign opened — share it, donations land as verifiable receipts', 'ok');
      setTitle('');
      setDescription('');
      setGoal('');
      await load();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not open the campaign', 'error');
    } finally {
      setCreating(false);
    }
  }, [user, title, description, goal, load]);

  const donate = useCallback(
    async (campaign: Campaign) => {
      if (!user) {
        toast('Sign in with Pi first, then donate', 'error');
        return;
      }
      const amountPi = Number(donateAmounts[campaign.id]);
      if (!Number.isFinite(amountPi) || amountPi <= 0) {
        toast('Write how much you want to give', 'error');
        return;
      }
      try {
        const res = await api<{ donatePath: string }>(`/api/charity/campaigns/${campaign.id}/donate`, {
          method: 'POST',
          body: { amountPi },
        });
        location.href = res.donatePath;
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Donation failed to start', 'error');
      }
    },
    [user, donateAmounts],
  );

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Charity box · <ModeChip prefix />
            </span>
            <h1>Give where everyone can verify.</h1>
            <p>
              Every donation settles in Pi and becomes a sealed receipt. The campaign totals on this page are
              counted from those receipts alone — nobody edits the number, including us.
            </p>
          </div>

          <div className="split">
            <div className="stack">
              <div id="campaign-list" className="stack">
                {!campaigns ? (
                  <div className="card">
                    <p className="small muted">loading…</p>
                  </div>
                ) : !campaigns.length ? (
                  <div className="card">
                    <p className="small muted">No campaigns yet — open the first one beside this list.</p>
                  </div>
                ) : (
                  campaigns.map((c) => (
                    <section className="card" key={c.id}>
                      <div className="card-hd">
                        <h3>{c.title}</h3>
                        <span className="pill pill-orange">{fmtPi(c.raisedPi)} raised</span>
                      </div>
                      {c.description && <p className="small muted">{c.description}</p>}
                      <p className="tiny dim mt-8">
                        by {c.organizer} · {c.donorCount} donors
                        {c.goalPi ? ` · goal ${fmtPi(c.goalPi)}` : ''}
                      </p>
                      {c.progress !== null && (
                        <div
                          style={{ height: 8, borderRadius: 999, background: 'var(--deep-3)', marginTop: 12, overflow: 'hidden' }}
                          role="progressbar"
                          aria-valuenow={c.progress}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`${c.progress}% of goal`}
                        >
                          <div style={{ height: '100%', width: `${c.progress}%`, background: 'var(--grad)', borderRadius: 999 }} />
                        </div>
                      )}
                      {c.recentDonations.length > 0 && (
                        <div className="stack-sm tiny mt-14">
                          {c.recentDonations.map((d) => (
                            <div className="flex-between" key={d.receiptId}>
                              <span className="mono">{d.username}</span>
                              <span>
                                {fmtPi(d.amountPi)} · {d.at ? timeAgo(d.at) : ''}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex mt-14" style={{ gap: 10 }}>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          placeholder="Amount (Pi)"
                          aria-label={`Donation amount for ${c.title}`}
                          style={{ maxWidth: 160 }}
                          value={donateAmounts[c.id] || ''}
                          onChange={(e) => setDonateAmounts((prev) => ({ ...prev, [c.id]: e.target.value }))}
                        />
                        <button className="btn btn-primary" onClick={() => void donate(c)}>
                          Donate with Pi
                        </button>
                      </div>
                    </section>
                  ))
                )}
              </div>
            </div>

            <aside className="sidebar stack">
              <div className="card">
                <div className="card-hd">
                  <h3>Open a campaign</h3>
                  {!user && (
                    <button className="btn btn-ghost btn-sm" disabled={signingIn} onClick={() => void signIn()}>
                      {signingIn ? 'Connecting to Pi…' : 'Sign in with Pi'}
                    </button>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="charity-title">Campaign title</label>
                  <input
                    id="charity-title"
                    type="text"
                    maxLength={120}
                    placeholder="School supplies for our village"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </div>
                <div className="field mt-14">
                  <label htmlFor="charity-description">What is it for?</label>
                  <textarea
                    id="charity-description"
                    rows={3}
                    maxLength={500}
                    placeholder="One honest paragraph. Donors will read it next to the public ledger."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
                <div className="field mt-14">
                  <label htmlFor="charity-goal">Goal (Pi, optional)</label>
                  <input
                    id="charity-goal"
                    type="number"
                    min="0.01"
                    step="0.01"
                    placeholder="500"
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                  />
                </div>
                <button className="btn btn-primary btn-block mt-14" disabled={creating} onClick={() => void create()}>
                  {creating ? 'Opening…' : 'Open campaign'}
                </button>
              </div>
              <div className="note">
                <strong>How verification works.</strong> A donation counts here only after it settles in Pi and a
                sealed receipt exists. Totals, donor counts and the recent list are recomputed from those
                receipts on every view — delete or edit them and the numbers correct themselves. Testnet
                prototype: payouts to organizers are handled by the operator; we claim transparency of the
                ledger, not custody of the good cause.
              </div>
            </aside>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
