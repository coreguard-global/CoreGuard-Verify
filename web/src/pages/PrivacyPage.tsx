/* Privacy policy. */

import React from 'react';
import { PageChrome } from '../components/Layout';
import { t } from '../lib/i18n';

const liStyle: React.CSSProperties = { margin: '10px 0 0', paddingLeft: 18, lineHeight: 1.85 };

export default function PrivacyPage() {
  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap wrap-narrow">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Privacy policy
            </span>
            <h1>What we store, and what we never touch.</h1>
            <p className="tiny dim">Last updated 4 December 2026 · Pi-only settlement</p>
          </div>

          <div className="stack">
            <section className="card">
              <h3>We store</h3>
              <ul className="small muted" style={liStyle}>
                <li data-i18n-html="privacy.weStore">
                  Your app-scoped Pi <code>uid</code> and username, as returned by the Pi Platform API.
                </li>
                <li>The invoice, the authorization intent (amount, nonce, expiry), the payment id and the transaction id.</li>
                <li>The evidence receipt: the ordered steps, the policy checks and their outcomes.</li>
                <li>An in-memory session cookie signed with a system key, valid for eight hours.</li>
              </ul>
            </section>

            <section className="card">
              <h3>We never receive</h3>
              <ul className="small muted" style={liStyle}>
                <li>Your Pi password, passphrase, wallet private key or recovery phrase.</li>
                <li>Your KYC documents, phone number or email address.</li>
                <li>Any ability to move funds: the app approves and completes payments; the Pioneer signs them in the Pi wallet.</li>
              </ul>
            </section>

            <section className="card">
              <h3>Retention and deletion</h3>
              <p className="small muted">
                {t('Payment evidence remains in the deployment records. My installments lets you export your statement with receipt identifiers. Storage and retention depend on the deployment; no immutable or unlimited retention is promised.')}
                <a href="/installments">{t('Open My installments')}</a>
              </p>
            </section>

            <section className="card">
              <h3>Third parties</h3>
              <p className="small muted">
                {t('Pi Network’s Platform API receives the access token used to verify a session and the payment ids used to approve and complete payments.')}
              </p>
            </section>

            <section className="card">
              <h3>Contact</h3>
              <p className="small muted">
                CoreGuard Global — the contact address published in the Pi Developer Portal entry for this app.
              </p>
            </section>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
