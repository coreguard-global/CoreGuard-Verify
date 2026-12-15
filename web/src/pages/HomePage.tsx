/* Home: BNPL first — hero, value, how repayment is protected, the collar,
 * the embed, then the verification vocabulary and the honest boundaries. */

import React, { useEffect, useState } from 'react';
import { PageChrome, ModeChip, NavIcon } from '../components/Layout';
import { HomePlanCard } from '../components/HomePlanCard';
import { api } from '../lib/api';

type Persona = 'buyer' | 'seller' | 'partner';

interface PersonaView {
  id: Persona;
  label: string;
  title: React.ReactNode;
  lede: string;
  primary: { href: string; label: string };
  secondary: { href: string; label: string };
}

const PERSONAS: PersonaView[] = [
  {
    id: 'buyer',
    label: 'I am buying',
    title: (
      <>
        <span>Buy now.</span>
        <br />
        <span className="accent">Pay later. In Pi.</span>
      </>
    ),
    lede: 'One checkout for every mall, merchant, app and factory. Your customer pays in Pi over time. You are designed to be paid at origination by a licensed partner. Every step is sealed in a receipt anyone can verify.',
    primary: { href: '/bnpl.html', label: 'See how it works' },
    secondary: { href: '/partner', label: 'Add it to your checkout' },
  },
  {
    id: 'seller',
    label: 'I am selling',
    title: (
      <>
        <span>Get paid at origination.</span>
        <br />
        <span className="accent">Let them pay later.</span>
      </>
    ),
    lede: 'Add one card at checkout. Your customer pays in Pi over time; a licensed partner is designed to pay you at origination. Every step carries a receipt you can check.',
    primary: { href: '/partner', label: 'Add it to your checkout' },
    secondary: { href: '/bnpl.html', label: 'See the buyer view' },
  },
  {
    id: 'partner',
    label: 'I am a partner',
    title: (
      <>
        <span>One snippet.</span>
        <br />
        <span className="accent">One new rail.</span>
      </>
    ),
    lede: 'Add CoreGuard BNPL to any app, mall or factory. White-label colours, English and Arabic, no keys in the widget, and settlement in Pi only.',
    primary: { href: '/developers', label: 'Read the integration kit' },
    secondary: { href: '/partner', label: 'Partner brief' },
  },
];

const STEPS: Array<{ t: string; i: string }> = [
  { t: 'Choose a store', i: 'store' },
  { t: 'Check out with CoreGuard', i: 'shield' },
  { t: 'Pay in Pi', i: 'handcoin' },
  { t: 'Track your installments', i: 'chart' },
];

const VIEWS: Array<{ t: string; s: string; persona: Persona }> = [
  {
    t: 'Pay in Pi, on a schedule you can see.',
    s: 'Know your worst case before you sign. The plan shows the most Pi each tranche can ever cost.',
    persona: 'buyer',
  },
  {
    t: 'Designed to be paid at origination.',
    s: 'When a licensed partner is live, it pays you; the collar reserve absorbs normal volatility, not you alone.',
    persona: 'seller',
  },
  {
    t: 'Add one snippet at checkout.',
    s: 'No keys, no custody, no new checkout to build. The widget previews the plan; CoreGuard issues the binding one.',
    persona: 'partner',
  },
];

const FLOW: Array<{ t: string; s: string }> = [
  { t: 'Pioneer signs in with Pi', s: 'access token verified server-side against GET /v2/me' },
  { t: 'Server issues an authorization intent', s: 'amount read from the price book · single-use nonce · 10 minute expiry' },
  { t: 'Approval unlocks the wallet', s: 'only after ALLOW — POST /v2/payments/:id/approve with the Server API Key' },
  { t: 'Execution is compared, not assumed', s: 'amount + payee + txid re-checked against the intent before completion' },
  { t: 'Receipt sealed, verifiable by anyone', s: 'hash chain + HMAC signature · no account needed to check it' },
];

const PROTECTIONS: Array<{ n: string; t: string; s: string }> = [
  {
    n: '01',
    t: 'Complete lock',
    s: 'No new plan while anything is overdue. The next tranche never opens early.',
  },
  {
    n: '02',
    t: 'Revenue intercept',
    s: 'A fixed share of every verified sale pays the debt first. The rest is released.',
  },
  {
    n: '03',
    t: 'Guarantor first loss',
    s: 'A named guarantor covers the first loss, so the platform is not the silent payer.',
  },
  {
    n: '04',
    t: 'Freeze and passport',
    s: 'Overdue terms freeze. The repayment passport carries the record to every lender, offline.',
  },
];

