/* BNPL: the live widget, the three-step flow, the four repayment barriers,
 * the honest bound, and the collar in plain words. */

import React, { useEffect, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { LivingPlan } from '../components/LivingPlan';
import { PriceSourceCard, type PriceInfo } from '../components/TrustContract';
import { PiCoin } from '../components/bits';
import { Fold, FoldGroup } from '../components/Experience';
import { currentLang, onLangChange } from '../lib/i18n';

const STEPS: Array<{ t: string; s: string }> = [
  {
    t: '1 · Pick a plan at checkout',
    s: 'The widget shows your tranches and the most Pi you can ever owe for each one.',
  },
  {
    t: '2 · Confirm inside CoreGuard',
    s: 'Sign in with Pi through the official SDK. The binding plan is issued system-side.',
  },
  {
    t: '3 · Pay in Pi, month by month',
    s: 'Each installment settles in Pi by the collar formula. Every plan sits in one schedule.',
  },
];

const BARRIERS: Array<{ t: string; s: string }> = [
  { t: 'Installment order', s: 'The next installment never opens early. An overdue accepted promise freezes new store plans.' },
  { t: 'Server-set terms', s: 'The price band, seller fee and reserve share are set by the system and sealed into your quote.' },
  { t: 'Proof before paid', s: 'A payment without verified evidence stays UNKNOWN and is never counted as paid.' },
  { t: 'Repayment passport', s: 'Your settled history is a signed record anyone can verify offline.' },
];

/* Local to this page: the global dictionary would add these bytes to every
 * page and push the app page over its weight budget. */
const GUARANTEE = {
  en: {
    title: 'What we do not guarantee',
    pill: 'NOT GUARANTEED',
    intro: 'We make evasion expensive and visible. We cannot promise repayment.',
    items: [
      'That every borrower repays.',
      'A fixed fiat value for Pi.',
      'Payment in a systemic collapse.',
      'Lending by CoreGuard. A licensed partner disburses.',
      'An audit, revenue or partners.',
    ],
    residual: 'Any residual is reported to the micro-unit, never buried.',
  },
  ar: {
    title: 'ما لا نضمنه',
    pill: 'غير مضمون',
    intro: 'نجعل الهروب مكلفًا ومرئيًا. ولا نستطيع أن نَعِد بالسداد.',
    items: [
      'أن يسدد كل مقترض.',
      'قيمة نقدية ثابتة لـPi.',
      'الدفع عند انهيار شامل.',
      'الإقراض من CoreGuard. الشريك المرخّص يصرف.',
      'التدقيق أو الإيراد أو الشركاء.',
    ],
    residual: 'أي خسارة متبقية تُبلَّغ بدقة الوحدة الدقيقة، ولا تُخفى أبدًا.',
  },
  fr: {"title": "Ce que nous ne garantissons pas", "pill": "NON GARANTI", "intro": "Nous rendons l’évitement coûteux et visible. Nous ne pouvons pas promettre le remboursement.", "items": ["Que chaque emprunteur rembourse.", "Une valeur fiduciaire fixe pour Pi.", "Le paiement lors d’un effondrement systémique.", "Un prêt par CoreGuard. Un partenaire agréé décaisse.", "Un audit, des revenus ou des partenaires."], "residual": "Tout solde non couvert est déclaré à la micro-unité près, jamais dissimulé."},
  es: {"title": "Lo que no garantizamos", "pill": "NO GARANTIZADO", "intro": "Hacemos que evadir sea caro y visible. No podemos prometer el reembolso.", "items": ["Que todos los prestatarios paguen.", "Un valor fiduciario fijo para Pi.", "El pago en un colapso sistémico.", "Préstamos de CoreGuard. Un socio autorizado desembolsa.", "Una auditoría, ingresos o socios."], "residual": "Cualquier saldo no cubierto se informa hasta la microunidad, nunca se oculta."},
  pt: {"title": "O que não garantimos", "pill": "NÃO GARANTIDO", "intro": "Tornamos a evasão cara e visível. Não podemos prometer o reembolso.", "items": ["Que todos os tomadores paguem.", "Um valor fiduciário fixo para Pi.", "Pagamento em um colapso sistêmico.", "Empréstimos pela CoreGuard. Um parceiro licenciado desembolsa.", "Uma auditoria, receita ou parceiros."], "residual": "Qualquer saldo não coberto é informado até a microunidade, nunca escondido."},
  id: {"title": "Yang tidak kami jamin", "pill": "TIDAK DIJAMIN", "intro": "Kami membuat penghindaran mahal dan terlihat. Kami tidak bisa menjanjikan pelunasan.", "items": ["Bahwa setiap peminjam membayar.", "Nilai fiat tetap untuk Pi.", "Pembayaran saat keruntuhan sistemik.", "Pinjaman oleh CoreGuard. Mitra berlisensi yang mencairkan.", "Audit, pendapatan, atau mitra."], "residual": "Sisa yang tidak tertutup dilaporkan hingga unit mikro, tidak pernah disembunyikan."},
  hi: {"title": "जिसकी हम गारंटी नहीं देते", "pill": "गारंटी नहीं", "intro": "हम बचकर निकलना महंगा और दिखने वाला बनाते हैं। हम भुगतान का वादा नहीं कर सकते।", "items": ["कि हर उधारकर्ता चुकाएगा।", "Pi का कोई तय फ़िएट मूल्य।", "पूरी प्रणाली के ढहने पर भुगतान।", "CoreGuard द्वारा ऋण। लाइसेंस प्राप्त साझेदार राशि देता है।", "ऑडिट, आय या साझेदार।"], "residual": "जो राशि बचती है वह सूक्ष्म इकाई तक बताई जाती है, कभी छिपाई नहीं जाती।"},
};

/* Live proof of the plan seal: the server's pinned public keys, read from
 * a public endpoint. No claim is drawn here that the server does not make. */
function PqSeal() {
  const [keys, setKeys] = React.useState<{ algorithm: string; mldsaPublicKeyHex: string } | null>(null);
  const [failed, setFailed] = React.useState(false);

  useEffect(() => {
    let alive = true;
    fetch('/api/bnpl/pq/keys')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((k) => {
        if (alive) setKeys(k);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const fingerprint = keys ? keys.mldsaPublicKeyHex.slice(0, 40) : failed ? 'unavailable' : '…';

  return (
    <div className="card" style={{ borderColor: 'var(--orange)', background: 'rgba(255,138,0,0.05)' }}>
      <div className="card-hd">
        <h2 style={{ fontSize: 22 }}>Every plan carries a post-quantum seal</h2>
        <span className="pill pill-orange">Ed25519 + ML-DSA-65</span>
      </div>
      <p className="small muted">
        The system signs the plan's canonical JSON with Ed25519 and ML-DSA-65 together. Both must pass. Change one
        byte of the plan, and the seal breaks.
      </p>
      <div className="grid grid-3" style={{ marginTop: 14 }}>
        <div>
          <span className="tiny dim">Seal</span>
          <div style={{ fontWeight: 700 }}>3,309-byte ML-DSA-65 + 64-byte Ed25519</div>
        </div>
        <div>
          <span className="tiny dim">Signer key</span>
          <div style={{ fontWeight: 700 }}>{keys ? keys.algorithm : failed ? 'unavailable' : '…'}</div>
        </div>
        <div>
          <span className="tiny dim">Fingerprint</span>
          <div className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>{fingerprint}</div>
        </div>
      </div>
      <p className="tiny dim" style={{ marginTop: 12 }}>
        Pure-JS ML-DSA-65, ACVP-validated. Not FIPS-validated, not side-channel hardened, not audited. Integrity only —
        the plan is not encrypted.
      </p>
    </div>
  );
}

export default function BnplPage() {
  const [lang, setLangState] = useState(currentLang);
  const [livePrice, setLivePrice] = useState<PriceInfo | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch('/api/bnpl/price');
        if (!res.ok) return;
        const data = await res.json();
        if (alive && data && typeof data.priceUsd === 'string') {
          setLivePrice({ priceUsd: data.priceUsd, source: String(data.source || ''), sourcesUsed: Array.isArray(data.sourcesUsed) ? data.sourcesUsed : [], fetchedAt: data.fetchedAt, stale: data.stale === true });
        }
      } catch {
        /* strip stays hidden; the widget shows its own honest state */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  const g = GUARANTEE[(lang in GUARANTEE ? lang : 'en') as keyof typeof GUARANTEE];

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
          amountUsd: '100',
          tranches: 4,
          referencePriceUsd: '1',
          lang: lang === 'ar' ? 'ar' : 'en',
          endpoint: window.location.origin,
          ctaUrl: '/app',
        });
        if (result && typeof result.catch === 'function') result.catch(() => {});
        const branded = win.CoreGuardBNPL.mountBnpl({
          element: '#bnpl-brand-slot',
          amountUsd: '250',
          tranches: 4,
          referencePriceUsd: '1',
          lang: lang === 'ar' ? 'ar' : 'en',
          endpoint: window.location.origin,
          ctaUrl: '/app',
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
  }, [lang]);

  return (
    <PageChrome footer="full">
      <main id="main" className="page">
        <section className="hero" style={{ paddingTop: 18 }}>
          <div className="wrap" style={{ textAlign: 'center' }}>
            <span className="eyebrow" style={{ justifyContent: 'center' }}>
              <span className="dot" />
              <span>BUY NOW, PAY LATER · IN PI</span>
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
            <PriceSourceCard price={livePrice} />
            <p className="hero-note">Pi-only settlement · world-readable evidence · no revenue or partners claimed</p>
            <p className="hero-note">
              This page is checkout installments. A promise between two people is{' '}
              <a href="/sanad" style={{ color: 'var(--orange-hi)' }}>
                Sanad
              </a>
              .
            </p>
            <figure className="hero-banner" style={{ maxWidth: 520, margin: '24px auto 0' }}>
              <img
                src="/assets/brand/bnpl-hero-tall.png"
                srcSet="/assets/brand/bnpl-hero-tall.webp"
                loading="lazy"
                decoding="async"
                alt="CoreGuard BNPL tall poster — buy now, pay later in Pi, one checkout for malls, merchants, apps and factories"
                width={1024}
                height={1536}
              />
            </figure>
          </div>
        </section>

        <section className="section" id="try" style={{ paddingTop: 10 }}>
          <div className="wrap">
            <LivingPlan />
          </div>
        </section>

        <section className="section" style={{ paddingTop: 0 }}>
          <div className="wrap">
            <div className="section-hd" style={{ textAlign: 'center' }}>
              <h2>The same plan, inside the card</h2>
              <p>
                This is the embeddable widget a merchant adds at checkout. It calls the same plan function as the
                system, so the numbers cannot drift. The binding plan is issued after Pi sign-in.
              </p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
              <div id="bnpl-demo-slot" key={`demo-${lang}`} />
              <p className="small muted" style={{ marginTop: 0, textAlign: 'center' }}>
                Preview at a $1.00 reference price. The binding plan uses the live multi-source median.
              </p>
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
            <div className="section-hd" style={{ textAlign: 'center' }}>
              <h2>In plain words</h2>
              <p>What you do, what the seller does, and what CoreGuard guarantees.</p>
            </div>
            <div className="grid grid-2">
              <div className="card">
                <h3>For shoppers</h3>
                <p className="small muted mt-8">
                  Pick your plan at the shop, confirm it here after Pi sign-in, then pay each month from your
                  wallet. Your Pi amount per installment is capped at signing — market swings cannot raise it.
                </p>
              </div>
              <div className="card">
                <h3>For sellers</h3>
                <p className="small muted mt-8">
                  Add the card once. Choose per sale: get paid at origination through a licensed funder, or finance
                  your customer yourself and receive each installment. Every step is sealed in a receipt.
                </p>
              </div>
            </div>
          </div>
        </section>

        <FoldGroup kicker="Go deeper" title="The details, when you want them" sub="Open only what you want to read. Nothing here is needed to start.">
        <Fold icon="admin" title="The seal on every plan" sub="For the technically curious: how each plan is signed.">
            <PqSeal />
          </Fold>

        <Fold icon="brand" title="Your brand, your checkout" sub="Set brandName, brandColor and logoUrl. The card above is CoreGuard; the one below is a white-label example.">
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <div id="bnpl-brand-slot" key={`brand-${lang}`} />
            </div>
          </Fold>

        <Fold icon="shield" title="How repayment is protected" sub="Four checks the system applies today. No repayment is guaranteed.">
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
                <h3>{g.title}</h3>
                <span className="pill pill-unknown">{g.pill}</span>
              </div>
              <p className="small muted">{g.intro}</p>
              <ul className="small muted" style={{ margin: '10px 0 0', paddingInlineStart: 18 }}>
                {g.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p className="small muted" style={{ margin: '8px 0 0' }}>
                {g.residual}
              </p>
            </div>
          </Fold>

        <Fold icon="scale" title="The collar, in one example" sub="A $100 plan at $1.00 per Pi, with a 20% band.">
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
                    <td>
                      <PiCoin size={14} /> 100 Pi
                    </td>
                    <td>$100 — the reserve does not move</td>
                  </tr>
                  <tr>
                    <td className="mono">$0.05</td>
                    <td>
                      <PiCoin size={14} /> 125 Pi — your signing-day maximum
                    </td>
                    <td>Up to $80, only as far as the reserve has funds</td>
                  </tr>
                  <tr>
                    <td className="mono">$10.00</td>
                    <td>
                      <PiCoin size={14} /> 83.33 Pi
                    </td>
                    <td>$100 — your 83.33 Pi are worth $833; the extra goes to the reserve</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="small muted mt-14">
              The plan is denominated in value, not in a fixed Pi amount. That is what lets the buyer, the seller
              and the reserve share normal volatility instead of dumping it on one side.
            </p>
          </Fold>
        </FoldGroup>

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
                <a className="btn btn-primary btn-lg" href="/partner">
                  Read the partner brief
                </a>
                <a className="btn btn-ghost btn-lg" href="/developers">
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
