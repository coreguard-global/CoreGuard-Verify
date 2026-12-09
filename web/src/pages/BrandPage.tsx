/* Official brand identity: shield, lockups, sizes, colors, typography, law. */

import React from 'react';
import { PageChrome } from '../components/Layout';

const SIZES = [16, 32, 48, 64, 128, 256];

const SWATCHES = [
  { name: 'Core Orange', hex: '#FF8A00', role: 'Energy · Growth · Action', bg: '#FF8A00' },
  { name: 'Deep Core', hex: '#0B0F14', role: 'Trust · Security · Stability', bg: '#0B0F14', border: true },
  { name: 'Graphite', hex: '#4A5568', role: 'Balance · Tech · Innovation', bg: '#4A5568' },
  { name: 'Ice White', hex: '#F5F7FA', role: 'Clarity · Simplicity · Focus', bg: '#F5F7FA' },
];

export default function BrandPage() {
  return (
    <PageChrome>
      <main id="main" className="page">
        <div className="wrap wrap-narrow">
          <div className="page-hd" style={{ textAlign: 'center' }}>
            <img
              className="brand-hero-img"
              src="/assets/brand/shield-fire.png"
              alt="The CoreGuard shield — orange guard outline around a graphite G"
              width={400}
              height={470}
            />
            <span className="eyebrow" style={{ marginTop: 22 }}>
              <span className="dot" />
              Official brand identity
            </span>
            <h1 style={{ marginTop: 14 }}>
              More than security.
              <br />
              <span className="accent">It&rsquo;s trust.</span>
            </h1>
            <p className="small muted" style={{ maxWidth: '56ch', margin: '12px auto 0' }}>
              The shield, the lockups, the audited color system and the downloadable asset kit — the same governed
              identity across every CoreGuard surface. Code is MIT; the brand is protected.
            </p>
          </div>

          <div className="stack">
            <section className="card">
              <div className="card-hd">
                <h3>The shield</h3>
                <span className="tiny dim mono">primary mark</span>
              </div>
              <div className="split" style={{ alignItems: 'center' }}>
                <img
                  className="brand-asset"
                  src="/assets/brand/shield.png"
                  alt="CoreGuard shield mark on transparent background"
                  width={512}
                  height={512}
                  loading="lazy"
                />
                <img
                  className="brand-asset"
                  src="/assets/brand/trust-3d.png"
                  alt="CoreGuard shield rendered in 3D — More than security. It’s trust."
                  width={668}
                  height={476}
                  loading="lazy"
                />
              </div>
              <p className="small muted mt-14">
                An orange guard outline forged around a graphite <strong style={{ color: 'var(--ice)' }}>G</strong>:
                the perimeter is the protection, the G is the core it defends. On dark surfaces the mark carries its
                own ember glow; never recolor, outline, or redraw it.
              </p>
              <div className="download-row">
                <a href="/assets/brand/shield.png" download>
                  shield.png · 512
                </a>
                <a href="/assets/brand/shield-fire.png" download>
                  shield-fire.png
                </a>
                <a href="/assets/brand/trust-3d.png" download>
                  trust-3d.png
                </a>
              </div>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>Lockups &amp; banner</h3>
                <span className="tiny dim mono">wordmark system</span>
              </div>
              <img
                className="brand-asset"
                src="/assets/brand/banner-dark.png"
                alt="CoreGuard banner — Verify · Protect · Empower"
                width={1254}
                height={540}
                loading="lazy"
              />
              <div className="split mt-14" style={{ alignItems: 'start' }}>
                <img
                  className="brand-asset"
                  src="/assets/brand/lockup-dark.png"
                  alt="CoreGuard horizontal lockup for dark backgrounds"
                  width={586}
                  height={235}
                  loading="lazy"
                />
                <img
                  className="brand-asset"
                  src="/assets/brand/brand-board.png"
                  alt="CoreGuard brand board — lockups, app icons, colors and typography"
                  width={586}
                  height={476}
                  loading="lazy"
                />
              </div>
              <p className="small muted mt-14">
                Core is set in Ice White, Guard carries the Core Orange gradient. The lockup never separates the
                shield from the wordmark at small sizes; below 32px the shield stands alone.
              </p>
              <div className="download-row">
                <a href="/assets/brand/banner-dark.png" download>
                  banner-dark.png
                </a>
                <a href="/assets/brand/lockup-dark.png" download>
                  lockup-dark.png
                </a>
                <a href="/assets/brand/brand-board.png" download>
                  brand-board.png
                </a>
                <a href="/assets/brand/og-cover.png" download>
                  og-cover.png · 1200×630
                </a>
              </div>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>Every size, one shield</h3>
                <span className="tiny dim mono">16 → 512</span>
              </div>
              <div className="size-ramp">
                {SIZES.map((s) => (
                  <figure key={s}>
                    <img src={`/assets/brand/shield-${s}.png`} alt={`shield ${s}px`} width={s} height={s} />
                    <figcaption>{s}px</figcaption>
                  </figure>
                ))}
              </div>
              <img
                className="brand-asset mt-14"
                src="/assets/brand/icon-set.png"
                alt="CoreGuard icon set — app icon, rounded and circular variants across sizes"
                width={1254}
                height={420}
                loading="lazy"
              />
              <div className="download-row">
                <a href="/assets/brand/favicon.ico" download>
                  favicon.ico
                </a>
                <a href="/assets/brand/apple-touch-icon.png" download>
                  apple-touch-icon · 180
                </a>
                <a href="/assets/brand/icon-192.png" download>
                  icon-192.png
                </a>
                <a href="/assets/brand/icon-512.png" download>
                  icon-512.png
                </a>
                <a href="/assets/brand/maskable-512.png" download>
                  maskable-512.png
                </a>
                <a href="/assets/brand/appicon-512.png" download>
                  appicon-512.png
                </a>
              </div>
              <p className="tiny dim mt-14">
                Generated from the committed shield by <code>scripts/brand-icons.py</code> — every size on this
                site derives from the one mark above.
              </p>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>Brand colors</h3>
                <span className="tiny dim mono">audited system</span>
              </div>
              <div className="swatch-grid">
                {SWATCHES.map((s) => (
                  <div className="swatch" key={s.hex}>
                    <div
                      className="chip"
                      style={{ background: s.bg, ...(s.border ? { borderBottom: '1px solid var(--line)' } : {}) }}
                    />
                    <div className="meta">
                      <div className="name">{s.name}</div>
                      <div className="hex">{s.hex}</div>
                      <div className="role">{s.role}</div>
                    </div>
                  </div>
                ))}
              </div>
              <p className="small muted mt-14">
                The signature gradient runs{' '}
                <strong style={{ color: 'var(--ice)' }}>Ember → Core Orange → Amber</strong> — used for the
                wordmark, calls to action and the shield&rsquo;s own fire. Verdict colors (allow/block/unknown)
                stay strictly separate from brand orange so a status is never mistaken for decoration.
              </p>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>Typography</h3>
                <span className="tiny dim mono">Sora · Inter</span>
              </div>
              <p
                style={{
                  fontFamily: 'var(--display)',
                  fontSize: 'clamp(26px,4vw,38px)',
                  fontWeight: 800,
                  letterSpacing: '-0.02em',
                }}
              >
                Core
                <span style={{ background: 'var(--grad)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>
                  Guard
                </span>
              </p>
              <p className="tiny dim mono" style={{ letterSpacing: '0.22em', marginTop: 6 }}>
                VERIFY · PROTECT · EMPOWER
              </p>
              <p className="small muted mt-14">
                <strong style={{ color: 'var(--ice)' }}>Sora</strong> carries display headlines;{' '}
                <strong style={{ color: 'var(--ice)' }}>Inter</strong> carries interface text; mono declares
                evidence — hashes, ids and verdicts are always set in it, never dressed up.
              </p>
            </section>

            <section className="card">
              <div className="card-hd">
                <h3>Mark law</h3>
                <span className="tiny dim mono">short version</span>
              </div>
              <ul className="small muted" style={{ margin: '10px 0 0', paddingLeft: 18, lineHeight: 1.85 }}>
                <li>Use the shield as-is. Never recolor, stretch, outline, shadow-box or place it on clashing artwork.</li>
                <li>Give it clear space of at least the shield-point height on every side.</li>
                <li>Below 32px, use only the shield — never the full lockup.</li>
                <li>On Deep Core the embedded ember glow is part of the mark; on light surfaces use the transparent cut.</li>
                <li>VERIFIED ≠ SAFE still applies to the brand itself: the shield claims a discipline, not an outcome.</li>
              </ul>
              <div className="download-row">
                <a href="/assets/brand/icon-set.png" download>
                  icon-set.png
                </a>
                <a href="/assets/brand/shield-256.png" download>
                  shield-256.png
                </a>
                <a href="/assets/brand/shield-128.png" download>
                  shield-128.png
                </a>
                <a href="/assets/brand/shield-64.png" download>
                  shield-64.png
                </a>
                <a href="/assets/brand/shield-48.png" download>
                  shield-48.png
                </a>
                <a href="/assets/brand/shield-32.png" download>
                  shield-32.png
                </a>
              </div>
            </section>
          </div>
        </div>
      </main>
    </PageChrome>
  );
}
