/* Developer kit: three-line integration, API table, capability matrix, PiNet. */

import React, { useEffect, useState } from 'react';
import { PageChrome, ModeChip, useConfig } from '../components/Layout';
import { loadConfig } from '../lib/session';
import { api, toast } from '../lib/api';
import type { PublicConfig } from '../lib/types';

const CAP_LABELS: Record<string, string> = {
  piAuth: 'Pi sign-in (server verified)',
  piPayments: 'Pi payments (U2A approve + complete)',
  receipts: 'Evidence receipts (hash chain + seal)',
  replayProtection: 'Replay + duplicate protection',
  retrySafety: 'Retry + resume an interrupted payment',
  attackLab: 'Adversarial attack lab',
  piNetHosting: 'PiNet hosting + domain proof',
  piNetSubdomain: 'PiNet subdomain registration',
  mainnet: 'Mainnet settlement',
};

const API_ROWS: Array<{ method: string; path: string; purpose: React.ReactNode }> = [
  {
    method: 'POST',
    path: '/api/session',
    purpose: (
      <span data-i18n-html="developers.session">
        Exchange a Pi access token for a verified session (server calls <code>GET /v2/me</code>)
      </span>
    ),
  },
  { method: 'GET', path: '/api/invoices', purpose: 'Published price book' },
  { method: 'POST', path: '/api/invoices', purpose: 'Publish an invoice (label + amount) — store owner only' },
  {
    method: 'GET',
    path: '/api/merchant',
    purpose: 'Who owns the store (handle only), whether this session is that owner, and the ownership policy',
  },
  {
    method: 'GET',
    path: '/api/merchant/summary',
    purpose: 'Payment ledger and totals — store owner only (401 anonymous, 403 another Pioneer)',
  },
  {
    method: 'POST',
    path: '/api/merchant/claim',
    purpose: (
      <>
        Sandbox demo only: claim an unowned store once. A live deployment configures its owner with{' '}
        <code>PI_MERCHANT_UID</code> and refuses claims
      </>
    ),
  },
  { method: 'POST', path: '/api/intents', purpose: 'Create an authorization intent: amount, payee, nonce, expiry' },
  {
    method: 'POST',
    path: '/api/payments/authorize',
    purpose: (
      <span data-i18n-html="developers.authorize">
        Policy decision, then <code>/v2/payments/:id/approve</code> if ALLOW
      </span>
    ),
  },
  {
    method: 'POST',
    path: '/api/payments/complete',
    purpose: (
      <span data-i18n-html="developers.complete">
        Re-read the payment, compare to intent, then <code>/v2/payments/:id/complete</code>
      </span>
    ),
  },
  { method: 'GET', path: '/api/receipts/:id', purpose: 'Fetch a sealed receipt' },
  { method: 'POST', path: '/api/verify/receipt', purpose: 'Stateless verification of any receipt' },
  {
    method: 'POST',
    path: '/api/payments/resume',
    purpose: 'Finish a payment Pi interrupted; idempotent, and UNKNOWN when it cannot be tied to an intent',
  },
  { method: 'GET', path: '/api/badge/:invoiceId', purpose: 'Badge data, verified receipts only' },
];

function capabilityColor(v: string): string {
  return v === 'LIVE' || v === 'BUILT' || v === 'DECLARED'
    ? 'var(--allow)'
    : v === 'SANDBOX' || v === 'READY'
      ? 'var(--unknown)'
      : 'var(--muted-2)';
}

