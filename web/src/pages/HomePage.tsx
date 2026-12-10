/* Home: hero, live stats, the three verdicts, the flow, the boundaries. */

import React, { useEffect, useState } from 'react';
import { PageChrome, ModeChip } from '../components/Layout';
import { api } from '../lib/api';
import { currentLang, onLangChange } from '../lib/i18n';

const EXAMPLE_LINES: Array<{ k: string; v: React.ReactNode }> = [
  { k: 'receipt  ', v: 'rcpt_9f2c41a8e0b7' },
  { k: 'invoice  ', v: 'Verified merchant badge (1 Pi)' },
  { k: 'payee    ', v: 'GCGUARD…TA6QX' },
  { k: 'divider', v: null },
  { k: '01 intent      ', v: '1.00 Pi · nonce 8c1f0a9d' },
  { k: '02 authorization', v: <span className="v ok">ALLOW · 8/8 checks</span> },
  { k: '03 approval    ', v: 'server · sandbox' },
  { k: '04 execution   ', v: <span className="v ok">1.00 Pi to app wallet</span> },
  { k: '05 settlement  ', v: 'txid sbx7a3f…91c2' },
  { k: 'divider', v: null },
  { k: 'chainHead', v: '4d81be…0f7a' },
  { k: 'verdict  ', v: <span className="v ok">ALLOW</span> },
];

const FLOW: Array<{ t: string; s: string }> = [
  { t: 'Pioneer signs in with Pi', s: 'access token verified server-side against GET /v2/me' },
  { t: 'Server issues an authorization intent', s: 'amount read from the price book · single-use nonce · 10 minute expiry' },
  { t: 'Approval unlocks the wallet', s: 'only after ALLOW — POST /v2/payments/:id/approve with the Server API Key' },
  { t: 'Execution is compared, not assumed', s: 'amount + payee + txid re-checked against the intent before completion' },
  { t: 'Receipt sealed, verifiable by anyone', s: 'hash chain + HMAC signature · no account needed to check it' },
];

