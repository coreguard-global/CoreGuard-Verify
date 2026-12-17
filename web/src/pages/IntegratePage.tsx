/* Integration hub: one page that any developer or AI can follow to connect. */

import React, { useEffect, useState } from 'react';
import { PageChrome } from '../components/Layout';

const SITE = 'https://coreguard-verify.vercel.app';

interface Operation {
  summary?: string;
}
type Spec = { paths?: Record<string, Record<string, Operation>> };

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => setCopied(false)
        );
      }}
      aria-label="Copy code"
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function Snippet({ code, label }: { code: string; label?: string }) {
  return (
    <div className="stack-sm">
      <div className="flex-between flex-wrap" style={{ gap: 8 }}>
        <span className="tiny dim mono">{label || 'code'}</span>
        <CopyButton text={code} />
      </div>
      <pre className="code">{code}</pre>
    </div>
  );
}

const WIDGET = `<div id="bnpl-slot"></div>
<script type="module">
  import { mountBnpl } from '${SITE}/sdk/cg-bnpl-widget.js';
  mountBnpl({
    element: '#bnpl-slot',
    amountUsd: '100',
    referencePriceUsd: '1',
    tranches: 4,
    merchantId: 'my-store', // the Store ID from your store setup — binds plans to you
    brandName: 'Your Store',
    brandColor: '#FF8A00',
    logoUrl: 'https://your-store.example/logo.png'
  });
</script>`;

const VERIFY = `import { verifyPiTransaction } from './sdk/pi-verify.mjs';

const result = verifyPiTransaction({
  receipt,                        // PIAR/1 receipt from CoreGuard
  issuerPublicKeys: [ISSUER_KEY], // GET /api/issuer-key
  nowSeconds: Math.floor(Date.now() / 1000)
});
if (result.decision !== 'PASS') return refuse(result); // fail closed
// PASS proves authorization, not execution.`;

const CURL = `curl -s ${SITE}/api/verify/receipt \\
  -H 'content-type: application/json' \\
  -d '{"receiptId":"RCPT..."}'`;

const PROMPT = `Read ${SITE}/llms-full.txt. Add CoreGuard BNPL to this checkout.
Keep my existing design, set my brand name and colour, do not add any secret
to the browser, and handle BLOCK and UNKNOWN by refusing the order.`;

const FILES: Array<[string, string, string]> = [
  ['llms.txt', '/llms.txt', 'The short contract for an AI or a developer.'],
  ['llms-full.txt', '/llms-full.txt', 'Every endpoint, rule and code sample.'],
  ['OpenAPI 3.1', '/api/openapi.json', 'The same spec the server serves.'],
  ['Verification SDK', '/sdk/pi-verify.mjs', 'Zero dependencies, browser and Node.'],
  ['BNPL widget', '/sdk/cg-bnpl-widget.js', 'Branded card, English and Arabic.'],
  ['Examples', 'https://github.com/coreguard-global/CoreGuard-Verify/tree/main/examples', 'Runnable widget, server and receipt samples.'],
];