export default function DevelopersPage() {
  const ctxCfg = useConfig();
  const [cfg, setCfg] = useState<PublicConfig | null>(ctxCfg);
  const [partnerCompany, setPartnerCompany] = useState('');
  const [partnerType, setPartnerType] = useState('merchant');
  const [partnerEmail, setPartnerEmail] = useState('');
  const [partnerMessage, setPartnerMessage] = useState('');
  const [partnerCountry, setPartnerCountry] = useState('EG');
  const [partnerSanctions, setPartnerSanctions] = useState(false);
  const [partnerBusy, setPartnerBusy] = useState(false);

  const applyPartner = async () => {
    if (!partnerCompany.trim()) return toast('Write your company or team name', 'error');
    if (!partnerSanctions) return toast('The sanctions attestation is required', 'error');
    if (partnerMessage.trim().length < 10) return toast('A short message (10+ characters) helps us scope the pilot', 'error');
    setPartnerBusy(true);
    try {
      await api('/api/partners/apply', {
        method: 'POST',
        body: {
          company: partnerCompany.trim(),
          type: partnerType,
          contactEmail: partnerEmail.trim() || undefined,
          message: partnerMessage.trim(),
          countryCode: partnerCountry,
          beneficialOwner: partnerCompany.trim(),
          sanctionsAttestation: true,
        },
      });
      toast('Application received — we reply to verified partners only, no promises attached', 'ok');
      setPartnerCompany('');
      setPartnerEmail('');
      setPartnerMessage('');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Application failed — sign in with Pi first', 'error');
    } finally {
      setPartnerBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    void loadConfig().then((c) => {
      if (alive && c) setCfg(c);
    });
    return () => {
      alive = false;
    };
  }, []);

  const pinet = cfg?.pinet || {};
  const pinetReady = pinet.hosting === 'READY';

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" />
              Integration kit · <ModeChip prefix />
            </span>
            <h1>Add verified payments in three lines.</h1>
            <p data-i18n-html="developers.intro">
              You already have a Pi payment flow: <code>onReadyForServerApproval</code> hits your server, then{' '}
              <code>onReadyForServerCompletion</code> does. CoreGuard replaces the body of those two handlers.
              Nothing else in your app changes.
            </p>
          </div>

          <div className="split">
            <div className="stack">
              <section className="card">
                <div className="card-hd">
                  <h3>1 · Install</h3>
                  <a className="tiny" href="/sdk/pi-verify.mjs" download>
                    download SDK →
                  </a>
                </div>
                <pre className="code">
                  <span className="c"># no build step, no dependencies</span>
                  {'\n'}
                  {'curl -O https://your-coreguard-host/sdk/pi-verify.mjs'}
                </pre>
              </section>

              <section className="card">
                <div className="card-hd">
                  <h3>2 · Wire your two handlers</h3>
                  <span className="pill pill-orange">fail closed</span>
                </div>
                <pre className="code">
                  {`import { createPiVerify, GuardRefusal } from './sdk/pi-verify.mjs';

const guard = createPiVerify({ endpoint: 'https://your-coreguard-host' });

app.post('/api/payments/approve', async (req, res) => {
  try {
    await guard.authorize({ intentId: req.session.intentId, paymentId: req.body.paymentId });
    res.json({ ok: true });          // wallet unlocks
  } catch (e) {
    res.status(402).json({ verdict: e.verdict, reason: e.reason });
  }
});

app.post('/api/payments/complete', async (req, res) => {
  try {
    const { receipt } = await guard.complete({ ...req.body, intentId: req.session.intentId });
    res.json({ ok: true, receiptId: receipt.receiptId });
  } catch (e) {
    res.status(402).json({ verdict: e.verdict, reason: e.reason }); // never mark paid
  }
});`}
                </pre>
                <p className="small muted mt-14" data-i18n-html="developers.failclosed">
                  Both helpers throw on <strong>BLOCK</strong> and on <strong>UNKNOWN</strong>. An app that
                  forgets to handle the throw cannot accidentally settle.
                </p>
              </section>

              <section className="card" id="api">
                <div className="card-hd">
                  <h3>3 · API</h3>
                  <span className="tiny dim mono">all amounts server-side</span>
                </div>
                <div className="table-wrap">
                  <table className="matrix table-api">
                    <thead>
                      <tr>
                        <th>Method</th>
                        <th>Path</th>
                        <th>Purpose</th>
                      </tr>
                    </thead>
                    <tbody>
                      {API_ROWS.map((r) => (
                        <tr key={r.method + r.path}>
                          <td className="mono">{r.method}</td>
                          <td className="mono">{r.path}</td>
                          <td>{r.purpose}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="tiny dim mt-14">
                  <strong style={{ color: 'var(--ice)' }}>Rate limits.</strong> Every call is counted per session
                  and per IP in a one-minute window — the attack lab and the payment routes most tightly. A refused
                  call answers <code>429</code> with <code>Retry-After</code> and writes nothing. Budgets are
                  published at <code>/api/config</code>.
                </p>
                <p className="tiny dim mt-14">
                  <strong style={{ color: 'var(--ice)' }}>Retry contract.</strong> <code>authorize</code> and{' '}
                  <code>complete</code> are idempotent on <code>paymentId</code>: repeating them returns the same
                  sealed answer instead of approving, charging or judging twice. Only <code>GET</code> calls are
                  retried automatically — a money mutation is never repeated blindly, the payment state is re-read.
                </p>
              </section>
            </div>

            <aside className="sidebar stack">
              <div className="card">
                <div className="card-hd">
                  <h3>Capability matrix</h3>
                  <span className="tiny dim mono">honest states</span>
                </div>
                <table className="matrix">
                  <thead>
                    <tr>
                      <th>Capability</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody id="matrix-body">
                    {cfg?.capabilities ? (
                      Object.entries(cfg.capabilities)
                        .filter(([k]) => CAP_LABELS[k])
                        .map(([k, v]) => (
                          <tr key={k}>
                            <td>{CAP_LABELS[k]}</td>
                            <td className="state" style={{ color: capabilityColor(v) }}>
                              {v}
                            </td>
                          </tr>
                        ))
                    ) : (
                      <tr>
                        <td>Pi sign-in (server verified)</td>
                        <td className="state">—</td>
                      </tr>
                    )}
                  </tbody>
                </table>
                <p className="tiny dim mt-14">
                  States are literal: LIVE, SANDBOX, BUILT, PLAN_ONLY. Nothing is upgraded for a screenshot.
                </p>
              </div>

              <div className="card">
                <div className="card-hd">
                  <h3>Sandbox faults</h3>
                </div>
                <p className="small muted">
                  The lab can inject <code>no_txid</code>, <code>transport_down</code> and amount or payee drift,
                  so a developer can test the unhappy paths without waiting for a real incident.
                </p>
                <a className="btn btn-ghost btn-block btn-sm mt-14" href="/attack.html">
                  Open the lab
                </a>
              </div>

              <div className="card">
                <div className="card-hd">
                  <h3>PiNet</h3>
                  <span
                    className="tiny dim mono"
                    id="pinet-state"
                    style={{ color: pinetReady ? 'var(--allow)' : 'var(--unknown)' }}
                  >
                    {cfg ? (pinetReady ? 'hosting ready' : 'needs a key') : 'checking…'}
                  </span>
                </div>
                <p className="small muted">
                  PiNet publishes a Pi app at <code>*.pinet.com</code> so people without a Pi account can still
                  browse it. Pi SDK actions stay inside Pi Browser — which is why nothing here is gated behind a
                  login.
                </p>
                <div className="stack-sm tiny mt-14" id="pinet-body">
                  {cfg ? (
                    <>
                      <div className="flex-between flex-wrap" style={{ gap: '4px 10px' }}>
                        <span className="mono dim">validation key</span>
                        <span className="mono" style={{ overflowWrap: 'anywhere' }}>
                          {pinet.validationKeyConfigured ? '/validation-key.txt served' : 'PI_VALIDATION_KEY not set'}
                        </span>
                      </div>
                      <div className="flex-between flex-wrap" style={{ gap: '4px 10px' }}>
                        <span className="mono dim">subdomain</span>
                        <span className="mono" style={{ overflowWrap: 'anywhere' }}>
                          {pinet.subdomain || 'not registered'}
                        </span>
                      </div>
                      <div className="flex-between flex-wrap" style={{ gap: '4px 10px' }}>
                        <span className="mono dim">pinet url</span>
                        <span className="mono" style={{ overflowWrap: 'anywhere' }}>
                          {pinet.url || 'pending Developer Portal'}
                        </span>
                      </div>
                      <p className="dim" style={{ margin: '6px 0 0' }}>
                        {pinet.rule || ''}
                      </p>
                    </>
                  ) : (
                    <span className="dim">reading status…</span>
                  )}
                </div>
              </div>

              <div className="card" id="partner">
                <div className="card-hd">
                  <h3>Partner with Sanad</h3>
                  <span className="pill pill-orange">pilot</span>
                </div>
                <p className="small" style={{ color: 'var(--orange-hi)', fontWeight: 600 }}>
                  القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر
                </p>
                <p className="tiny dim mt-8">
                  Real value is sustainable daily use, not price. Pioneers pay, borrow on sanads, save in circles
                  and donate — all in Pi, all receipt-proven. Your customers, our record.
                </p>
                <div className="table-wrap mt-14">
                  <table className="matrix table-api">
                    <thead>
                      <tr>
                        <th>Plan</th>
                        <th>Length</th>
                        <th>Cost shape</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Daily</td>
                        <td className="mono">7 / 14 / 30 days</td>
                        <td>Small fixed service fee, shown before signing</td>
                      </tr>
                      <tr>
                        <td>Short</td>
                        <td className="mono">7 days – 2 months</td>
                        <td>0% inside the window, or a fixed fee — disclosed upfront</td>
                      </tr>
                      <tr>
                        <td>Medium</td>
                        <td className="mono">3 / 6 months</td>
                        <td>Fixed service fee, total cost shown before signing</td>
                      </tr>
                      <tr>
                        <td>Long</td>
                        <td className="mono">1 / 2 / 3 years</td>
                        <td>Higher fee and more security (collateral / guarantor / reserve)</td>
                      </tr>
                      <tr>
                        <td>Group savings</td>
                        <td className="mono">6 / 12 / 24 / 36 months</td>
                        <td>Fixed contribution, payout order fixed in the record</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p className="tiny dim mt-14">
                  Two models, never mixed: merchant-funded plans (the merchant carries the credit risk; CoreGuard
                  documents, schedules and records) start here. Platform-funded credit only ever runs through a
                  licensed partner with capital and reserves. No default is ever promised to be zero — security
                  means collateral, limits, reminders and enforceable records, stated plainly.
                </p>
                <p className="small muted">
                  Merchants inside and outside Pi, licensed finance partners, charities and creators: document
                  installment sales with Sanad receipts while the financing itself stays with licensed partners.
                  Regulated credit is never offered directly by CoreGuard.
                </p>
                <div className="field mt-14">
                  <label htmlFor="partner-company">Company / team</label>
                  <input id="partner-company" type="text" maxLength={120} value={partnerCompany} onChange={(e) => setPartnerCompany(e.target.value)} />
                </div>
                <div className="field mt-14">
                  <label htmlFor="partner-type">Partner type</label>
                  <select id="partner-type" value={partnerType} onChange={(e) => setPartnerType(e.target.value)}>
                    <option value="merchant">Merchant / mall / service</option>
                    <option value="finance">Licensed finance partner</option>
                    <option value="charity">Charity / foundation</option>
                    <option value="creator">Creator / educator</option>
                  </select>
                </div>
                <div className="field mt-14">
                  <label htmlFor="partner-email">Contact email (optional)</label>
                  <input id="partner-email" type="email" maxLength={120} value={partnerEmail} onChange={(e) => setPartnerEmail(e.target.value)} />
                </div>
                <div className="field mt-14">
                  <label htmlFor="partner-message">What do you want to pilot?</label>
                  <textarea id="partner-message" rows={3} maxLength={1000} value={partnerMessage} onChange={(e) => setPartnerMessage(e.target.value)} />
                </div>
                <div className="field mt-14">
                  <label htmlFor="partner-country">Country (ISO code)</label>
                  <select id="partner-country" value={partnerCountry} onChange={(e) => setPartnerCountry(e.target.value)}>
                    {['EG', 'NG', 'KE', 'GH', 'IN', 'ID', 'VN', 'PH', 'FR', 'US', 'GB', 'AE', 'SA'].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex mt-14" style={{ gap: 10, alignItems: 'flex-start' }}>
                  <input type="checkbox" aria-label="Sanctions attestation" checked={partnerSanctions} onChange={(e) => setPartnerSanctions(e.target.checked)} />
                  <span className="small muted">
                    I attest that neither the company nor its beneficial owners are sanctioned parties in the EU, US, UK or UN lists.
                  </span>
                </label>
                <div>
                </div>
                <button className="btn btn-primary btn-block mt-14" disabled={partnerBusy} onClick={() => void applyPartner()}>
                  {partnerBusy ? 'Sending…' : 'Apply to partner'}
                </button>
                <p className="tiny dim mt-8">Applications are recorded under your verified Pi identity. No partnership, funding or guarantee is promised by applying.</p>
              </div>

              <div className="card">
                <div className="card-hd">
                  <h3>Boundaries</h3>
                </div>
                <ul className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.75 }}>
                  <li>No Pi protocol-level interception or protection.</li>
                  <li>
                    Secrets live in server env only: <code>PI_API_KEY</code>, <code>PI_NETWORK</code>,{' '}
                    <code>PI_APP_WALLET</code>, <code>PI_VALIDATION_KEY</code>.
                  </li>
                  <li>Mainnet needs Pi Core Team approval for the incoming multisig wallet.</li>
                  <li>MIT code, protected brand, no revenue claim.</li>
                </ul>
              </div>
            </aside>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
