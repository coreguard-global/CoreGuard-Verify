/* How BNPL works: the Pioneer path, the partner gateway, repayment controls,
 * the settlement model (buyers pay Pi only) and the honest limits. */

import React from 'react';
import { PageChrome } from '../components/Layout';

const PIONEER_STEPS = [
  {
    t: 'Activate with Pi',
    s: 'Open the app in Pi Browser and sign in with the official Pi SDK. Your Pi identity is the account. There is no separate password and no card.',
  },
  {
    t: 'Pick the item and the plan',
    s: 'At any partner checkout with the widget, choose 2–12 payments. The card shows the total, the service fee and the most Pi each tranche can ever cost.',
  },
  {
    t: 'Confirm one binding plan',
    s: 'The server issues the schedule, not the browser. One purchase, one plan, one receipt chain. The partner delivers the item or service.',
  },
  {
    t: 'Pay the tranches in Pi',
    s: 'Each payment settles in Pi and is sealed in a receipt. Reminders arrive before the due date. Your passport records every settled tranche.',
  },
];

const LATE_STEPS = [
  'A reminder goes out before the due date. A short grace window is written into the plan.',
  'The plan freezes. No new installment plan opens while anything is overdue.',
  'A fixed share of every verified sale at a partner is intercepted and pays the debt first.',
  'The named guarantor covers the first loss before the platform does.',
  'Past the grace window, contradictory evidence can produce DEFAULT_EVIDENCED. Missing evidence stays UNKNOWN_HOLD, never a default.',
  'The portable passport carries the record to every lender, offline. Disputes have a recorded path.',
];

const SETTLEMENT = [
  {
    t: 'The buyer pays Pi only',
    s: 'Every installment is denominated and settled in Pi. This is not optional and not converted at checkout.',
  },
  {
    t: 'The partner is paid at origination',
    s: 'A licensed lending partner funds the purchase. The partner does not wait months for the buyer, and does not carry Pi price risk.',
  },
  {
    t: 'Settlement is in your currency',
    s: 'The partner can settle in Pi, cash or a local currency. Accepting Pi directly is welcome, but it is not required to use the gateway.',
  },
];

const PARTNER_STEPS = [
  {
    t: 'Apply and verify the business',
    s: 'Company name, beneficial owner, country and sanctions attestation. Merchant and finance partners go through KYB before a pilot.',
  },
  {
    t: 'Agree the commercial terms',
    s: 'Settlement currency, merchant discount, plan presets, refund and dispute rules. The total buyer cost is disclosed before signing.',
  },
  {
    t: 'Test in the sandbox',
    s: 'Use the sandbox key to mount the widget and the quote API. Run a plan, a repayment and a refusal before real money is involved.',
  },
  {
    t: 'Embed one snippet',
    s: 'Add the script and one div. Set brandName, brandColor and logoUrl. No keys and no custody in the browser widget.',
  },
  {
    t: 'Go live with the checklist',
    s: 'Publish the disclosures, support route, refund policy and the licensed partner for your country. Then enable the checkout.',
  },
];

const BENEFITS = [
  ['More completed checkouts', 'Installments remove the “not this month” objection without discounting the item.'],
  ['No Pi price risk', 'You are paid at origination. The collar and reserve absorb normal volatility.'],
  ['White-label surface', 'Your name, colour and logo on the card. CoreGuard stays the proof layer.'],
  ['One integration', 'One snippet for a site or app, plus an API for custom checkouts and ERPs.'],
  ['Receipts, not promises', 'Every plan and payment is evidence a third party can verify without trusting us.'],
  ['A pilot, not a leap', 'Start with one checkout, one market and measured repayment before scaling.'],
];

const FAQ = [
  {
    q: 'Is BNPL live on mainnet?',
    a: 'No. It is a testnet prototype. Disbursement needs a licensed partner in the launch country, and mainnet needs Pi Core Team approval. Plans are indicative until that partner disburses.',
  },
  {
    q: 'Do buyers need to accept Pi as a merchant?',
    a: 'Buyers always pay their installments in Pi. The partner does not need to accept Pi directly: settlement can be in cash or a local currency through the licensed partner. If the partner wants to accept Pi too, that works.',
  },
  {
    q: 'What if Pi crashes during the plan?',
    a: 'Inside the 20% band the Pi amount floats. Below the floor the buyer pays no more than the maximum shown at signing, and the reserve tops the seller up. A systemic collapse can still leave a loss; that residual is reported, not hidden.',
  },
  {
    q: 'What happens if a buyer never pays?',
    a: 'The plan freezes, new credit stops, revenue is intercepted, the guarantor covers first loss and the passport records the default. The partner was already funded at origination. No system can promise zero loss.',
  },
  {
    q: 'How is this different from Sanad?',
    a: 'Sanad records a promise between two people, such as a loan to a friend. BNPL is an installment plan at a partner checkout. They share the receipt engine, but they are different products.',
  },
];

