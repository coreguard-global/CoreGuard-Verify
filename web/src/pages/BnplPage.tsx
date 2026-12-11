/* BNPL: the live widget, the three-step flow, the four repayment barriers,
 * the honest bound, and the collar in plain words. */

import React, { useEffect, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { currentLang, onLangChange } from '../lib/i18n';

const STEPS: Array<{ t: string; s: string }> = [
  {
    t: '1 · Pick a plan at checkout',
    s: 'The widget shows your tranches and the most Pi you can ever owe for each one.',
  },
  {
    t: '2 · Confirm inside CoreGuard',
    s: 'Sign in with Pi through the official SDK. The binding plan is issued server-side.',
  },
  {
    t: '3 · Pay in Pi, month by month',
    s: 'Each installment settles in Pi by the collar formula. Every plan sits in one schedule.',
  },
];

const BARRIERS: Array<{ t: string; s: string }> = [
  { t: 'Complete lock', s: 'No new plan while anything is overdue. The next tranche never opens early.' },
  { t: 'Revenue intercept', s: 'A fixed share of every verified sale pays the debt first.' },
  { t: 'Guarantor first loss', s: 'A named guarantor covers the first loss before the platform does.' },
  { t: 'Freeze and passport', s: 'Overdue terms freeze. The record travels with the borrower, offline.' },
];

export default function BnplPage() {
  const [amount, setAmount] = useState('100');
  const [tranches, setTranches] = useState('4');
  const [lang, setLangState] = useState(currentLang);

  useEffect(() => {
    setLangState(currentLang());
    return onLangChange((l) => setLangState(l));
  }, []);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const win: any = window as any;
        if (!win.CoreGuardBNPL?.mountBnpl) {
          await new Promise<void>((resolve, reject) => {
            const script = document.createElement('script');
            script.type = 'module';
            script.src = '/sdk/cg-bnpl-widget.js';
            script.onload = () => resolve();
            script.onerror = () => reject(new Error('widget load failed'));
            document.head.appendChild(script);
          });
        }
        if (!alive) return;
        const result = win.CoreGuardBNPL.mountBnpl({
          element: '#bnpl-demo-slot',
          amountUsd: amount,
          tranches: Number(tranches),
          referencePriceUsd: '1',
          lang: lang === 'ar' ? 'ar' : 'en',
          endpoint: window.location.origin,
          ctaUrl: '/app.html',
        });
        if (result && typeof result.catch === 'function') result.catch(() => {});
        const branded = win.CoreGuardBNPL.mountBnpl({
          element: '#bnpl-brand-slot',
          amountUsd: '250',
          tranches: 4,
          referencePriceUsd: '1',
          lang: lang === 'ar' ? 'ar' : 'en',
          endpoint: window.location.origin,
          ctaUrl: '/app.html',
          brandName: 'Souq Pi',
          brandColor: '#7C3AED',
        });
        if (branded && typeof branded.catch === 'function') branded.catch(() => {});
      } catch {
        /* the widget renders its own honest unavailable state */
      }
    })();
    return () => {
      alive = false;
    };
  }, [amount, tranches, lang]);

  return (
    <PageChrome footer="full">
      <main id="main" className="page">
        <section className="hero" style={{ paddingTop: 18 }}>
          <div className="wrap" style={{ textAlign: 'center' }}>
            <span className="eyebrow" style={{ justifyContent: 'center' }}>
              <span className="dot" />
              BUY NOW, PAY LATER · IN PI
            </span>
            <h1 className="display" style={{ fontSize: 'clamp(34px,6vw,64px)' }}>
              One checkout.
              <br />
              <span className="accent">More places to shop.</span>
            </h1>
            <p className="lede" style={{ margin: '18px auto 0', maxWidth: '62ch' }}>
              A mall, a merchant, an app or a factory adds CoreGuard BNPL with one snippet. The customer pays in
              Pi tranches. The seller is designed to be paid at origination by a licensed partner. Every step is
              sealed in a receipt anyone can verify.
            </p>
            <div className="hero-actions" style={{ justifyContent: 'center' }}>
              <a className="btn btn-primary btn-lg" href="#try">
                Build a plan
              </a>
              <a className="btn btn-ghost btn-lg" href="/how-it-works.html#partners">
                Add it to your checkout
              </a>
            </div>
            <p className="hero-note">Testnet prototype · world-readable evidence · no revenue or partners claimed</p>
            <p className="hero-note">
              This page is checkout installments. A promise between two people is{' '}
              <a href="/sanad.html" style={{ color: 'var(--orange-hi)' }}>
                Sanad
              </a>
              .
            </p>
          </div>
        </section>

        <section className="section" id="try" style={{ paddingTop: 10 }}>
          <div className="wrap">
            <div className="section-hd" style={{ textAlign: 'center' }}>
              <h2>See the plan before you commit</h2>
              <p>The preview uses the same collar math as the server. The binding plan is issued after Pi sign-in.</p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, justifyContent: 'center' }}>
                <label className="small muted">
                  Amount (USD)
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    style={{ width: 110, marginInlineStart: 6 }}
                  />
                </label>
                <label className="small muted">
                  Payments
                  <select value={tranches} onChange={(e) => setTranches(e.target.value)} style={{ marginInlineStart: 6 }}>
                    <option value="2">2</option>
                    <option value="4">4</option>
                    <option value="6">6</option>
                    <option value="12">12</option>
                  </select>
                </label>
              </div>
              <div id="bnpl-demo-slot" key={`${amount}-${tranches}-${lang}`} />
              <p className="small muted" style={{ marginTop: 0, textAlign: 'center' }}>
                Preview at a $1.00 reference price. The binding plan uses the live multi-source median.
              </p>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>Your brand, your checkout</h2>
              <p>
                Set brandName, brandColor and logoUrl. The card above is CoreGuard; the one below is a
                white-label example.
              </p>
            </div>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <div id="bnpl-brand-slot" key={`brand-${lang}`} />
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="grid grid-3">
              {STEPS.map((s) => (
                <div className="card" key={s.t}>
                  <h3 style={{ fontSize: 16 }}>{s.t}</h3>
                  <p className="small muted mt-8">{s.s}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>How repayment is protected</h2>
              <p>Four barriers. One honest bound. Evasion has no return.</p>
            </div>
            <div className="grid grid-2">
              {BARRIERS.map((b, i) => (
                <div className="card" style={{ paddingTop: 20 }} key={b.t}>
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
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <h3 style={{ fontSize: 17 }}>{b.t}</h3>
                  <p className="small muted mt-8">{b.s}</p>
                </div>
              ))}
            </div>

            <div className="card mt-14" style={{ borderColor: 'var(--orange)', background: 'rgba(255,138,0,0.06)' }}>
              <div className="card-hd">
                <h3>What we do not guarantee</h3>
                <span className="pill pill-unknown">NOT GUARANTEED</span>
              </div>
              <p className="small muted">We make evasion expensive and visible. We cannot promise repayment.</p>
              <ul className="small muted" style={{ margin: '10px 0 0', paddingInlineStart: 18 }}>
                <li>That every borrower repays.</li>
                <li>A fixed fiat value for Pi.</li>
                <li>Payment in a systemic collapse.</li>
                <li>Lending by CoreGuard. A licensed partner disburses.</li>
                <li>Mainnet, an audit, revenue or partners.</li>
              </ul>
              <p className="small muted" style={{ margin: '8px 0 0' }}>
                Any residual is reported to the micro-unit, never buried.
              </p>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>The collar, in one example</h2>
              <p>A $100 plan at $1.00 per Pi, with a 20% band.</p>
            </div>
            <div className="table-wrap">
              <table className="matrix">
                <thead>
                  <tr>
                    <th>Pi price</th>
                    <th>You pay</th>
                    <th>The seller gets</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="mono">$1.00</td>
                    <td>100 Pi</td>
                    <td>$100 — the reserve does not move</td>
                  </tr>
                  <tr>
                    <td className="mono">$0.05</td>
                    <td>125 Pi — your signing-day maximum</td>
                    <td>$80 — the reserve pays the $73.75 gap</td>
                  </tr>
                  <tr>
                    <td className="mono">$10.00</td>
                    <td>83.33 Pi</td>
                    <td>$100 — the surplus funds the reserve</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="small muted mt-14">
              The plan is denominated in value, not in a fixed Pi amount. That is what lets the buyer, the seller
              and the reserve share normal volatility instead of dumping it on one side.
            </p>
          </div>
        </section>

        <section className="section">
          <div className="wrap wrap-narrow">
            <div className="card" style={{ textAlign: 'center', padding: 30 }}>
              <span className="pill pill-orange">PARTNERS</span>
              <h2 style={{ marginTop: 14 }}>Put CoreGuard at your checkout</h2>
              <p className="small muted mt-8">
                One snippet. White-label colours and logo. English and Arabic. No keys and no custody in the
                widget.
              </p>
              <div className="hero-actions" style={{ justifyContent: 'center' }}>
                <a className="btn btn-primary btn-lg" href="/partner.html">
                  Read the partner brief
                </a>
                <a className="btn btn-ghost btn-lg" href="/developers.html">
                  Integration kit
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>
    </PageChrome>
  );
}
