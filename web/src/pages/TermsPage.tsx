/* Terms of use. */

import React from 'react';
import { PageChrome } from '../components/Layout';
import { t } from '../lib/i18n';

const liStyle: React.CSSProperties = { margin: '10px 0 0', paddingLeft: 18, lineHeight: 1.85 };
const pStyle: React.CSSProperties = { margin: '10px 0 0', lineHeight: 1.85 };

export default function TermsPage() {
  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap wrap-narrow">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Terms of use
            </span>
            <h1>The rules of this payment app.</h1>
            <p className="tiny dim">Last updated 7 December 2026 · Pi-only settlement</p>
          </div>

          <div className="stack">
            <section className="card">
              <h3>What this is</h3>
              <p className="small muted" style={pStyle}>
                CoreGuard Verify is an independent Pi payment app. It is not endorsed by Pi Network, and
                nothing here is financial advice. Pi, Pi Network and the Pi logo are trademarks of the Pi
                Community Company.
              </p>
            </section>

            <section className="card">
              <h3>Payments</h3>
              <ul className="small muted" style={liStyle}>
                <li>
                  You sign every transaction yourself in the Pi wallet. This app never receives your passphrase,
                  wallet private key, or recovery phrase.
                </li>
                <li>
                  This app never holds, moves, or custodies funds. It approves and completes payments through the
                  Pi Platform API, and verifies them against the ledger.
                </li>
                <li>
                  Verification is evidence, not a guarantee of safety: <code>VERIFIED ≠ SAFE</code>, and an
                  unknown result is never treated as success.
                </li>
              </ul>
            </section>

            <section className="card">
              <h3>Acceptable use</h3>
              <ul className="small muted" style={liStyle}>
                <li>{t('Use this app only for lawful purposes. Check the payment-environment label before paying: MAINNET live uses mainnet Pi; TESTNET live uses testnet Pi. Never confuse the two.')}</li>
                <li>Do not use it to deceive Pioneers about whether a payment happened.</li>
                <li>Report suspected bugs through the contact published in the Pi Developer Portal entry for this app.</li>
              </ul>
            </section>

            <section className="card">
              <h3>No warranty</h3>
              <p className="small muted" style={pStyle}>
                The software is provided &ldquo;as is&rdquo;, without warranty of any kind. The code is open source
                under the MIT License; the brand and documentation are protected. See the{' '}
                <a href="/privacy">Privacy policy</a> for what is stored and what is never touched.
              </p>
            </section>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