export default function HowItWorksPage() {
  return (
    <PageChrome footer="full">
      <main id="main" className="page">
        <section className="hero" style={{ paddingTop: 18 }}>
          <div className="wrap" style={{ textAlign: 'center' }}>
            <span className="eyebrow" style={{ justifyContent: 'center' }}>
              <span className="dot" /> INSTALLMENTS IN PI · END TO END
            </span>
            <h1 className="display" style={{ fontSize: 'clamp(34px,6vw,60px)' }}>
              From sign-in to settled.
              <br />
              <span className="accent">One plan, one record.</span>
            </h1>
            <p className="lede" style={{ margin: '18px auto 0', maxWidth: '64ch' }}>
              A plain guide for Pioneers who want to pay over time, and for partners who want to add the
              installment gateway without becoming a bank.
            </p>
            <div className="hero-actions" style={{ justifyContent: 'center' }}>
              <a className="btn btn-primary btn-lg" href="#pioneers">
                I am a Pioneer
              </a>
              <a className="btn btn-ghost btn-lg" href="#partners">
                I am a partner
              </a>
            </div>
            <p className="hero-note">Testnet prototype · no revenue, customers or partners claimed</p>
          </div>
        </section>

        <section className="section" id="pioneers" style={{ paddingTop: 12 }}>
          <div className="wrap">
            <div className="section-hd">
              <h2>For Pioneers: buy now, pay in Pi</h2>
              <p>
                You need a Pi account and Pi Browser. You do not need a card, a bank account or a credit
                history with us. The plan itself is the commitment.
              </p>
            </div>
            <div className="grid grid-2">
              {PIONEER_STEPS.map((s, i) => (
                <div className="card" key={s.t}>
                  <span className="eyebrow">{String(i + 1).padStart(2, '0')}</span>
                  <h3 style={{ fontSize: 17, marginTop: 12 }}>{s.t}</h3>
                  <p className="small muted mt-8">{s.s}</p>
                </div>
              ))}
            </div>
            <div className="card mt-14">
              <div className="card-hd">
                <h3>What you see before you sign</h3>
                <span className="pill pill-orange">NO SURPRISES</span>
              </div>
              <ul className="small muted" style={{ margin: 0, paddingInlineStart: 18 }}>
                <li>Total cost, service fee, number of tranches and due dates.</li>
                <li>The worst-case Pi amount per tranche at the floor price.</li>
                <li>The partner, the item and the refund route.</li>
                <li>The late-charge term and the grace window, in writing.</li>
              </ul>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>If a payment is late, or someone tries to evade</h2>
              <p>
                Evasion has no return. The controls are boring on purpose, and every step is recorded.
              </p>
            </div>
            <div className="card">
              <ol className="small muted" style={{ margin: 0, paddingInlineStart: 20, display: 'grid', gap: 8 }}>
                {LATE_STEPS.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
            <div className="card mt-14" style={{ borderColor: 'var(--orange)', background: 'rgba(255,138,0,0.06)' }}>
              <div className="card-hd">
                <h3>What we do not guarantee</h3>
                <span className="pill pill-unknown">NOT GUARANTEED</span>
              </div>
              <p className="small muted" style={{ marginBottom: 0 }}>
                We do not promise that every borrower repays, a fixed fiat value for Pi, payment in a
                systemic collapse, lending by CoreGuard, mainnet, an audit, revenue or partners.
              </p>
            </div>
          </div>
        </section>

        <section className="section" id="partners">
          <div className="wrap">
            <div className="section-hd">
              <h2>For partners: add installments, keep your currency</h2>
              <p>
                You bring the product or service. We bring Pi buyers, the plan engine, the repayment
                controls and the receipts. A licensed partner brings the capital.
              </p>
            </div>
            <div className="grid grid-3">
              {SETTLEMENT.map((s) => (
                <div className="card" key={s.t}>
                  <h3 style={{ fontSize: 16 }}>{s.t}</h3>
                  <p className="small muted mt-8">{s.s}</p>
                </div>
              ))}
            </div>

            <div className="section-hd mt-14" style={{ marginTop: 34 }}>
              <h2 style={{ fontSize: 22 }}>Activate the gateway in five steps</h2>
            </div>
            <div className="grid grid-2">
              {PARTNER_STEPS.map((s, i) => (
                <div className="card" key={s.t}>
                  <span className="eyebrow">{String(i + 1).padStart(2, '0')}</span>
                  <h3 style={{ fontSize: 16, marginTop: 12 }}>{s.t}</h3>
                  <p className="small muted mt-8">{s.s}</p>
                </div>
              ))}
            </div>

            <div className="card mt-14">
              <div className="card-hd">
                <h3>Why a partner adds the gateway</h3>
                <span className="pill pill-orange">PARTNER CASE</span>
              </div>
              <div className="grid grid-2">
                {BENEFITS.map(([t, s]) => (
                  <div key={t}>
                    <strong style={{ fontSize: 13.5 }}>{t}</strong>
                    <p className="small muted" style={{ margin: '4px 0 10px' }}>
                      {s}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="section" id="guarantees">
          <div className="wrap">
            <div className="section-hd">
              <h2>How the partner gets paid, and how repayment is enforced</h2>
              <p>
                The partner is designed to be paid at origination by a licensed lending partner. CoreGuard
                does not lend and does not hold customer Pi.
              </p>
            </div>
            <div className="grid grid-2">
              <div className="card">
                <h3 style={{ fontSize: 16 }}>Before origination</h3>
                <ul className="small muted" style={{ margin: '8px 0 0', paddingInlineStart: 18 }}>
                  <li>Business verification and sanctions attestation.</li>
                  <li>Collateral or deposit where the risk model requires one.</li>
                  <li>Limits set by settled history, not by claims.</li>
                  <li>First-loss reserve and, where claimed, real insurance in writing.</li>
                </ul>
              </div>
              <div className="card">
                <h3 style={{ fontSize: 16 }}>After origination</h3>
                <ul className="small muted" style={{ margin: '8px 0 0', paddingInlineStart: 18 }}>
                  <li>Revenue intercept on every verified sale.</li>
                  <li>Guarantor first loss and a named reserve holder.</li>
                  <li>Freeze, no new plans and a portable default record.</li>
                  <li>Origination pauses when the reserve is thin.</li>
                </ul>
              </div>
            </div>
            <p className="small muted mt-14">
              This is protection, not a zero-loss promise. A systemic collapse can exhaust the reserve. Any
              residual is reported to the micro-unit, and the partner sees the limit before the plan opens.
            </p>
          </div>
        </section>

        <section className="section" id="technology">
          <div className="wrap">
            <div className="section-hd">
              <h2>The technology, without the fog</h2>
              <p>Four pieces do the work. Each one can be checked.</p>
            </div>
            <div className="grid grid-2">
              <div className="card">
                <h3 style={{ fontSize: 16 }}>Value-denominated plan</h3>
                <p className="small muted mt-8">
                  The debt is value, not a fixed Pi number. A 20% collar sets the floor and cap. The buyer
                  sees the maximum Pi per tranche at signing.
                </p>
              </div>
              <div className="card">
                <h3 style={{ fontSize: 16 }}>One shared plan engine</h3>
                <p className="small muted mt-8">
                  The server quote and the widget preview call the same function. The number on the card is
                  the number the server issues.
                </p>
              </div>
              <div className="card">
                <h3 style={{ fontSize: 16 }}>Evidence receipts</h3>
                <p className="small muted mt-8">
                  Plans, payments and refusals are chained and sealed. A stranger can verify a receipt
                  without an account or our server.
                </p>
              </div>
              <div className="card">
                <h3 style={{ fontSize: 16 }}>Soroban escrow, testnet</h3>
                <p className="small muted mt-8">
                  The same collar runs as a Soroban contract: value plans, reserve top-ups, evident default
                  and batch processing. It is a testnet build, not an audited mainnet deployment.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="section" id="faq">
          <div className="wrap wrap-narrow">
            <div className="section-hd">
              <h2>Straight answers</h2>
            </div>
            <div className="grid" style={{ gap: 10 }}>
              {FAQ.map((f) => (
                <details className="card" key={f.q} style={{ padding: '16px 18px' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{f.q}</summary>
                  <p className="small muted" style={{ margin: '10px 0 0' }}>
                    {f.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap wrap-narrow">
            <div className="card" style={{ textAlign: 'center', padding: 30 }}>
              <span className="pill pill-orange">START SMALL</span>
              <h2 style={{ marginTop: 14 }}>One checkout. One market. One measured pilot.</h2>
              <p className="small muted mt-8">
                Bring a product or a store. We will test the plan, the repayment and the receipts with you.
              </p>
              <div className="hero-actions" style={{ justifyContent: 'center' }}>
                <a className="btn btn-primary btn-lg" href="/partner.html">
                  Apply as a partner
                </a>
                <a className="btn btn-ghost btn-lg" href="/bnpl.html">
                  Try the widget
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>
    </PageChrome>
  );
}
