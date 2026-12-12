/* Partner landing: slogan, plans, calculator, risk disclosure, application. */

import React, { useEffect, useMemo, useState } from 'react';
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

interface Eligibility {
  eligible: boolean;
  reasons: string[];
  indicativeLimitPi: number;
  level: string;
  collateralPi: number;
  guarantorRequired: boolean;
  disclosures: string[];
}

interface PilotMetrics {
  pilotMode: boolean;
  sanads: { accepted: number; repaid: number; repaidOnTime: number; overdueNow: number; overdueRate: number };
  plans: { active: number; complete: number };
  facilities: { active: number; complete: number };
  reserve: { percent: number; settledFeesPi: number; reservePi: number };
}

export default function PartnerPage() {
  const [calcAmount, setCalcAmount] = useState('100');
  const [presetId, setPresetId] = useState('medium-6m');
  const [eligPurpose, setEligPurpose] = useState('purchase');
  const [eligAmount, setEligAmount] = useState('200');
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [metrics, setMetrics] = useState<PilotMetrics | null>(null);
  const [company, setCompany] = useState('');
  const [type, setType] = useState('merchant');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [countryCode, setCountryCode] = useState('EG');
  const [beneficialOwner, setBeneficialOwner] = useState('');
  const [sanctionsOk, setSanctionsOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wallPartners, setWallPartners] = useState<Array<{ name: string; url: string | null; logoUrl: string | null; primaryColor: string | null; registeredAt: string; fundingModel?: string | null; badge?: string | null; offer?: string | null; category?: string | null }>>([]);

  useEffect(() => {
    let alive = true;
    api<{ partners: typeof wallPartners }>('/api/partners/wall')
      .then((res) => {
        if (alive) setWallPartners(res.partners || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const preset = PLAN_PRESETS.find((p) => p.id === presetId) || PLAN_PRESETS[3];
  const schedule = useMemo(() => {
    const total = Number(calcAmount);
    if (!Number.isFinite(total) || total <= 0) return [];
    const count = Math.max(1, Math.min(36, Math.round(preset.days / preset.intervalDays) || 1));
    return buildSchedule(total, count, preset.intervalDays, new Date().toISOString());
  }, [calcAmount, preset]);

  const checkEligibility = async () => {
    const amountPi = Number(eligAmount);
    if (!Number.isFinite(amountPi) || amountPi <= 0) return toast('Write an amount in Pi', 'error');
    try {
      const res = await api<Eligibility>('/api/finance/eligibility', { method: 'POST', body: { purpose: eligPurpose, amountPi } });
      setEligibility(res);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Sign in with Pi to check eligibility', 'error');
    }
  };

  React.useEffect(() => {
    api<PilotMetrics>('/api/pilot/metrics')
      .then(setMetrics)
      .catch(() => setMetrics(null));
  }, []);

  const apply = async () => {
    if (!company.trim()) return toast('Write your company or team name', 'error');
    if (!sanctionsOk) return toast('The sanctions attestation is required', 'error');
    if ((type === 'merchant' || type === 'finance') && !beneficialOwner.trim()) {
      return toast('Beneficial owner legal name is required for merchant and finance partners', 'error');
    }
    if (message.trim().length < 10) return toast('A short message (10+ characters) helps us scope the pilot', 'error');
    setBusy(true);
    try {
      await api('/api/partners/apply', {
        method: 'POST',
        body: {
          company: company.trim(),
          type,
          contactEmail: email.trim() || undefined,
          message: message.trim(),
          countryCode,
          beneficialOwner: beneficialOwner.trim() || undefined,
          sanctionsAttestation: true,
        },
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
              <span>For merchants, malls, apps &amp; companies · BNPL gateway · </span>
              <ModeChip prefix />
            </span>
            <h1 style={{ fontSize: 'clamp(28px,4.5vw,44px)', marginTop: 16 }}>
              Add installments. Keep your currency.
            </h1>
            <p style={{ fontSize: 17, color: 'var(--muted)', marginTop: 10 }}>
              Sell to Pi buyers without carrying Pi price risk.
            </p>
            <p className="small muted" style={{ maxWidth: '62ch', margin: '14px auto 0' }}>
              Your customers pay in Pi over time. The partner is designed to be paid at origination when a
              licensed partner is live. Settle in Pi, cash or your local currency. Every plan is sealed in a
              receipt anyone can verify.
            </p>
            <div className="hero-actions" style={{ justifyContent: 'center' }}>
              <a className="btn btn-primary btn-lg" href="#partner-apply">
                Apply to partner
              </a>
              <a className="btn btn-ghost btn-lg" href="/how-it-works.html#partners">
                See the gateway steps
              </a>
            </div>
          </div>

          <section className="card" style={{ marginBottom: 22 }}>
            <div className="card-hd">
              <h3>Founding partners wall</h3>
              <span className="pill pill-orange">OPEN</span>
            </div>
            <p className="small muted">
              Brands, factories, malls, apps and merchants — inside Pi, beyond Pi, anywhere: your logo here, your
              offer here, settled in Pi.
            </p>
            {wallPartners.length > 0 && (
              <div className="grid grid-3 mt-14">
                {wallPartners.map((wp) => (
                  <div className="card card-tight" key={`${wp.name}:${wp.registeredAt}`}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      {wp.logoUrl ? (
                        <img src={wp.logoUrl} alt="" width={36} height={36} style={{ borderRadius: 10, objectFit: 'cover' }} />
                      ) : (
                        <span className="pill pill-orange" style={wp.primaryColor ? { background: wp.primaryColor } : undefined}>
                          {String(wp.name || '?').slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <h3 style={{ fontSize: 15 }}>{wp.name}</h3>
                    </div>
                    <p className="small muted mt-8">Accepts Pi · BNPL via CoreGuard</p>
                    {wp.offer && <p className="small muted mt-8">{wp.offer}</p>}
                    {wp.badge && (
                      <p className="mt-8">
                        <span className="pill pill-orange">{wp.badge}</span>
                      </p>
                    )}
                    {wp.url && <p className="tiny dim mt-8">{wp.url}</p>}
                  </div>
                ))}
              </div>
            )}
            <div className="grid grid-3 mt-14">
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Malls & retail stores</h3>
                <p className="small muted mt-8">Founding partner — Pi settlement, instant cashback for your customers.</p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Electronics & appliances</h3>
                <p className="small muted mt-8">Founding partner — Pi settlement, instant cashback for your customers.</p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Fashion & beauty</h3>
                <p className="small muted mt-8">Founding partner — Pi settlement, instant cashback for your customers.</p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Travel, stays & experiences</h3>
                <p className="small muted mt-8">Founding partner — Pi settlement, instant cashback for your customers.</p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Clinics & education</h3>
                <p className="small muted mt-8">Founding partner — Pi settlement, instant cashback for your customers.</p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Factories & wholesale</h3>
                <p className="small muted mt-8">Founding partner — Pi settlement, instant cashback for your customers.</p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Web2 & Web3 apps</h3>
                <p className="small muted mt-8">Founding partner — Pi settlement, instant cashback for your customers.</p>
              </div>
              <div className="card card-tight">
                <h3 style={{ fontSize: 15 }}>Global & local brands</h3>
                <p className="small muted mt-8">Founding partner — Pi settlement, instant cashback for your customers.</p>
              </div>
            </div>
            <p className="small muted mt-14">
              Founding partners shape the first offers wall: cashback, discounts and launch pricing for Pioneers
              are published here as partners join — no fake logos, no paid placements.
            </p>
          </section>

          <div className="split">
            <div className="stack">
              <section className="card">
                <div className="card-hd">
                  <h3>Plans your customers can actually finish</h3>
                  <span className="tiny dim">fixed service fee · total cost before signing</span>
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
                  Two models, never mixed: partner-funded plans (designed to pay you at origination when a
                  licensed partner is live; CoreGuard schedules and enforces) and merchant-funded pilots (you
                  carry the credit risk;
                  CoreGuard documents and records, with a 15% holdback released when the plan completes). Short
                  windows carry 0% inside the window; longer terms carry more security, not hidden charges. No
                  default is ever promised to be zero.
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
                  <li>Merchant holdback (15%) on merchant-funded pilots, released on plan completion.</li>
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
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="partner-country">Country (ISO code)</label>
                    <select id="partner-country" value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
                      {['EG', 'NG', 'KE', 'GH', 'IN', 'ID', 'VN', 'PH', 'FR', 'US', 'GB', 'AE', 'SA'].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="partner-owner">Beneficial owner legal name</label>
                    <input id="partner-owner" type="text" maxLength={120} value={beneficialOwner} onChange={(e) => setBeneficialOwner(e.target.value)} />
                  </div>
                </div>
                <label className="flex mt-14" style={{ gap: 10, alignItems: 'flex-start' }}>
                  <input type="checkbox" aria-label="Sanctions attestation" checked={sanctionsOk} onChange={(e) => setSanctionsOk(e.target.checked)} />
                  <span className="small muted">
                    I attest that neither the company nor its beneficial owners are sanctioned parties in the EU, US, UK or UN lists.
                  </span>
                </label>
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
                  <span className="tiny dim">preview · server confirms</span>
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
                    {schedule.length > 8 && (
                      <p className="dim">
                        <span>…and</span> <span className="mono">{schedule.length - 8}</span> <span>more installments</span>
                      </p>
                    )}
                    <p className="dim mt-8">
                      <span>Total stays</span>{' '}
                      <span className="mono">{fmtPi(Number(calcAmount) || 0)}</span>{' '}
                      <span>inside the window. Any service or late fee is shown in full before signing — never added silently.</span>
                    </p>
                  </div>
                )}
              </div>
              <div className="card">
                <div className="card-hd">
                  <h3>Eligibility preview</h3>
                  <span className="tiny dim">indicative · not an approval</span>
                </div>
                <p className="small muted">
                  Computed from your settled-receipt history alone. No funds are disbursed by CoreGuard — real
                  financing runs through licensed partners only.
                </p>
                <div className="grid grid-2 mt-14">
                  <div className="field">
                    <label htmlFor="elig-purpose">Purpose</label>
                    <select id="elig-purpose" value={eligPurpose} onChange={(e) => setEligPurpose(e.target.value)}>
                      <option value="purchase">Purchase</option>
                      <option value="study">Study fees</option>
                      <option value="vehicle">Vehicle</option>
                      <option value="loan">Personal loan</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="elig-amount">Amount (Pi)</label>
                    <input id="elig-amount" type="number" min="0.01" step="0.01" value={eligAmount} onChange={(e) => setEligAmount(e.target.value)} />
                  </div>
                </div>
                <button className="btn btn-primary mt-14" onClick={() => void checkEligibility()}>
                  Check indicative limit
                </button>
                {eligibility && (
                  <div className="mt-14">
                    <span className={`pill ${eligibility.eligible ? 'pill-allow' : 'pill-block'}`}>
                      {eligibility.eligible ? 'Within indicative limit' : 'Not eligible yet'}
                    </span>
                    <p className="small muted mt-8">
                      <span>Level</span> <span className="mono">{eligibility.level}</span>{' '}
                      <span>· indicative limit</span> <span className="mono">{fmtPi(eligibility.indicativeLimitPi)}</span>{' '}
                      <span>· collateral</span> <span className="mono">{fmtPi(eligibility.collateralPi)}</span>
                      {eligibility.guarantorRequired ? <span> · guarantor required</span> : null}
                    </p>
                    {eligibility.reasons.map((r) => (
                      <p className="tiny mt-8" key={r} style={{ color: 'var(--block)' }}>
                        {r}
                      </p>
                    ))}
                    {eligibility.disclosures.map((d) => (
                      <p className="tiny dim mt-8" key={d}>
                        {d}
                      </p>
                    ))}
                  </div>
                )}
              </div>

              {metrics && (
                <div className="card">
                  <div className="card-hd">
                    <h3>Pilot metrics</h3>
                    <span className="tiny dim mono">owner view · pilot {metrics.pilotMode ? 'on' : 'off'}</span>
                  </div>
                  <p className="small muted">
                    Plans active {metrics.plans.active} · complete {metrics.plans.complete} · Facilities active{' '}
                    {metrics.facilities.active} · complete {metrics.facilities.complete}
                  </p>
                  <p className="tiny dim mt-8">
                    Reserve allocation {metrics.reserve.percent}% of settled fees = {fmtPi(metrics.reserve.reservePi)}{' '}
                    (informational; real reserves are partner-held).
                  </p>
                </div>
              )}

              <div className="card">
                <div className="card-hd">
                  <h3>Receipt-Backed Security</h3>
                </div>
                <p className="small muted">
                  Limits, tranches, holdbacks and collateral are all derived from one unforgeable source: settled
                  receipts. That is the mechanism partners underwrite against — not promises, not screenshots.
                </p>
                <p className="tiny dim mt-14" data-i18n-html="partner.riskChecklist">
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
