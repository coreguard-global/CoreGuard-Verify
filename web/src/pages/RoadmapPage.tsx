/* Roadmap: dual-rail settlement (live), CG Points engagement ledger
 * (live), Cube Energy token via the official Pi Launchpad (targeted H2 2027,
 * subject to Pi approval), Founder Merchant NFT (Q4 2027). Everything
 * future is labelled a target with its external gate — never a promise
 * of listing, price, or returns. */

import React from 'react';
import { PageChrome } from '../components/Layout';

const PHASES = [
  {
    status: 'done',
    dot: '✓',
    when: 'Now · 2026',
    title: 'Dual-rail settlement switch',
    desc: 'Every merchant inside a mall or app carries its own settlement profile: platform-funded instant payout (80/20 hybrid by default) or merchant-funded tranches, paid in Pi or via a signed off-platform instruction. Frozen into the plan, sealed, automatic.',
  },
  {
    status: 'done',
    dot: '✓',
    when: 'Now · 2026',
    title: 'CG Points engagement ledger',
    desc: 'Settled merchant-funded volume earns 1 point per $1; platform-funded earns 0.1. Computed live from settled tranches — the same engagement signal the official Pi Launchpad rewards with better tiers.',
  },
  {
    status: 'active',
    dot: '→',
    when: 'H1 2027',
    title: 'Mainnet listing gates + Launchpad rehearsal',
    desc: 'Developer KYC, Ecosystem listing review, contract audits, and a full testnet Launchpad rehearsal of the token mechanics before any mainnet window is announced.',
  },
  {
    status: 'warn',
    dot: '!',
    when: 'H2 2027 · targeted',
    title: 'Cube Energy token via official Pi Launchpad',
    desc: 'Product-first launch under PiRC rules: fixed max supply of 200,100,000 CUBE, participant Pi permanently seeds liquidity, engagement score and Pi Power set your tier. Window subject to Pi approval — no date is promised.',
  },
  {
    status: 'warn',
    dot: '!',
    when: 'Q4 2027 · targeted',
    title: 'Founder Merchant NFT + marketplace',
    desc: 'Eligibility is earned, not bought: merchants who financed customers directly (and did not take instant collection) at settled volume. Perks are real utility — lifetime fee discounts, partner-wall founding badge, marketplace access.',
  },
  {
    status: 'active',
    dot: '★',
    when: 'Pi NEXT · if announced a winner',
    title: 'Hackathon prize pledge (50 / 25 / 25)',
    desc: '50% of any Pi NEXT prize goes to CoreGuard Global — our organization — as the first financing partner for loans and credit (or the pool itself if no licensed partner arrives first), 25% funds platform and smart-contract development under Pi core-team guidance toward becoming a core-supported Ecosystem application, and 25% rewards contributors, companies and integrations. Conditional on winning — announced only with winners.',
  },
  {
    status: '',
    dot: '·',
    when: '2028 · exploration',
    title: 'Token-collateralized credit & SAKK bonds',
    desc: 'Locked CUBE as collateral for merchant credit lines and bond issuance — only after the token is live, audited, and the legal review for the jurisdictions involved is complete.',
  },
];

const ALLOCATION = [
  ['Early merchants, malls & apps', '25%'],
  ['Launch liquidity pool', '20%'],
  ['Customer rewards & cashback', '15%'],
  ['Reserve & future financing collateral', '15%'],
  ['Team (4-year vesting)', '15%'],
  ['Ecosystem partnerships & grants', '10%'],
];