export default function IntegratePage() {
  const [spec, setSpec] = useState<Spec | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch('/api/openapi.json')
      .then((res) => res.json())
      .then((doc: Spec) => {
        if (alive) setSpec(doc);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const endpointCount = React.useMemo(() => {
    if (!spec?.paths) return null;
    return Object.values(spec.paths).reduce((n, item) => n + Object.keys(item).length, 0);
  }, [spec]);

  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd">
            <span className="eyebrow">
              <span className="dot" /> Integration kit · llms.txt
            </span>
            <h1>
              Connect once. <span className="accent">Verify everywhere.</span>
            </h1>
            <p className="lede">
              One contract for Pi apps, Web2 stores, malls, merchants, partners and AI agents. Other rails can
              verify the evidence. Copy a path, keep your brand, and fail closed.
            </p>
            <div className="hero-actions">
              <a className="btn btn-primary btn-lg" href="/llms.txt">
                Read llms.txt
              </a>
              <a className="btn btn-ghost btn-lg" href="/llms-full.txt">
                Full manual
              </a>
              <a className="btn btn-ghost btn-lg" href="/api/openapi.json">
                OpenAPI JSON
              </a>
            </div>
            <div className="flex flex-wrap mt-14" style={{ gap: 8 }}>
              {['Pi Network', 'Other rails (verify)', 'Web2 storefronts', 'Malls & marketplaces', 'AI agents'].map((tag) => (
                <span className="pill" key={tag}>
                  {tag}
                </span>
              ))}
            </div>
          </div>

          <section className="card">
            <div className="card-hd">
              <h3>Choose one path</h3>
              <span className="pill pill-orange">fail closed</span>
            </div>
            <div className="grid grid-2 integrate-paths mt-14" style={{ gap: 16 }}>
              <div>
                <h4>1 · Add BNPL at checkout</h4>
                <p className="small muted">
                  Any app, shop or mall can place one slot. The widget previews a plan and never collects keys or
                  payments. The binding plan is issued server-side. BNPL settles in Pi only.
                </p>
                <Snippet code={WIDGET} label="embed.html" />
              </div>
              <div>
                <h4>2 · Verify before you settle</h4>
                <p className="small muted">
                  Pin the published issuer key and replay the authorization. <code>BLOCK</code> and{' '}
                  <code>UNKNOWN</code> must refuse the order.
                </p>
                <Snippet code={VERIFY} label="server.mjs" />
              </div>
              <div>
                <h4>3 · Verify any sealed receipt</h4>
                <p className="small muted">
                  No account needed. The answer is <code>VALID</code>, <code>TAMPERED</code> or{' '}
                  <code>INCOMPLETE</code>.
                </p>
                <Snippet code={CURL} label="terminal" />
              </div>
              <div>
                <h4>4 · Join as a partner</h4>
                <p className="small muted">
                  Apply with a verified Pi session, complete KYB, agree settlement terms, test in sandbox, then mount
                  the widget.
                </p>
                <ol className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
                  <li>
                    <code>POST /api/partners/apply</code>
                  </li>
                  <li>KYB and commercial terms</li>
                  <li>Sandbox key and test plan</li>
                  <li>Go live with a licensed partner</li>
                </ol>
                <a className="btn btn-ghost btn-sm mt-14" href="/partner">
                  Partner gateway
                </a>
              </div>
            </div>
          </section>

          <div className="split mt-14">
            <div className="stack">
              <section className="card">
                <div className="card-hd">
                  <h3>For AI agents</h3>
                  <span className="tiny dim mono">start with the manual</span>
                </div>
                <p className="small muted">
                  The files are generated from the running server, so an agent reads the same contract a developer
                  does. Send this prompt to any coding assistant:
                </p>
                <Snippet code={PROMPT} label="prompt.txt" />
              </section>

              <section className="card">
                <div className="card-hd">
                  <h3>API surface</h3>
                  <span className="tiny dim mono">
                    {failed ? 'spec unavailable' : endpointCount ? `${endpointCount} operations` : 'loading…'}
                  </span>
                </div>
                <p className="small muted">
                  The complete list is in <a href="/llms-full.txt">llms-full.txt</a> and the live{' '}
                  <a href="/docs">API reference</a>. Routes are checked against the spec in CI, so the document
                  cannot drift from the server.
                </p>
                <div className="table-wrap mt-14">
                  <table className="matrix table-api">
                    <thead>
                      <tr>
                        <th>Need</th>
                        <th>Start at</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Sign in a Pioneer</td>
                        <td className="mono">POST /api/session</td>
                      </tr>
                      <tr>
                        <td>Create an intent</td>
                        <td className="mono">POST /api/intents</td>
                      </tr>
                      <tr>
                        <td>Authorize and complete</td>
                        <td className="mono">/api/payments/authorize · /complete</td>
                      </tr>
                      <tr>
                        <td>Verify evidence</td>
                        <td className="mono">POST /api/verify/receipt</td>
                      </tr>
                      <tr>
                        <td>Quote BNPL</td>
                        <td className="mono">POST /api/bnpl/quote</td>
                      </tr>
                      <tr>
                        <td>Pin the issuer key</td>
                        <td className="mono">GET /api/issuer-key</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            <aside className="sidebar stack">
              <div className="card">
                <div className="card-hd">
                  <h3>Generated files</h3>
                  <span className="tiny dim mono">auto-updated</span>
                </div>
                <div className="stack-sm">
                  {FILES.map(([name, href, note]) => (
                    <div key={name}>
                      <a className="mono" href={href}>
                        {name}
                      </a>
                      <div className="tiny dim">{note}</div>
                    </div>
                  ))}
                </div>
                <p className="tiny dim mt-14">
                  Built by <code>scripts/build-llms.mjs</code> from the OpenAPI document, the package versions and
                  the widget. Every build regenerates them; CI fails when a checked-in copy is stale.
                </p>
              </div>

              <div className="card">
                <div className="card-hd">
                  <h3>Rules that never change</h3>
                </div>
                <ul className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.75 }}>
                  <li>No key, secret or password in the browser.</li>
                  <li>
                    <code>BLOCK</code> and <code>UNKNOWN</code> are never settlement.
                  </li>
                  <li>
                    <code>VERIFIED != SAFE</code>. A receipt is evidence, not a promise.
                  </li>
                  <li>No invented volumes, partners or social proof.</li>
                  <li>CoreGuard does not lend and does not hold customer Pi.</li>
                </ul>
              </div>

              <div className="card">
                <div className="card-hd">
                  <h3>Brand</h3>
                </div>
                <p className="small muted">
                  Keep the shield unmodified. Core Orange <code>#FF8A00</code>, Deep Core{' '}
                  <code>#0B0F14</code>, Ice White <code>#F5F7FA</code>.
                </p>
                <a className="btn btn-ghost btn-block btn-sm mt-14" href="/brand">
                  Brand assets
                </a>
              </div>
            </aside>
          </div>

          <section className="card mt-14">
            <div className="card-hd">
              <h3>Honest limits</h3>
              <span className="pill">not guaranteed</span>
            </div>
            <p className="small muted">
              We do not guarantee that every borrower repays, a fixed fiat value for Pi, payment in a systemic
              collapse, lending by CoreGuard, mainnet, an audit, revenue or partners. We make evasion expensive and
              visible, and we report any residual to the micro-unit.
            </p>
          </section>
        </div>
      </main>
    </PageChrome>
  );
}
