/* Partner landing: slogan, plans, calculator, risk disclosure, application. */

import React, { useMemo, useState } from 'react';
import { PageChrome, ModeChip } from '../components/Layout';
import { api, fmtPi, toast } from '../lib/api';
import { buildSchedule, PLAN_PRESETS } from '../lib/finance';

const PLAN_ROWS = [
  { name: 'Daily', length: '7 / 14 / 30 days', cost: 'Small fixed service fee, shown before signing' },
  { name: 'Short', length: '7 days – 2 months', cost: '0% inside the window, or a fixed fee — disclosed upfront' },
  { name: 'Medium', length: '3 / 6 months', cost: 'Fixed service fee, total cost shown before signing' },
  { name: 'Long', length: '1 / 2 / 3 years', cost: 'Higher fee and more security (collateral / guarantor / reserve)' },
  { name: 'Group savings', length: '6 / 12 / 24 / 36 months', cost: 'Fixed contribution, payout order fixed in the record' },
];

export default function PartnerPage() {
  const [calcAmount, setCalcAmount] = useState('100');
  const [presetId, setPresetId] = useState('medium-6m');
  const [company, setCompany] = useState('');
  const [type, setType] = useState('merchant');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const preset = PLAN_PRESETS.find((p) => p.id === presetId) || PLAN_PRESETS[3];
  const schedule = useMemo(() => {
    const total = Number(calcAmount);
    if (!Number.isFinite(total) || total <= 0) return [];
    const count = Math.max(1, Math.min(36, Math.round(preset.days / preset.intervalDays) || 1));
    return buildSchedule(total, count, preset.intervalDays, new Date().toISOString());
  }, [calcAmount, preset]);

  const apply = async () => {
    if (!company.trim()) return toast('Write your company or team name', 'error');
    if (message.trim().length < 10) return toast('A short message (10+ characters) helps us scope the pilot', 'error');
    setBusy(true);
    try {
      await api('/api/partners/apply', {
        method: 'POST',
        body: { company: company.trim(), type, contactEmail: email.trim() || undefined, message: message.trim() },
      });
      toast('Application received — verified partners only, no promises attached', 'ok');
      setCompany('');
      setEmail('');
      setMessage('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Application failed — sign in with Pi first', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PageChrome footer="none">
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd" style={{ textAlign: 'center' }}>
            <span className="eyebrow" style={{ justifyContent: 'center' }}>
              <span className="dot" />
              For merchants, malls, apps &amp; companies · <ModeChip prefix />
            </span>
            <h1 style={{ fontSize: 'clamp(28px,4.5vw,44px)', marginTop: 16 }}>
              القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر
            </h1>
            <p style={{ fontSize: 17, color: 'var(--muted)', marginTop: 10 }}>
              Real value in sustainable daily use — not in the price.
            </p>
            <p className="small muted" style={{ maxWidth: '62ch', margin: '14px auto 0' }}>
              Accept Pi. Offer a payment plan. Get settled in Pi. Your customers become Pioneers who pay, borrow
              on sanads, save in circles and donate — every amount denominated in Pi, every settlement proven by a
              receipt anyone can replay.
            </p>
            <div className="hero-actions" style={{ justifyContent: 'center' }}>
              <a className="btn btn-primary btn-lg" href="#partner-apply">
                Apply to partner
              </a>
              <a className="btn btn-ghost btn-lg" href="/sanad.html">
                See how Sanad works
              </a>
            </div>
          </div>

          <div className="split">
            <div className="stack">
              <section className="card">
                <div className="card-hd">
                  <h3>Plans your customers can actually finish</h3>
                  <span className="tiny dim mono">fixed service fee · total cost before signing</span>
                </div>
                <div className="table-wrap">
                  <table className="matrix table-api">
                    <thead>
                      <tr>
                        <th>Plan</th>
                        <th>Length</th>
                        <th>Cost shape</th>
                      </tr>
                    </thead>
                    <tbody>
                      {PLAN_ROWS.map((r) => (
                        <tr key={r.name}>
                          <td>{r.name}</td>
                          <td className="mono">{r.length}</td>
                          <td>{r.cost}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="tiny dim mt-14">
                  Two models, never mixed: merchant-funded plans (you carry the credit risk; CoreGuard documents,
                  schedules and records — with a 15% holdback released when the plan completes), and
                  platform-funded credit only through a licensed partner with capital and reserves. Short windows
                  carry 0% inside the window; longer terms carry more security, not hidden charges. No default is
                  ever promised to be zero.
                </p>
              </section>

              <section className="card">
                <div className="card-hd">
                  <h3>Security stack — how partners are protected</h3>
                </div>
                <ul className="small muted" style={{ margin: '10px 0 0', paddingLeft: 18, lineHeight: 1.85 }}>
                  <li>Graduated limits from settled receipts only — history raises the ceiling, lateness freezes it.</li>
                  <li>Collateral deposits in Pi above set thresholds; study and vehicle plans always secured.</li>
                  <li>A named guarantor with a verified Pi identity above higher-risk thresholds.</li>
                  <li>Merchant holdback (15%) released on plan completion — you are never paid in full for an unfinished plan.</li>
                  <li>Recorded reminders, then the acknowledgment&rsquo;s arbitration clause. Evidence first, escalation always lawful.</li>
                </ul>
              </section>

              <section className="card" id="partner-apply">
                <div className="card-hd">
                  <h3>Apply to partner</h3>
                  <span className="pill pill-orange">pilot</span>
                </div>
                <p className="small muted">
                  Inside the Pi ecosystem or beyond it — if your customers pay in Pi, you can sell to them in Pi,
                  in installments, with receipts. Applications are recorded under your verified Pi identity; no
                  partnership, funding or guarantee is promised by applying.
                </p>
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="partner-company">Company / team</label>
                    <input id="partner-company" type="text" maxLength={120} value={company} onChange={(e) => setCompany(e.target.value)} />
                  </div>
                  <div className="field">
                    <label htmlFor="partner-type">Partner type</label>
                    <select id="partner-type" value={type} onChange={(e) => setType(e.target.value)}>
                      <option value="merchant">Merchant / mall / service</option>
                      <option value="finance">Licensed finance partner</option>
                      <option value="charity">Charity / foundation</option>
                      <option value="creator">Creator / educator</option>
                    </select>
                  </div>
                </div>
                <div className="field mt-14">
                  <label htmlFor="partner-email">Contact email (optional)</label>
                  <input id="partner-email" type="email" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="field mt-14">
                  <label htmlFor="partner-message">What do you want to pilot?</label>
                  <textarea id="partner-message" rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
                </div>
                <button className="btn btn-primary mt-14" disabled={busy} onClick={() => void apply()}>
                  {busy ? 'Sending…' : 'Apply to partner'}
                </button>
              </section>
            </div>

            <aside className="sidebar stack">
              <div className="card">
                <div className="card-hd">
                  <h3>Installment calculator</h3>
                  <span className="tiny dim mono">preview · server confirms</span>
                </div>
                <div className="field">
                  <label htmlFor="calc-amount">Purchase amount (Pi)</label>
                  <input id="calc-amount" type="number" min="0.01" step="0.01" value={calcAmount} onChange={(e) => setCalcAmount(e.target.value)} />
                </div>
                <div className="field mt-14">
                  <label htmlFor="calc-preset">Plan length</label>
                  <select id="calc-preset" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
                    {PLAN_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                {schedule.length > 0 && (
                  <div className="stack-sm tiny mt-14">
                    {schedule.slice(0, 8).map((i) => (
                      <div className="flex-between" key={i.seq}>
                        <span>
                          #{i.seq} · {new Date(i.dueDate).toLocaleDateString()}
                        </span>
                        <span className="mono">{fmtPi(i.amountPi)}</span>
                      </div>
                    ))}
                    {schedule.length > 8 && <p className="dim">…and {schedule.length - 8} more installments</p>}
                    <p className="dim mt-8">
                      Total stays {fmtPi(Number(calcAmount) || 0)} inside the window. Any service or late fee is
                      shown in full before signing — never added silently.
                    </p>
                  </div>
                )}
              </div>
              <div className="card">
                <div className="card-hd">
                  <h3>Receipt-Backed Security</h3>
                </div>
                <p className="small muted">
                  Limits, tranches, holdbacks and collateral are all derived from one unforgeable source: settled
                  receipts. That is the mechanism partners underwrite against — not promises, not screenshots.
                </p>
                <p className="tiny dim mt-14">
                  Read the full risk checklist in <code>docs/FINANCING-RISK.md</code> in the repository before
                  piloting financed sales.
                </p>
              </div>
            </aside>
          </div>
        </div>
      </main>
      <footer className="foot">
        <div className="wrap">
          <span>CoreGuard Pi Verify · sandbox unless the server says live · VERIFIED != SAFE</span>
        </div>
      </footer>
    </PageChrome>
  );
}
