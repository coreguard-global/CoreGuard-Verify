/* Public trust profile — computed only from settled receipts and sanads. */

import React, { useCallback, useEffect, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { TabIcon } from '../components/AppChrome';
import { copyText, fmtPi, toast } from '../lib/api';

interface Profile {
  username: string;
  level: 'new' | 'settled' | 'trusted';
  limits?: { active: number; exposurePi: number };
  usage?: { activeAsLender: number; activeAsBorrower: number; exposurePi: number };
  settledPayments: number;
  settledVolumePi: number;
  storeSales: number;
  storeVolumePi: number;
  sanads: {
    issued: number;
    accepted: number;
    repaid: number;
    repaidOnTime: number;
    overdueNow: number;
  };
  commitments?: { asBorrowerOpenPi: number; asLenderOpenPi: number };
  diversity?: { counterparties: number; effectiveSettled: number };
  rebateBalancePi?: number;
}

const LEVEL_LABEL: Record<Profile['level'], string> = {
  new: 'New — no settled history yet',
  settled: 'Settled — real payments on record',
  trusted: 'Trusted — settled history, promises kept on time',
};

const LEVEL_CLASS: Record<Profile['level'], string> = {
  new: 'pill-neutral',
  settled: 'pill-orange',
  trusted: 'pill-allow',
};

export default function ProfilePage() {
  const initial = new URLSearchParams(location.search).get('u') || '';
  const [input, setInput] = useState(initial);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (username: string) => {
    const u = username.trim();
    if (!u) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/profile/${encodeURIComponent(u)}`);
      const data = (await res.json().catch(() => null)) as Profile | { error?: string } | null;
      if (!res.ok || !data || !('level' in data)) {
        throw new Error((data as { error?: string } | null)?.error || 'Could not load this profile');
      }
      setProfile(data);
    } catch (err) {
      setProfile(null);
      setError(err instanceof Error ? err.message : 'Could not load this profile');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initial) void load(initial);
  }, [initial, load]);

  const share = useCallback(() => {
    if (!profile) return;
    copyText(`${location.origin}/profile.html?u=${encodeURIComponent(profile.username)}`);
    toast('Profile link copied — put it where buyers can see it', 'ok');
  }, [profile]);

  const exportTrust = useCallback(async () => {
    if (!profile) return;
    try {
      const res = await fetch(`/api/profile/${encodeURIComponent(profile.username)}/export`);
      const data = (await res.json().catch(() => null)) as { fingerprint?: string } | null;
      if (!res.ok || !data?.fingerprint) throw new Error('export failed');
      copyText(JSON.stringify(data));
      toast(`Trust export fingerprint ${data.fingerprint.slice(0, 12)}… copied — any partner can verify it`, 'ok');
    } catch {
      toast('Could not create the trust export', 'error');
    }
  }, [profile]);

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap wrap-narrow">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Trust profile · receipts only
            </span>
            <h1>A reputation nobody can fake.</h1>
            <p>
              Every number here is counted from settled payment receipts and closed sanads — never from anything
              a Pioneer types about themselves. No receipt, no credit.
            </p>
          </div>

          <a className="profile-verify-card" href="/verify">
            <span className="profile-verify-icon"><TabIcon name="verify" /></span>
            <span className="profile-verify-copy">
              <strong>Verify</strong>
              <span>Check a payment receipt. No sign-in needed.</span>
            </span>
            <span className="profile-verify-arrow" aria-hidden="true">↗</span>
          </a>

          <div className="flex" style={{ gap: 10, marginBottom: 22 }}>
            <input
              id="profile-username"
              type="text"
              className="grow"
              placeholder="Pi username, e.g. pioneer123"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void load(input);
              }}
            />
            <button className="btn btn-primary" disabled={loading} onClick={() => void load(input)}>
              {loading ? 'Loading…' : 'View profile'}
            </button>
          </div>

          {error && (
            <div className="card">
              <p className="small" style={{ color: 'var(--block)' }}>
                {error}
              </p>
            </div>
          )}

          {!profile && !error && (
            <div className="card">
              <p className="small muted">
                Search any Pioneer username. A brand-new name shows an honest zero — reputation here is earned
                one settled receipt at a time.
              </p>
            </div>
          )}

          {profile && (
            <div className="stack">
              <section className="card">
                <div className="flex-between flex-wrap" style={{ gap: 12 }}>
                  <div>
                    <h2 style={{ fontSize: 26 }}>@{profile.username}</h2>
                    <p className="tiny dim mt-8">Settled payments only · counted from receipts, never declared.</p>
                  </div>
                  <span className={`pill pill-identity ${LEVEL_CLASS[profile.level]}`}>{LEVEL_LABEL[profile.level]}</span>
                </div>
                <div className="grid grid-4 mt-22">
                  <div className="kpi">
                    <span className="label">Settled payments</span>
                    <span className="value">{profile.settledPayments}</span>
                  </div>
                  <div className="kpi">
                    <span className="label">Volume settled</span>
                    <span className="value">{fmtPi(profile.settledVolumePi)}</span>
                  </div>
                  <div className="kpi">
                    <span className="label">Store sales</span>
                    <span className="value">
                      {profile.storeSales} · {fmtPi(profile.storeVolumePi)}
                    </span>
                  </div>
                  <div className="kpi">
                    <span className="label">Promises kept on time</span>
                    <span className="value" style={{ color: profile.sanads.overdueNow ? 'var(--block)' : 'var(--allow)' }}>
                      {profile.sanads.repaidOnTime}/{profile.sanads.accepted}
                    </span>
                  </div>
                </div>
                <div className="flex flex-wrap mt-22" style={{ gap: 8 }}>
                  <button className="btn btn-primary btn-sm" onClick={share}>
                    Share this profile
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => void exportTrust()}>
                    Export verifiable trust statement
                  </button>
                  <a className="btn btn-ghost btn-sm" href="/store">
                    Pioneer store
                  </a>
                  <a className="btn btn-ghost btn-sm" href="/sanad">
                    Create a sanad
                  </a>
                </div>
              </section>

              <section className="card">
                <h3>How the level is earned</h3>
                <ul className="small muted" style={{ margin: '10px 0 0', paddingLeft: 18, lineHeight: 1.85 }}>
                  <li>
                    <strong style={{ color: 'var(--ice)' }}>New</strong> — no settled history yet. Everyone starts here;
                    that is the point.
                  </li>
                  <li>
                    <strong style={{ color: 'var(--ice)' }}>Settled</strong> — at least one real payment settled through
                    CoreGuard, or a sanad repaid.
                  </li>
                  <li>
                    <strong style={{ color: 'var(--ice)' }}>Trusted</strong> — five or more settled payments, at least one
                    promise repaid on time, and nothing overdue right now.
                  </li>
                </ul>
                <p className="tiny dim mt-14">
                  Overdue sanads: {profile.sanads.overdueNow} · Sanads issued: {profile.sanads.issued} · Repaid: {profile.sanads.repaid}
                  {profile.diversity
                    ? ` · Distinct settled counterparties: ${profile.diversity.counterparties} (diversity-weighted score ${profile.diversity.effectiveSettled})`
                    : ''}
                  {typeof profile.rebateBalancePi === 'number' && profile.rebateBalancePi > 0
                    ? ` · Earned fee credits balance: ${fmtPi(profile.rebateBalancePi)}`
                    : ''}
                </p>
              </section>

              {profile.commitments && (
                <section className="card">
                  <h3>Open commitments — documentary, not a wallet</h3>
                  <p className="small muted mt-8">
                    CoreGuard holds no balances. These are the open promise totals read from the sanads
                    themselves: what this Pioneer currently owes on accepted promises, and what is owed to them.
                  </p>
                  <div className="grid grid-2 mt-14">
                    <div className="kpi">
                      <span className="label">Owes on open sanads</span>
                      <span className="value">{fmtPi(profile.commitments.asBorrowerOpenPi)}</span>
                    </div>
                    <div className="kpi">
                      <span className="label">Owed to them on sanads</span>
                      <span className="value">{fmtPi(profile.commitments.asLenderOpenPi)}</span>
                    </div>
                  </div>
                </section>
              )}

              {profile.limits && profile.usage && (
                <section className="card">
                  <h3>Documentation limits</h3>
                  <p className="small muted mt-8">
                    At the {profile.level} level: up to {profile.limits.active} active sanads and{' '}
                    {fmtPi(profile.limits.exposurePi)} open exposure. Limits rise automatically as settled
                    evidence grows — and fall back when promises go overdue.
                  </p>
                  <div className="grid grid-3 mt-14">
                    <div className="kpi">
                      <span className="label">Active as lender</span>
                      <span className="value">
                        {profile.usage.activeAsLender}/{profile.limits.active}
                      </span>
                    </div>
                    <div className="kpi">
                      <span className="label">Active as borrower</span>
                      <span className="value">
                        {profile.usage.activeAsBorrower}/{profile.limits.active}
                      </span>
                    </div>
                    <div className="kpi">
                      <span className="label">Open exposure</span>
                      <span className="value">
                        {fmtPi(profile.usage.exposurePi)}/{fmtPi(profile.limits.exposurePi)}
                      </span>
                    </div>
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </main>
    </PageChrome>
  );
}