const EVASION: Array<{ a: string; r: string }> = [
  { a: 'Hide income', r: 'Your limit is built from settled receipts. No evidence, no growth.' },
  { a: 'Skip a tranche', r: 'The next tranche never opens; new terms freeze until the balance clears.' },
  { a: 'Spend the sale first', r: 'The waterfall takes debt service off the top before you can withdraw.' },
  { a: 'Start again elsewhere', r: 'A fresh identity starts at the starter limit. The passport binds the history to your Pi uid.' },
];

const COLLAR: Array<{ zone: string; buyer: string; seller: string }> = [
  {
    zone: 'Inside the band',
    buyer: 'You pay the market rate.',
    seller: 'The seller gets full value. The reserve does not move.',
  },
  {
    zone: 'Price falls',
    buyer: 'You pay more Pi, capped at the floor price.',
    seller: 'The reserve tops up the seller to the floor.',
  },
  {
    zone: 'Price rises',
    buyer: 'You pay less Pi.',
    seller: 'The seller still gets full value; the surplus funds the reserve.',
  },
];

export default function HomePage() {
  const [stats, setStats] = useState<Record<string, number | string> | null>(null);
  const [persona, setPersona] = useState<Persona>('buyer');
  const view = PERSONAS.find((p) => p.id === persona) || PERSONAS[0];

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const s = await api<Record<string, number | string>>('/api/stats');
        if (alive) setStats(s);
      } catch {
        /* stats stay at the em-dash placeholder */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const stat = (k: string) => (stats && k in stats ? (k === 'paidPi' ? `${stats[k]} Pi` : stats[k]) : '—');

  return (
    <PageChrome footer="full">
      <main id="main">
        <section className="hero">
          <div className="wrap hero-grid">
            <div>
              <div className="hero-lockup" data-no-i18n>
                <img src="/assets/brand/shield.png" alt="" width={28} height={30} />
                <span>
                  CoreGuard <em>Pi installments</em>
                </span>
              </div>
              <div className="persona-switch" role="group" aria-label="Choose your point of view">
                {PERSONAS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={p.id === persona ? 'active' : ''}
                    aria-pressed={p.id === persona}
                    onClick={() => setPersona(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <span className="eyebrow">
                <span className="dot" />
                <span>BUY NOW, PAY LATER · IN PI</span> <ModeChip prefix />
              </span>
              <h1 className="display">{view.title}</h1>
              <p className="lede">{view.lede}</p>
              <div className="hero-actions">
                <a className="btn btn-primary btn-lg" href={view.primary.href}>
                  {view.primary.label}
                </a>
                <a className="btn btn-ghost btn-lg" href={view.secondary.href}>
                  {view.secondary.label}
                </a>
              </div>
              <ol className="steps">
                {STEPS.map((s) => (
                  <li className="step" key={s.t}>
                    <span className="nav-ic" aria-hidden="true">
                      <NavIcon name={s.i} />
                    </span>
                    <span>{s.t}</span>
                  </li>
                ))}
              </ol>
              <p className="hero-note">
                Testnet prototype · world-readable evidence · no revenue, customers or partners claimed
              </p>
            </div>

            <HomePlanCard />
          </div>
        </section>

        <section className="section" style={{ paddingTop: 0 }}>
          <div className="wrap">
            <figure className="hero-banner" style={{ margin: '24px auto 0' }}>
              <img
                src="/assets/brand/bnpl-hero-wide.png"
                srcSet="/assets/brand/bnpl-hero-wide.webp"
                loading="lazy"
                decoding="async"
                alt="CoreGuard BNPL wide banner — Cube Energy, the energy of everyday life, more than a token, a complete ecosystem on Pi Network"
                width={1672}
                height={941}
              />
            </figure>
          </div>
        </section>

        <section className="section" style={{ paddingTop: 8 }}>
          <div className="wrap">
            <div className="grid grid-4" id="stats-row">
              <div className="card card-tight">
                <div className="kpi">
                  <span className="label">Receipts issued</span>
                  <span className="value" data-stat="receipts">
                    {stat('receipts')}
                  </span>
                </div>
              </div>
              <div className="card card-tight">
                <div className="kpi">
                  <span className="label">ALLOW</span>
                  <span className="value" data-stat="allow" style={{ color: 'var(--allow)' }}>
                    {stat('allow')}
                  </span>
                </div>
              </div>
              <div className="card card-tight">
                <div className="kpi">
                  <span className="label">BLOCK</span>
                  <span className="value" data-stat="block" style={{ color: 'var(--block)' }}>
                    {stat('block')}
                  </span>
                </div>
              </div>
              <div className="card card-tight">
                <div className="kpi">
                  <span className="label">UNKNOWN</span>
                  <span className="value" data-stat="unknown" style={{ color: 'var(--unknown)' }}>
                    {stat('unknown')}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="section" style={{ paddingTop: 8 }}>
          <div className="wrap">
          <div className="card card-tight" style={{ borderColor: 'rgba(255,138,0,0.45)' }}>
            <p className="small" style={{ margin: 0 }}>
              <strong>If we win Pi NEXT:</strong> 50% of any hackathon prize goes to <strong>CoreGuard Global</strong> —
              our organization — as the first financing partner for loans and credit (or as the financing pool
              itself if no licensed partner arrives first) · 25% builds the platform and smart contracts under
              Pi core-team guidance · 25% rewards contributors, companies and integrations. A pledge for
              winners&rsquo; announcement day — winning is never promised. Follow{' '}
              <a href="https://www.linkedin.com/company/coreguard-global" target="_blank" rel="noreferrer noopener">CoreGuard Global on LinkedIn</a>{' '}
              ·{' '}
              <a href="https://github.com/coreguard-global" target="_blank" rel="noreferrer noopener">GitHub organization</a>.
            </p>
          </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>One checkout. Three wins.</h2>
              <p>BNPL is not a loan bolted onto a shop. It is a payment rail with evidence at every step.</p>
            </div>
            <div className="grid grid-3 persona-cards">
              {VIEWS.map((item) => (
                <button
                  type="button"
                  key={item.persona}
                  className={`card persona-card${item.persona === persona ? ' active' : ''}`}
                  onClick={() => setPersona(item.persona)}
                  aria-pressed={item.persona === persona}
                >
                  <span className="pill pill-orange">{item.persona.toUpperCase()}</span>
                  <h3 className="mt-14" style={{ fontSize: 17 }}>
                    {item.t}
                  </h3>
                  <p className="small muted mt-8">{item.s}</p>
                </button>
              ))}
            </div>
          </div>
        </section>

        <section className="section" id="protection">
          <div className="wrap">
            <div className="section-hd">
              <h2>How repayment is protected</h2>
              <p>Four barriers. One honest bound. A missed installment does not evaporate — it closes the next door.</p>
            </div>
            <div className="grid grid-2">
              {PROTECTIONS.map((p) => (
                <div className="card" style={{ paddingTop: 20 }} key={p.n}>
                  <span
                    style={{
                      display: 'block',
                      marginBottom: 8,
                      fontFamily: 'var(--mono)',
                      fontSize: 11,
                      letterSpacing: '0.14em',
                      color: 'var(--orange-hi)',
                    }}
                  >
                    {p.n}
                  </span>
                  <h3 style={{ fontSize: 17 }}>{p.t}</h3>
                  <p className="small muted mt-8">{p.s}</p>
                </div>
              ))}
            </div>

            <div className="card mt-14">
              <div className="card-hd">
                <h3>What evasion costs</h3>
                <span className="pill pill-block">NO FREE EXIT</span>
              </div>
              <div className="table-wrap">
                <table className="matrix">
                  <thead>
                    <tr>
                      <th>Attempt</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {EVASION.map((row) => (
                      <tr key={row.a}>
                        <td>{row.a}</td>
                        <td>{row.r}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="small muted mt-14">
                <strong>What we do not claim.</strong> No system can guarantee that every borrower repays, and we
                do not say it can. We make evasion expensive and visible: locks, intercepts, guarantors, freezes
                and portable evidence. A systemic collapse or a borrower with no assets can still leave a
                reported residual. That number is shown, never hidden.
              </p>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>The price collar, in plain words</h2>
              <p>Your plan is priced in value, not a fixed Pi number. A 20% band shares normal volatility.</p>
            </div>
            <div className="table-wrap">
              <table className="matrix">
                <thead>
                  <tr>
                    <th>Zone</th>
                    <th>Buyer</th>
                    <th>Seller</th>
                  </tr>
                </thead>
                <tbody>
                  {COLLAR.map((row) => (
                    <tr key={row.zone}>
                      <td className="mono">{row.zone}</td>
                      <td>{row.buyer}</td>
                      <td>{row.seller}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted mt-14">
              Example: a $100 plan at $1.00. If Pi falls to $0.05, the buyer pays at most 125 Pi and the reserve
              tops the seller up to $80. If Pi rises to $10, the buyer pays 83.33 Pi, the seller still receives
              $100, and the surplus funds the next crash.
            </p>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>Add BNPL anywhere</h2>
              <p>
                Any mall, merchant, app, company or factory adds CoreGuard BNPL with one snippet. English by
                default; Arabic when your page is Arabic.
              </p>
            </div>
            <pre className="code" style={{ fontSize: 12 }}>
              <span className="k">import</span> {'{ mountBnpl }'} <span className="k">from</span>{' '}
              <span className="s">'https://coreguard-verify.vercel.app/sdk/cg-bnpl-widget.js'</span>;<br />
              mountBnpl({'{'} element: <span className="s">'#bnpl-slot'</span>, amountUsd:{' '}
              <span className="s">'100'</span>, referencePriceUsd: <span className="s">'1'</span>, tranches: 4{'}'});
            </pre>
            <div className="hero-actions mt-14">
              <a className="btn btn-primary btn-lg" href="/bnpl.html">
                Try the live widget
              </a>
              <a className="btn btn-ghost btn-lg" href="/partner">
                Read the partner brief
              </a>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>The wider Pi suite</h2>
              <p>
                BNPL leads. The same receipt engine powers eleven Pi services: promises, store, gifts,
                advances, loans, cars, growth, payroll and circles.
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {['SANAD', 'SAKK', 'SOUQ', 'HADIA', 'SALAF', 'QARD', 'ZAYN', 'TARIQ', 'NAMAA', 'MIZAN', 'DAWRA'].map(
                (name) => (
                  <span className="pill pill-orange" key={name}>
                    {name}
                  </span>
                ),
              )}
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>Three answers. Never a fourth.</h2>
              <p>
                A verification layer that can be talked into saying &ldquo;paid&rdquo; is worse than no layer at
                all. So the vocabulary is closed.
              </p>
            </div>
            <div className="grid grid-3">
              <div className="card">
                <span className="pill pill-allow">ALLOW</span>
                <h3 className="mt-14" style={{ fontSize: 16 }}>
                  Every check passed
                </h3>
                <p className="small muted mt-8">
                  Amount, payee, nonce, expiry, duplicate ledger and the chain transaction all agree. The order
                  may settle.
                </p>
              </div>
              <div className="card">
                <span className="pill pill-block">BLOCK</span>
                <h3 className="mt-14" style={{ fontSize: 16 }}>
                  Evidence contradicts the request
                </h3>
                <p className="small muted mt-8">
                  The receipt says exactly which check failed — amount, payee, replay, duplicate — and settlement
                  never happens.
                </p>
              </div>
              <div className="card">
                <span className="pill pill-unknown">UNKNOWN</span>
                <h3 className="mt-14" style={{ fontSize: 16 }}>
                  Truth is not established
                </h3>
                <p className="small muted mt-8">
                  Pending, missing txid, unreachable verifier. The order stays open and the record says so.
                  Unknown is never success.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="split">
              <div>
                <div className="section-hd" style={{ marginBottom: 18 }}>
                  <h2>What actually happens to a payment</h2>
                  <p>The server is the only place money is decided. The browser can start a flow; it cannot authorise one.</p>
                </div>
                <div className="timeline">
                  {FLOW.map((f, i) => (
                    <div className="tl-item done" key={i}>
                      <div className="tl-dot">{i + 1}</div>
                      <div className="tl-body">
                        <div className="t">{f.t}</div>
                        <div className="s">{f.s}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="stack">
                <div className="card">
                  <div className="card-hd">
                    <h3>The attack lab</h3>
                    <span className="pill pill-block">7 attacks</span>
                  </div>
                  <p className="small muted">
                    Rewrite the amount mid-flight, swap the payee, replay an authorization, kill the verifier.
                    Each one produces a receipt that shows why it was refused.
                  </p>
                  <a className="btn btn-ghost btn-block mt-14" href="/attack">
                    Open the attack lab
                  </a>
                </div>
                <div className="card">
                  <div className="card-hd">
                    <h3>For developers</h3>
                    <span className="pill pill-orange">3 lines</span>
                  </div>
                  <pre className="code" style={{ fontSize: 11 }}>
                    <span className="k">const</span> guard = createPiVerify({'{'} endpoint {'}'});
                    <br />
                    <span className="k">await</span> guard.authorize({'{'} intentId, paymentId {'}'});
                    <br />
                    <span className="k">await</span> guard.complete({'{'} intentId, paymentId, txid {'}'});
                  </pre>
                  <a className="btn btn-ghost btn-block mt-14" href="/developers">
                    Integration kit
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap wrap-narrow">
            <div className="statement" data-i18n-html="home.statement">
              <strong>What this is not.</strong> Not a mainnet product. Not revenue, not customers, not a
              partnership. The Pi app is registered on testnet; mainnet requires Pi Core Team approval for the
              incoming multisig wallet. Until that exists, every claim on this site is limited to a working
              testnet flow and reproducible evidence.
            </div>
          </div>
        </section>
      </main>
    </PageChrome>
  );
}
