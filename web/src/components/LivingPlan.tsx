/* Living Plan — the collar, made visible.
 *
 * The plan is priced in value, not a fixed Pi number. This component shows
 * what that means per tranche at any Pi price: the Pi the buyer pays, the cap
 * fixed at signing, the seller floor, and the reserve top-up. The signing
 * reference is $1.00; the binding plan uses the server's live median.
 *
 * The maths mirror `pi-bnpl.mjs` for the 20% band used on the public page.
 * Nothing here is a quote and nothing is submitted: the binding plan is
 * issued server-side after Pi sign-in.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { collarPlan, SHOCKS, shockPrice } from '../lib/trust-plan';
import { TrustContract, type PriceInfo } from './TrustContract';
import { useLangTick } from './EnvLabel';
import { api, copyText, toast } from '../lib/api';
import { t, tf } from '../lib/i18n';
import { PiCoin } from './bits';
import { PRICE_MIN, PRICE_MAX, TRANCHE_OPTIONS, clampPreviewPrice, priceToSlider, sliderToPrice } from '../lib/living-plan-preview';

const DEFAULT_SIGNING_PRICE = 1;
const BAND_PCT = 20;

const money = (n: number): string =>
  `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pi = (n: number): string =>
  `${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 })} Pi`;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image failed'));
    img.src = src;
  });
}

export function LivingPlan() {
  useLangTick();
  const [live, setLive] = useState<PriceInfo | null>(null);
  const signing = live ? Number(live.priceUsd) : DEFAULT_SIGNING_PRICE;
  useEffect(() => {
    let alive = true;
    api<PriceInfo>('/api/bnpl/price').then(p => {
      if (alive && Number(p.priceUsd) > 0) { setLive(p); setPrice(Number(p.priceUsd)); setPriceText(String(p.priceUsd)); }
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  const [amount, setAmount] = useState(100);
  const [tranches, setTranches] = useState(4);
  const [price, setPrice] = useState(1);
  const [priceText, setPriceText] = useState('1');
  const changePrice = (n: number) => { const value = clampPreviewPrice(n); setPrice(value); setPriceText(String(value)); }; 
  const [persona, setPersona] = useState<'buyer' | 'seller'>('buyer');
  const [busy, setBusy] = useState(false);

  const plan = useMemo(() => {
    const safeAmount = Number.isFinite(amount) && amount > 0 ? Math.min(amount, 100000) : 100;
    const safeTranches = TRANCHE_OPTIONS.includes(tranches) ? tranches : 4;
    const safePrice = Number.isFinite(price) && price > 0 ? Math.min(Math.max(price, 0.000001), PRICE_MAX) : 1;
    const value = safeAmount / safeTranches;
    const floorPrice = signing * (1 - BAND_PCT / 100);
    const trust = collarPlan({amountUsd: safeAmount, tranches: safeTranches, signingPrice: signing, scenarioPrice: safePrice});
    const capPi = trust.rows[0].piMax;
    const payPi = trust.rows[0].pi;
    const spotUsd = payPi * safePrice;
    const sellerUsd = Math.min(value, spotUsd);
    const floorUsd = value * (1 - BAND_PCT / 100);
    const topUp = Math.max(0, floorUsd - spotUsd);
    const capTotal = capPi * safeTranches;
    return {
      trust,
      amount: safeAmount,
      tranches: safeTranches,
      price: safePrice,
      value,
      capPi,
      payPi,
      sellerUsd,
      floorUsd,
      topUp,
      capTotal,
      floorTotal: safeAmount * (1 - BAND_PCT / 100),
      totalPay: payPi * safeTranches,
    };
  }, [amount, tranches, price, signing]);

  const shareLink = `${location.origin}/bnpl.html?amountUsd=${plan.amount}&tranches=${plan.tranches}&price=${plan.price}#try`;

  const shareCard = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 630;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas unavailable');

      const bg = ctx.createLinearGradient(0, 0, 1200, 630);
      bg.addColorStop(0, '#141c26');
      bg.addColorStop(0.55, '#0b0f14');
      bg.addColorStop(1, '#1a1105');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1200, 630);

      const glow = ctx.createRadialGradient(1000, 40, 20, 1000, 40, 620);
      glow.addColorStop(0, 'rgba(255,138,0,0.30)');
      glow.addColorStop(1, 'rgba(255,138,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 1200, 630);

      ctx.strokeStyle = 'rgba(245,247,250,0.07)';
      ctx.lineWidth = 1;
      for (let x = 0; x < 1200; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, 630);
        ctx.stroke();
      }
      for (let y = 0; y < 630; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(1200, y + 0.5);
        ctx.stroke();
      }

      try {
        const logo = await loadImage('/assets/brand/shield.png');
        ctx.drawImage(logo, 72, 58, 105, 105);
      } catch {
        /* the card is still readable without the mark */
      }

      ctx.fillStyle = '#f5f7fa';
      ctx.font = '800 34px Sora, Inter, system-ui, sans-serif';
      ctx.fillText('CoreGuard', 196, 104);
      ctx.fillStyle = '#ff8a00';
      ctx.font = '600 15px Inter, system-ui, sans-serif';
      ctx.fillText('BUY NOW, PAY LATER · IN PI', 196, 134);

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 64px Sora, Inter, system-ui, sans-serif';
      ctx.fillText(`${money(plan.amount)} · ${plan.tranches} payments`, 72, 252);

      ctx.fillStyle = '#93a1b4';
      ctx.font = '500 24px Inter, system-ui, sans-serif';
      ctx.fillText(`At a ${money(plan.price)} reference price, each payment is ${pi(plan.payPi)} today.`, 72, 300);

      const cards = [
        { k: 'MAX PER PAYMENT', v: pi(plan.capPi), n: 'fixed at signing' },
        { k: 'SELLER RECEIVES', v: money(plan.sellerUsd), n: 'at this price' },
        { k: 'RESERVE TOPS UP', v: money(plan.topUp), n: 'to the seller floor' },
      ];
      cards.forEach((card, i) => {
        const x = 72 + i * 360;
        ctx.fillStyle = 'rgba(245,247,250,0.045)';
        ctx.strokeStyle = 'rgba(255,138,0,0.28)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(x, 350, 330, 150, 18);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ffb03a';
        ctx.font = '600 13px Inter, system-ui, sans-serif';
        ctx.fillText(card.k, x + 22, 386);
        ctx.fillStyle = '#ffffff';
        ctx.font = '800 34px Sora, Inter, system-ui, sans-serif';
        ctx.fillText(card.v, x + 22, 436);
        ctx.fillStyle = '#93a1b4';
        ctx.font = '400 15px Inter, system-ui, sans-serif';
        ctx.fillText(card.n, x + 22, 468);
      });

      ctx.fillStyle = '#78889c';
      ctx.font = '400 17px Inter, system-ui, sans-serif';
      ctx.fillText('Preview only. The binding plan is issued inside CoreGuard after Pi sign-in.', 72, 556);
      ctx.fillStyle = '#ff8a00';
      ctx.font = '600 17px Inter, system-ui, sans-serif';
      ctx.fillText(location.origin.replace(/^https?:\/\//, ''), 72, 588);
      ctx.fillStyle = '#93a1b4';
      ctx.font = '400 15px Inter, system-ui, sans-serif';
      ctx.fillText('VERIFIED ≠ SAFE · UNKNOWN ≠ success', 880, 588);

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('image failed');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `coreguard-plan-${plan.amount}-${plan.tranches}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Plan card downloaded', 'ok');
    } catch {
      toast('Could not draw the plan card — copy the link instead', 'error');
    } finally {
      setBusy(false);
    }
  }, [busy, plan]);

  const slider = priceToSlider(plan.price);
  const nodes = Array.from({ length: plan.tranches }, (_, i) => i + 1);

  return (
    <section className="living-plan" id="living-plan" aria-labelledby="living-plan-title">
      <div className="lp-head">
        <div>
          <span className="eyebrow">
            <span className="dot" />
            LIVING PLAN · 20% BAND
          </span>
          <h2 id="living-plan-title" className="lp-title">
            See the plan breathe.
          </h2>
          <p className="lp-lede">
            Move the Pi price and watch every tranche. The cap is fixed when you sign; the seller floor is
            protected by the reserve. No spreadsheet, no surprise.
          </p>
        </div>
        <div className="lp-persona" role="group" aria-label="Point of view">
          <button
            type="button"
            className={persona === 'buyer' ? 'active' : ''}
            aria-pressed={persona === 'buyer'}
            onClick={() => setPersona('buyer')}
          >
            I am buying
          </button>
          <button
            type="button"
            className={persona === 'seller' ? 'active' : ''}
            aria-pressed={persona === 'seller'}
            onClick={() => setPersona('seller')}
          >
            I am selling
          </button>
        </div>
      </div>

      <div className="lp-grid">
        <div className="lp-controls">
          <label className="lp-field" htmlFor="lp-amount">
            <span>Purchase value</span>
            <span className="lp-value">{money(plan.amount)}</span>
          </label>
          <input
            id="lp-amount"
            type="range"
            min={20}
            max={2000}
            step={10}
            value={plan.amount}
            onChange={(e) => setAmount(Number(e.target.value))}
            aria-valuetext={money(plan.amount)}
          />
          <div className="lp-chips" role="group" aria-label="Payments">
            {TRANCHE_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                className={plan.tranches === n ? 'active' : ''}
                aria-pressed={plan.tranches === n}
                onClick={() => setTranches(n)}
              >
                {n}
              </button>
            ))}
            <span className="lp-chip-note">payments</span>
          </div>
          <label className="lp-field" htmlFor="lp-price">
            <span>Hypothetical Pi price (USD)</span>
            <span className="lp-value">{money(plan.price)}</span>
          </label>
          <input
            id="lp-price"
            type="range"
            min={0}
            max={1000}
            step={1}
            value={slider}
            onChange={(e) => changePrice(sliderToPrice(Number(e.target.value)))}
            aria-valuetext={money(plan.price)}
          />
          <label htmlFor="lp-price-input">Enter a Pi price in USD</label>
          <input id="lp-price-input" type="number" inputMode="decimal" min={PRICE_MIN} max={PRICE_MAX} step="0.01" value={priceText} onChange={(e) => { setPriceText(e.target.value); const n = Number(e.target.value); if(e.target.value && Number.isFinite(n) && n >= PRICE_MIN && n <= PRICE_MAX) setPrice(n); }} onBlur={() => changePrice(Number(priceText) || plan.price)} />
          <div className="lp-shocks" role="group" aria-label={t('Price shock')}>
            <span>{t('What if Pi drops 80%?')}</span>
            {SHOCKS.map(pct => <button type="button" key={pct} data-testid={`shock-${pct}`} onClick={() => { const value = shockPrice(signing, pct); setPrice(value); setPriceText(String(value)); }} dir="ltr" data-no-i18n>{pct > 0 ? '+' : ''}{pct}%</button>)}
            <button type="button" onClick={() => { setPrice(signing); setPriceText(String(signing)); }}>{t('Signing price')}</button>
          </div>
          <p className={`lp-verdict ${plan.trust.zone}`} role="status" data-testid="shock-verdict">
            {t(plan.trust.zone === 'below' ? 'Price below the lower limit: your Pi installment stops at the ceiling. Reserve support is limited by available funds; any shortfall is reported.' : plan.trust.zone === 'above' ? 'Price above the upper limit: your Pi installment stops at the minimum. Extra value supports the reserve.' : 'Inside both limits: the Pi installment follows the reference price.')}
          </p>
          <p className="lp-hint">Preview only. Not a market price or a payment quote. Monthly preview: up to 36 months (3 years).</p>
          <p className="lp-hint">
            {tf('Signing reference {price}. The 20% band caps the buyer at {cap} per payment and floors the seller at {floor}.', {
              price: `$${signing}`,
              cap: pi(plan.capPi),
              floor: money(plan.floorUsd),
            })}
          </p>
        </div>

        <div className="lp-stage">
          <div className="lp-kpis">
            <div className={`lp-kpi${persona === 'buyer' ? ' focus' : ''}`}>
              <span className="lp-kpi-label">You pay now</span>
              <strong>{pi(plan.payPi)}</strong>
              <span>per payment</span>
            </div>
            <div className={`lp-kpi${persona === 'buyer' ? ' focus' : ''}`}>
              <span className="lp-kpi-label">Your cap</span>
              <strong>{pi(plan.capPi)}</strong>
              <span>
                <span>{pi(plan.capTotal)}</span> <span>in the worst case</span>
              </span>
            </div>
            <div className={`lp-kpi${persona === 'seller' ? ' focus' : ''}`}>
              <span className="lp-kpi-label">Seller receives</span>
              <strong>{money(plan.sellerUsd)}</strong>
              <span>{tf('floor {value}', { value: money(plan.floorUsd) })}</span>
            </div>
          </div>

          <div className="lp-track-wrap">
            <div className="lp-band" aria-hidden="true">
              <span className="lp-band-floor" style={{ width: `${BAND_PCT}%` }} />
              <span
                className="lp-band-marker"
                style={{
                  left: `${Math.min(96, Math.max(2, slider / 10))}%`,
                }}
              />
            </div>
            <div className="lp-track-scroll" role="region" aria-label="Monthly installment timeline" tabIndex={0}><div className="lp-track" style={{ ['--n' as string]: nodes.length }}>
              {nodes.map((n) => (
                <div className="lp-node" key={n}>
                  <span className="lp-node-dot" aria-hidden="true" />
                  <span className="lp-node-month">{tf('Month {n}', { n })}</span>
                  {(
                    <span className="lp-node-amount">
                      <PiCoin size={13} /> {pi(plan.payPi).replace(' Pi', '')}
                    </span>
                  )}
                </div>
              ))}
            </div></div>
            <p className="lp-band-caption">
              {persona === 'buyer'
                ? tf('{n} payments. Total now {now}; total cap {cap}.', {
                    n: plan.tranches,
                    now: pi(plan.totalPay),
                    cap: pi(plan.capTotal),
                  })
                : tf(
                    'Reserve support needed: {topUp} per payment toward a {floor} seller floor. Any unfunded shortfall is reported.',
                    { topUp: money(plan.topUp), floor: money(plan.floorUsd) },
                  )}
            </p>
          </div>
        </div>
      </div>

      <div className="lp-actions">
        <button className="btn btn-ghost btn-sm" type="button" disabled={busy} onClick={() => void shareCard()}>
          {busy ? 'Drawing…' : 'Download share card'}
        </button>
        <button
          className="btn btn-ghost btn-sm"
          type="button"
          onClick={() => {
            copyText(shareLink);
          }}
        >
          Copy plan link
        </button>

        <span className="lp-fine">Preview only · binding plan after Pi sign-in · settles in Pi only</span>
      </div>
      <TrustContract plan={plan.trust} price={live} hypothetical={plan.price} acceptHref={`/app?amountUsd=${plan.amount}&tranches=${plan.tranches}`} acceptLabel={t('Open this plan in the app')} />
    </section>
  );
}
