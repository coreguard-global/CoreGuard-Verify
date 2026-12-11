/* BNPL live demo: the embeddable CoreGuard widget, mounted with the live
 * multi-source median reference price, plus the worked collar example. The widget computes
 * its preview locally; the binding plan is issued server-side after official
 * Pi sign-in inside the app. */

import React, { useEffect, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { currentLang, onLangChange } from '../lib/i18n';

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
          lang: lang === 'ar' ? 'ar' : 'en',
        });
        if (result && typeof result.catch === 'function') result.catch(() => {});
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
        <div className="wrap">
          <div className="page-hd" style={{ textAlign: 'center' }}>
            <span className="pill pill-orange">BNPL</span>
            <h1 style={{ marginTop: 14 }}>Buy Now, Pay Later — in Pi only</h1>
            <p style={{ fontSize: 17, color: 'var(--muted)', marginTop: 10 }}>
              Try the live widget below: choose an amount, watch the collar plan compute at the live Pi price, then
              continue inside CoreGuard to confirm.
            </p>
          </div>

          <div style={{ maxWidth: 440, margin: '0 auto' }}>
            <div className="flex flex-wrap" style={{ gap: 12, justifyContent: 'center', marginBottom: 16 }}>
              <label className="small muted">
                Amount (USD){' '}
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
                Payments{' '}
                <select
                  value={tranches}
                  onChange={(e) => setTranches(e.target.value)}
                  style={{ marginInlineStart: 6 }}
                >
                  <option value="2">2</option>
                  <option value="4">4</option>
                  <option value="6">6</option>
                  <option value="12">12</option>
                </select>
              </label>
            </div>
            <div id="bnpl-demo-slot" key={`${amount}-${tranches}-${lang}`} />
          </div>

          <section className="card" style={{ marginTop: 28 }}>
            <div className="card-hd">
              <h3>How the collar protects everyone</h3>
            </div>
            <p className="small muted">Example — a $100 tranche at $1.00: pay 100 Pi, seller receives $100.</p>
            <p className="small muted mt-8">
              If Pi falls to $0.05: you pay at most 125 Pi (capped), the seller is floored at $80 by the reserve.
            </p>
            <p className="small muted mt-8">
              If Pi rises to $10: you pay 83.33 Pi, the seller receives exactly $100, and the surplus funds the
              reserve.
            </p>
            <div className="hero-actions mt-14">
              <a className="btn btn-primary btn-lg" href="/app.html">
                Try it in the app
              </a>
              <a className="btn btn-ghost btn-lg" href="/partner.html">
                Add CoreGuard to your checkout
              </a>
            </div>
          </section>

          <div className="grid grid-3 mt-14">
            <div className="card card-tight">
              <h3 style={{ fontSize: 15 }}>1 · Pick a plan at checkout</h3>
              <p className="small muted mt-8">The widget shows your tranches and the most Pi you can ever owe for each one.</p>
            </div>
            <div className="card card-tight">
              <h3 style={{ fontSize: 15 }}>2 · Confirm inside CoreGuard</h3>
              <p className="small muted mt-8">
                Sign in with Pi (official SDK, native consent) and the binding plan is issued server-side.
              </p>
            </div>
            <div className="card card-tight">
              <h3 style={{ fontSize: 15 }}>3 · Pay in Pi, month by month</h3>
              <p className="small muted mt-8">
                Each installment settles in Pi by the collar formula; your schedule groups every plan in one place.
              </p>
            </div>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
