/* Trust contract — everything a buyer sees before committing.
 *
 * Full Pi schedule with real dates, both volatility limits, fees, the price
 * source and time, and the worst case. The accept action stays locked until
 * the buyer has opened the worst case and confirmed it. Display only: the
 * binding plan is issued by the system.
 */

import React, { useEffect, useState } from 'react';
import { t, tf, currentLang } from '../lib/i18n';
import { PiCoin } from './bits';
import { EnvLabel, useLangTick } from './EnvLabel';
import { BAND_PCT, GRACE_DAYS, SELLER_FEE_BPS, DEPOSIT_PCT, type TrustPlan } from '../lib/trust-plan';
import './trust.css';

export interface PriceInfo {
  priceUsd: string;
  source: string;
  sourcesUsed: string[];
  fetchedAt?: string;
  stale?: boolean;
}

const piFmt = (n: number): string => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 7 });
const usdFmt = (n: number): string => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const locale = (): string => { const l = currentLang(); return l === 'ar' ? 'ar-EG' : l === 'en' ? 'en-GB' : l; };
export const dateFmt = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
};
const timeFmt = (iso?: string): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

function Pi({ n }: { n: number }) {
  return (
    <span className="tc-pi" dir="ltr" data-no-i18n>
      <PiCoin size={13} /> {piFmt(n)}
    </span>
  );
}

/** How a USD figure is produced, with the price, its source and its time. */
export function PriceSourceCard({ price, hypothetical }: { price: PriceInfo | null; hypothetical?: number }) {
  useLangTick();
  return (
    <div className="tc-block tc-source">
      <h4>{t('How the USD figures are calculated')}</h4>
      <p className="tc-formula" dir="ltr" data-no-i18n>USD = Pi × PI/USD</p>
      <p>{t('USD is a reference for reading and comparing only. Every payment is in Pi and is received by the app wallet; automatic payout to sellers is not enabled yet. The reserve is recorded in USD value. Nothing settles in another currency.')}</p>
      {price ? (
        <dl className="tc-dl">
          <div><dt>{t('Reference price')}</dt><dd dir="ltr" data-no-i18n>${price.priceUsd}</dd></div>
          <div><dt>{t('Price source')}</dt><dd>{price.sourcesUsed.length > 1 ? `${t('Median of')} ` : ''}<span dir="ltr" data-no-i18n>{(price.sourcesUsed.length ? price.sourcesUsed : [price.source]).map((s) => s.toUpperCase()).join(' · ')}</span></dd></div>
          <div><dt>{t('Updated')}</dt><dd>{timeFmt(price.fetchedAt)}</dd></div>
          <div><dt>{t('Data state')}</dt><dd><span className={`pill ${price.stale ? 'pill-unknown' : 'pill-allow'}`}>{t(price.stale ? 'Stale — last known price' : 'Fresh')}</span></dd></div>
        </dl>
      ) : (
        <p className="tc-warn">{t('The reference price is not available right now, so no USD figure is shown as current. Pi amounts are unaffected.')}</p>
      )}
      {hypothetical !== undefined && (
        <p className="tc-fine">{tf('This preview uses your chosen price of {price}. The binding plan uses the system median at signing.', { price: usdFmt(hypothetical) })}</p>
      )}
    </div>
  );
}