export default function RoadmapPage() {
  return (
    <PageChrome footer="full">
      <main id="main" className="page">
        <div className="wrap">
          <div className="page-hd" style={{ textAlign: 'center' }}>
            <img
              className="roadmap-poster"
              src="/assets/brand/cube-energy-poster.png"
                srcSet="/assets/brand/cube-energy-poster.webp"
                loading="lazy"
                decoding="async"
              alt="Cube Energy poster — shopping, malls, apps, automotive and smart home, powered by Pi Network, with the CG token and the NFT marketplace"
              width={1254}
              height={1254}
            />
            <img
              className="brand-hero-img"
              src="/assets/brand/shield-fire.png"
              alt="The CoreGuard shield — orange guard outline around a graphite G"
              width={64}
              height={76}
              style={{ maxWidth: 64, width: 64, marginTop: 0, marginBottom: 6 }}
            />
            <span className="pill pill-orange" style={{ marginTop: 16 }}>Roadmap 2026–2028</span>
            <h1 style={{ marginTop: 14 }}>
              Built in Pi.
              <br />
              <span className="accent">Growing with its merchants.</span>
            </h1>
            <p style={{ fontSize: 17, marginTop: 10 }}>
              Settlement choice per merchant is already live. The Cube Energy token and Founder Merchant NFT below are a
              published roadmap with named external gates — targets, never promises of listing, price, or returns.
            </p>
          </div>

          <div className="stack">
            <section className="card">
              <div className="card-hd">
                <h3>The path, phase by phase</h3>
                <span className="pill pill-orange">VERIFIED ≠ SAFE</span>
              </div>
              <div className="timeline">
                {PHASES.map((p) => (
                  <div className={`tl-item ${p.status}`} key={p.title}>
                    <div className="tl-dot">{p.dot}</div>
                    <div className="tl-body">
                      <div className="t">{p.when} — {p.title}</div>
                      <div className="s" style={{ fontFamily: 'inherit', fontSize: 13, color: 'var(--muted)' }}>{p.desc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>Cube Energy token — designed for the official rules</h3>
                <span className="pill">Max supply 200,100,000 CUBE</span>
              </div>
              <p className="card-sub" style={{ marginBottom: 14 }}>
                Fixed supply, no mint after launch. Allocated to the people who build the network — weighted to the
                merchants who finance their own customers directly.
              </p>
              <div className="timeline">
                {ALLOCATION.map(([label, pct]) => (
                  <div className="tl-item" key={label}>
                    <div className="tl-dot">CE</div>
                    <div className="tl-body">
                      <div className="t">{label}</div>
                      <div className="s">{pct} of max supply</div>
                    </div>
                  </div>
                ))}
              </div>
              <p className="small muted" style={{ marginTop: 14 }}>
                Utility inside the app: fee discounts, rewards, bounded governance over fees and bands, and — after
                launch and audit — locked CUBE as collateral for merchant credit. Pi Launchpad rules this design
                follows: working product first, participant Pi permanently seeds the liquidity pool, and your
                engagement score plus Pi Power set your allocation tier.
              </p>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>Cube Energy for daily life</h3>
                <span className="pill pill-orange">Exclusively on Pi Network</span>
              </div>
              <p className="card-sub">
                One energy unit for everyday Pi life: pay platform fees at a discount, earn cashback and rewards,
                boost your repayment passport, and unlock partner perks — inside the app you already use every day.
              </p>
              <p className="card-sub" style={{ marginTop: 10 }}>
                For merchants, locked CUBE becomes financing power: lower engine fees, priority settlement, and
                collateral for working-capital credit lines and SAKK debt bonds. Locked CUBE is the visible
                guarantee layer behind financed growth — capped by the fixed supply, never printed beyond it.
              </p>
              <p className="card-sub" style={{ marginTop: 10 }}>
                Financing roadmap: CG Points today, token utility at launch, then audited collateral pools for
                merchant loans and bonds — every phase gated by legal review and Pi rules, with any residual
                exposure reported to the micro-unit, never hidden.
              </p>
              <p className="card-sub" style={{ marginTop: 10 }}>
                Exclusively on Pi Network, permanently: CUBE is issued only through the official Pi Launchpad on
                Pi, CoreGuard settles in Pi only, and there will never be a bridged, wrapped, or second-chain
                edition of CUBE. One home network, forever.
              </p>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>Why merchants finance directly</h3>
                <span className="pill pill-orange">Direct Financier</span>
              </div>
              <p className="card-sub">
                Keep the financing spread instead of paying the instant-collection discount, earn CG Points at ten
                times the platform-funded rate, unlock Founder Merchant NFT eligibility, pay a lower tiered engine
                fee, and carry the Direct Financier badge on the partners wall. The customer keeps the same collar
                protection either way — only the merchant leg changes.
              </p>
              <p className="card-sub" style={{ marginTop: 10 }}>
                Paying in full? Stay at the mall — no detour needed. The CoreGuard step exists only for installments,
                because official Pi payment consent happens inside Pi Browser, and it buys the customer a fair
                multi-source reference price, a capped Pi schedule, a portable repayment passport, and sealed
                receipts for every tranche.
              </p>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>CoreGuard Global — the organization behind CoreGuard</h3>
                <span className="pill pill-orange">FOLLOW</span>
              </div>
              <p className="card-sub">
                CoreGuard Global builds and operates CoreGuard Verify: the BNPL rail, the verification engine, and
                the planned Cube Energy (CUBE) ecosystem. Follow the organization for releases, partner
                announcements, and hackathon updates.
              </p>
              <div className="flex flex-wrap" style={{ gap: 10, marginTop: 12 }}>
                <a className="btn btn-primary" href="https://www.linkedin.com/company/coreguard-global" target="_blank" rel="noreferrer noopener">CoreGuard Global on LinkedIn</a>
                <a className="btn" href="https://github.com/coreguard-global" target="_blank" rel="noreferrer noopener">GitHub organization</a>
              </div>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>Start where you are</h3>
              </div>
              <p className="card-sub" style={{ marginBottom: 14 }}>
                Malls and apps sign once; every tenant inside chooses its own rail. Web2, Web3, Pi-ecosystem, or
                another chain — your customers always installment in Pi, and your payout preference is recorded
                exactly as you choose it.
              </p>
              <div className="flex flex-wrap" style={{ gap: 10 }}>
                <a className="btn btn-primary" href="/bnpl.html">See BNPL live</a>
                <a className="btn" href="/partner">Partner with CoreGuard</a>
                <a className="btn" href="/brand">Brand identity</a>
              </div>
              <p className="small muted" style={{ marginTop: 14 }}>
                Honest gates, stated plainly: the Soroban escrow is built and tested (11/11) but not yet deployed —
                deployment awaits Pi core-team review. Fiat, USDT, cash, and other-chain payouts execute off-platform
                through licensed partners; CoreGuard settles in Pi only. The token and NFT windows depend on Pi
                Launchpad mainnet approval. Points are an engagement ledger, not a token.
              </p>
            </section>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