export default function HomePage() {
  const [stats, setStats] = useState<Record<string, number | string> | null>(null);
  const [lang, setLangState] = useState(currentLang);
  useEffect(() => {
    setLangState(currentLang());
    return onLangChange((l) => setLangState(l));
  }, []);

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
    <PageChrome footer="full" extraLinks={[{ href: '/docs.html', label: 'API Docs' }]}>
      <main id="main">
        <section className="hero">
          <div className="wrap hero-grid">
            <div>
              <span className="eyebrow">
                <span className="dot" />
                SANAD · by CoreGuard <ModeChip prefix />
              </span>
              <h1 className="display" data-i18n-html="home.hero.title">
                Lent someone Pi? Take a sanad.
                <br />
                <span className="accent">Repaid? The sanad closes with a receipt.</span>
              </h1>
              <p className="lede">
                Sanad is the documented promise between Pioneers: who owes what, by when — acknowledged by both
                Pi identities, repaid in Pi, and closed only by a sealed receipt. No screenshots, no
                &ldquo;I never received it&rdquo;. Underneath sits the same CoreGuard engine: authorization
                before the wallet opens, fail-closed verdicts, receipts anyone can replay.
              </p>
              <div className="hero-actions">
                <a className="btn btn-primary btn-lg" href="/sanad.html">
                  Create a sanad
                </a>
                <a className="btn btn-ghost btn-lg" href="/profile.html">
                  See trust profiles
                </a>
              </div>
              <p className="hero-note">
                Testnet prototype · no mainnet claim · no revenue, customers or partners claimed
              </p>
            </div>

            <div className="card" style={{ padding: 18 }}>
              <div className="flex-between mb-14">
                <span className="tiny dim mono">EXAMPLE RECEIPT</span>
                <span className="pill pill-allow">ALLOW</span>
              </div>
              <div className="receipt" style={{ fontSize: 11 }}>
                {EXAMPLE_LINES.map((line, i) =>
                  line.k === 'divider' ? (
                    <div className="hr" key={i} />
                  ) : (
                    <div key={i}>
                      <span className="k">{line.k}</span> <span className="v">{line.v}</span>
                    </div>
                  ),
                )}
              </div>
              <div className="flex-between mt-14">
                <span className="tiny dim mono">sha256 chain · HMAC-SHA256</span>
                <a className="tiny" href="/verify.html">
                  verify independently →
                </a>
              </div>
            </div>
          </div>

          <figure className="hero-banner">
            <img
              src="/assets/brand/banner-dark.png"
              alt="CoreGuard — Verify · Protect · Empower. Execution Integrity for a Smarter Onchain Future"
              width={1254}
              height={540}
              loading="lazy"
            />
            <figcaption>
              Verify · Protect · Empower — see the <a href="/brand.html">official brand identity</a>
            </figcaption>
          </figure>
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

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>One promise layer. Every Pioneer product.</h2>
              <p>Sanad leads; the store, the charity box and trust profiles run on the same receipts.</p>
            </div>
            <div className="grid grid-3">
              <div className="card">
                <span className="pill pill-orange">SANAD</span>
                <h3 className="mt-14" style={{ fontSize: 16 }}>
                  Documented promises, repaid in Pi
                </h3>
                <p className="small muted mt-8">
                  Lending between Pioneers, in one payment or in installments — acknowledged by both identities,
                  closed only by settled receipts.
                </p>
                <a className="btn btn-ghost btn-block mt-14" href="/sanad.html">
                  Open Sanad
                </a>
              </div>
              <div className="card">
                <span className="pill pill-orange">STORE</span>
                <h3 className="mt-14" style={{ fontSize: 16 }}>
                  Pioneer storefront
                </h3>
                <p className="small muted mt-8">
                  Sell digital items for Pi — unlock only for the buyer who paid, or spread the purchase across
                  installments inside the seller&rsquo;s own plan.
                </p>
                <a className="btn btn-ghost btn-block mt-14" href="/store.html">
                  Visit the store
                </a>
              </div>
              <div className="card">
                <span className="pill pill-orange">CHARITY</span>
                <h3 className="mt-14" style={{ fontSize: 16 }}>
                  Charity box
                </h3>
                <p className="small muted mt-8">
                  Donations settle as receipts; the public ledger is recomputed from them on every view. Nobody
                  edits the total.
                </p>
                <a className="btn btn-ghost btn-block mt-14" href="/charity.html">
                  Open the charity box
                </a>
              </div>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <span className="pill pill-orange">Buy Now, Pay Later · Pi only</span>
              <h2 style={{ marginTop: 12 }}>Financing where nobody pays on trust alone</h2>
              <p>
                Circles, installments and partner settlement run on the same receipts: obligations are
                collateral-complete before money moves, and uncertainty is labelled instead of hidden.
              </p>
            </div>
            <div className="grid grid-3">
              <div className="card">
                <span className="pill pill-orange">CIRCLES</span>
                <h3 className="mt-14" style={{ fontSize: 16 }}>
                  Turn one locks its whole remaining debt
                </h3>
                <p className="small muted mt-8">
                  In a five-member circle of 100 Pi shares, position one receives the 500 Pi pot but first locks
                  its remaining 400 Pi of obligations and keeps 150 Pi of the pot as drip retention, releasing 350
                  Pi now. The last position locks zero and releases in full: early turns are credit, late turns
                  are savings.
                </p>
                <p className="small muted mt-8">
                  If a contribution is missed, coverage absorbs it in a fixed order: retained drip, then guarantor
                  stake, then the member lock — and any residue is reported, never hidden. UNKNOWN evidence holds
                  the member in review; it never declares a default.
                </p>
                <a className="btn btn-ghost btn-block mt-14" href="/circle.html">
                  See assured circles
                </a>
              </div>
              <div className="card">
                <span className="pill pill-orange">SHIELD</span>
                <h3 className="mt-14" style={{ fontSize: 16 }}>
                  Installments that intercept income
                </h3>
                <p className="small muted mt-8">
                  RepaymentShield grows limits only from settled receipts, releases the next tranche only after the
                  previous one settles, and applies a fixed share of every verified sale to outstanding debt
                  before the seller can withdraw the rest.
                </p>
                <a className="btn btn-ghost btn-block mt-14" href="/sanad.html">
                  Borrowing on evidence
                </a>
              </div>
              <div className="card">
                <span className="pill pill-orange">PARTNERS</span>
                <h3 className="mt-14" style={{ fontSize: 16 }}>
                  Partners settle in Pi — and prefer it
                </h3>
                <p className="small muted mt-8">
                  Settlement always leaves the platform in Pi. As settled Pi volume grows, fees step down from 250
                  to 120 bps, consumer cashback rises, and settlement turns priority. Conversion afterwards is the
                  partner&rsquo;s own private choice, outside CoreGuard.
                </p>
                <a className="btn btn-ghost btn-block mt-14" href="/partner.html">
                  Partner settlement terms
                </a>
              </div>
            </div>
            <div className="card showcase-card mt-14">
              <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#FFB03A,#FF8A00 55%,#E85D04)' }}>
                <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                <div className="showcase-top">
                  <span className="pill pill-orange">BNPL</span>
                </div>
                <div className="showcase-name">Buy Now, Pay Later — in Pi only</div>
              </div>
              <div className="showcase-body">
                <p className="small muted mt-8">
                  Any mall, merchant, app, company or factory — on Pi or beyond it — can offer CoreGuard
                  installments: the customer pays in Pi tranches, the seller is paid at origination by our
                  licensed lending partner, and volatility is shared by the collar reserve, never dumped on one
                  party.
                </p>
                <a className="btn btn-ghost btn-block mt-14" href="/partner.html">
                  Add CoreGuard to your checkout
                </a>
              </div>
            </div>
            <p className="small muted mt-14">
              Honest bounds: no system can guarantee that everyone pays. Collateral-complete design removes the
              unsecured surface instead. Financing is indicative until a licensed partner disburses in your
              country.
            </p>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>One alphabet for every financial moment</h2>
              <p>
                Eleven Pi-native services under one shield: borrow, buy, gift, advance, drive, grow and pay your
                people — all denominated in Pi and proven by receipts.
              </p>
            </div>
            <div className="grid grid-3">
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#FFB03A,#FF8A00 55%,#E85D04)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">BUILT</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'سَنَد' : 'SANAD'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">Buy now, documented by receipt</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/sanad.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#243145,#0B0F14)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">ROADMAP</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'صكّ' : 'SAKK'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">The prepaid Pi card, issued with licensed partners</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/partner.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#3A4A5E,#141C26)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">BUILT</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'سوق' : 'SOUQ'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">The Pi marketplace with instant cashback</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/store.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#FFB03A,#FF8A00 55%,#E85D04)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">BUILT</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'هدية' : 'HADIA'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">Gift cards with receipt-grade provenance</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/store.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#243145,#0B0F14)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">PARTNER</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'سلف' : 'SALAF'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">Turn settled invoices into advances</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/sanad.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#3A4A5E,#141C26)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">PARTNER</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'قرض' : 'QARD'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">Loans priced from settled evidence</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/sanad.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#FFB03A,#FF8A00 55%,#E85D04)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">PARTNER</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'زين' : 'ZAYN'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">Luxury, travel and homes — collateral-complete</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/store.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#243145,#0B0F14)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">PARTNER</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'طريق' : 'TARIQ'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">Your car, financed on verified evidence</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/sanad.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#3A4A5E,#141C26)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">ROADMAP</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'نماء' : 'NAMAA'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">Growth products with licensed partners</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/circle.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#FFB03A,#FF8A00 55%,#E85D04)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">PARTNER</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'ميزان' : 'MIZAN'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">Payroll and partner settlement in Pi</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/partner.html">
                    Explore
                  </a>
                </div>
              </div>
              <div className="card showcase-card">
                <div className="showcase-band" style={{ background: 'linear-gradient(135deg,#243145,#0B0F14)' }}>
                  <img className="showcase-mark" src="/assets/brand/shield.png" alt="" aria-hidden="true" />
                  <div className="showcase-top">
                    <span className="pill pill-orange">BUILT</span>
                  </div>
                  <div className="showcase-name">{lang === 'ar' ? 'دورة' : 'DAWRA'}</div>
                </div>
                <div className="showcase-body">
                  <p className="small muted mt-8">Circles where every turn is collateral-complete</p>
                  <a className="btn btn-ghost btn-block mt-14" href="/circle.html">
                    Explore
                  </a>
                </div>
              </div>
            </div>
            <p className="small muted mt-14">
              Built on Pi rails today; cards and investment products arrive through regulated partners, country by
              country.
            </p>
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
                  <a className="btn btn-ghost btn-block mt-14" href="/attack.html">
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
                  <a className="btn btn-ghost btn-block mt-14" href="/developers.html">
                    Integration kit
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>Real value is sustainable daily use, not price</h2>
              <p>
                For merchants, malls, apps and companies — inside Pi&rsquo;s ecosystem or beyond it: your
                customers become Pioneers who pay, borrow on sanads, save in circles and donate, all denominated
                in Pi and all proven by receipts. Partners keep the sale; CoreGuard keeps the record.
              </p>
            </div>
            <div className="hero-actions">
              <a className="btn btn-primary btn-lg" href="/developers.html#partner">
                Partner with Sanad
              </a>
              <a className="btn btn-ghost btn-lg" href="/charity.html">
                Open the charity box
              </a>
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