export function TrustContract({
  plan,
  price,
  hypothetical,
  onAccept,
  acceptLabel,
  acceptHref,
  busy,
  blockedReason,
}: {
  plan: TrustPlan;
  price: PriceInfo | null;
  hypothetical?: number;
  onAccept?: () => void;
  acceptLabel?: string;
  acceptHref?: string;
  busy?: boolean;
  blockedReason?: string;
}) {
  useLangTick();
  const [seen, setSeen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const signature = JSON.stringify([plan.kind, plan.totalPi, plan.worstCaseTotalPi, plan.signingPrice, plan.scenarioPrice, plan.depositPi, plan.buyerFeePi, plan.sellerFeeBps, plan.rows.map(r=>[r.seq,r.pi,r.piMax,r.piMin,r.dueDate])]);
  useEffect(() => { setSeen(false); setAgreed(false); }, [signature]);
  const collar = plan.kind === 'collar';
  const showUsd = plan.scenarioPrice > 0;
  const first = plan.rows[0];
  const locked = !(seen && agreed) || !!blockedReason;

  return (
    <section className="trust-contract" aria-label={t('Plan terms before you commit')}>
      <header className="tc-head">
        <div>
          <span className="tc-kicker">{t('Before you commit')}</span>
          <h3>{t('Your full plan, in Pi')}</h3>
        </div>
        <EnvLabel size="sm" />
      </header>

      <div className="tc-scroll" role="region" aria-label={t('Full repayment schedule')} tabIndex={0}>
        <table className="tc-table">
          <thead>
            <tr>
              <th>#</th>
              <th>{t('Due date')}</th>
              <th>{t('Pi due')}</th>
              {collar && <th>{t('At most')}</th>}
              {collar && <th>{t('At least')}</th>}
              {showUsd && <th>{t('USD reference')}</th>}
            </tr>
          </thead>
          <tbody>
            {plan.rows.map((r) => (
              <tr key={r.seq}>
                <td data-no-i18n>{r.seq}</td>
                <td>{dateFmt(r.dueDate)}</td>
                <td><Pi n={r.pi} /></td>
                {collar && <td className="tc-max"><Pi n={r.piMax} /></td>}
                {collar && <td className="tc-min"><Pi n={r.piMin} /></td>}
                {showUsd && <td dir="ltr" data-no-i18n>{usdFmt(r.usdRef)}</td>}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>{t('Total')}</td>
              <td><Pi n={plan.totalPi} /></td>
              {collar && <td className="tc-max"><Pi n={plan.rows.reduce((sum, r) => sum + r.piMax, 0)} /></td>}
              {collar && <td className="tc-min"><Pi n={plan.rows.reduce((sum, r) => sum + r.piMin, 0)} /></td>}
              {showUsd && <td dir="ltr" data-no-i18n>{usdFmt(plan.rows.reduce((s, r) => s + r.usdRef, 0))}</td>}
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="tc-fine">{t('Dates assume the plan starts today with one installment every 30 days. The binding plan confirms the exact dates.')}</p>

      <div className="tc-grid">
        <div className="tc-block">
          <h4>{t('Both volatility limits')}</h4>
          {collar ? (
            <ul className="tc-limits">
              <li className="down">
                <strong>{tf('If Pi falls {pct}% or more', { pct: plan.bandPct ?? BAND_PCT })}</strong>
                <span>{tf('Each installment stops at {max} Pi. It cannot go higher, however far the price falls. Reserve support is limited to available funds; unfunded shortfalls are reported.', { max: piFmt(first.piMax) })}</span>
              </li>
              <li className="up">
                <strong>{tf('If Pi rises {pct}% or more', { pct: plan.bandPct ?? BAND_PCT })}</strong>
                <span>{tf('Each installment stops at {min} Pi. It does not go lower; the extra value goes to the reserve that protects plans when the price falls.', { min: piFmt(first.piMin) })}</span>
              </li>
              <li>
                <strong>{t('Between the two limits')}</strong>
                <span>{t('The Pi amount follows the price, so each installment keeps the same reference value.')}</span>
              </li>
            </ul>
          ) : (
            <ul className="tc-limits">
              <li>
                <strong>{t('Your Pi amounts are fixed')}</strong>
                <span>{t('This plan is priced in Pi. If the Pi price rises or falls, the Pi you owe does not change in either direction. Only the USD reference value moves.')}</span>
              </li>
            </ul>
          )}
        </div>

        <div className="tc-block">
          <h4>{t('Fees')}</h4>
          <dl className="tc-dl">
            <div><dt>{t('Fee added to your installments')}</dt><dd><Pi n={plan.buyerFeePi} /></dd></div>
            <div><dt>{t('Seller fee')}</dt><dd>{(collar || plan.sellerFeeBps !== undefined) ? <span dir="ltr" data-no-i18n>{((plan.sellerFeeBps ?? SELLER_FEE_BPS) / 100).toFixed(2)}%</span> : t('Not recorded')} · {t('paid by the seller, never by you')}</dd></div>
            {plan.depositPi > 0 && <div><dt>{tf('Deposit ({pct}% above 100 Pi)', { pct: DEPOSIT_PCT })}</dt><dd><Pi n={plan.depositPi} /></dd></div>}
            <div><dt>{t('Late fee from CoreGuard')}</dt><dd>{t('None')}</dd></div>
            <div className="tc-total"><dt>{t('Most you can pay in total')}</dt><dd><Pi n={plan.worstCaseTotalPi} /></dd></div>
          </dl>
        </div>

        <PriceSourceCard price={price} hypothetical={hypothetical} />

        <div className="tc-block">
          <h4>{t('If something goes wrong')}</h4>
          <ul className="tc-plain">
            <li>{tf('The shield has a {days}-day grace window. After it, uncertain evidence means UNKNOWN_HOLD; only contradictory evidence establishes default. Plan eligibility follows the issued contract.', { days: GRACE_DAYS })}</li>
            <li>{t('A refund is recorded by whoever received the payment, returns Pi, and can never exceed the Pi you actually paid.')}</li>
            <li>{t('A payment without proof stays UNKNOWN. It is never shown as success.')}</li>
          </ul>
          <p className="tc-links">
            <a href="/trust#missed">{t('Missed installment, step by step')}</a>
            <a href="/trust#refunds">{t('Refund worked example')}</a>
          </p>
        </div>
      </div>

      <div className={`tc-worst${seen ? ' open' : ''}`}>
        <button type="button" className="btn btn-ghost tc-worst-btn" aria-expanded={seen} onClick={() => setSeen(true)} data-testid="worst-case">
          {t('Show me the worst case')}
        </button>
        {seen && (
          <div className="tc-worst-body" role="status">
            <span className="tc-kicker">{t('Worst case inside this plan')}</span>
            <strong className="tc-worst-num"><Pi n={plan.worstCaseTotalPi} /></strong>
            <p>
              {collar
                ? tf('If the Pi price falls {pct}% or more and stays there, every installment is {max} Pi: {total} Pi in total instead of {base} Pi at the signing price. That is the ceiling. No price move can raise it.', {
                    pct: plan.bandPct ?? BAND_PCT,
                    max: piFmt(first.piMax),
                    total: piFmt(plan.worstCaseTotalPi),
                    base: piFmt(plan.totalPiAtSigning),
                  })
                : plan.depositPi > 0
                  ? tf('You pay {total} Pi in installments plus a {deposit} Pi deposit. No price move can change these Pi amounts.', { total: piFmt(plan.totalPi), deposit: piFmt(plan.depositPi) })
                  : tf('You pay {total} Pi in total. No price move can change this Pi amount.', { total: piFmt(plan.totalPi) })}
            </p>
            {collar && (
              <p>{tf("The other risk: if the Pi price doubles, the {min} Pi you pay per installment is worth about {extra}% more than the installment's value.", { min: piFmt(first.piMin), extra: Math.round((2 / (1 + (plan.bandPct ?? BAND_PCT) / 100) - 1) * 100) })}</p>
            )}
            <label className="tc-agree">
              <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>{t('I have seen the worst case. I understand this plan settles in Pi only.')}</span>
            </label>
          </div>
        )}
      </div>

      {(onAccept || acceptHref) && (
        <div className="tc-accept">
          {acceptHref ? (
            <a className={`btn btn-primary${locked ? ' is-locked' : ''}`} aria-disabled={locked} href={locked ? undefined : acceptHref} onClick={(e) => { if (locked) e.preventDefault(); }}>
              {acceptLabel || t('Accept plan')}
            </a>
          ) : (
            <button type="button" className="btn btn-primary" disabled={locked || busy} onClick={onAccept}>
              {acceptLabel || t('Accept plan')}
            </button>
          )}
          {blockedReason && <p className="tc-warn" role="status">{t(blockedReason)}</p>}
          {locked && !blockedReason && <span className="tc-fine">{t('Open the worst case and confirm it to continue.')}</span>}
        </div>
      )}
    </section>
  );
}
