/* Public, read-only response to Pi midpoint review. No money is moved here. */
import React, { useEffect, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { EnvLabel, useLangTick } from '../components/EnvLabel';
import { PriceSourceCard, type PriceInfo } from '../components/TrustContract';
import { LivingPlan } from '../components/LivingPlan';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import '../components/trust.css';

const answers = [
  ['Explain price changes before commitment', 'Full schedule, both limits and a worst-case acceptance step.', '#simulator'],
  ['Use one accurate payment environment label', 'This label is read from the current deployment health, not guessed.', '#environment'],
  ['Keep settlement entirely in Pi', 'Pi only. USD calculation, sources, timing and credit-review limits are disclosed.', '#price'],
  ['Explain missed installments and refunds', 'A seven-day timeline and a worked 120 Pi refund example.', '#missed'],
  ['Keep accessible payment history', 'My installments links recorded payments to receipts and independent verification.', '/installments'],
];
export default function TrustPage() {
  useLangTick();
  const [price, setPrice] = useState<PriceInfo | null>(null);
  useEffect(() => { let alive = true; api<PriceInfo>('/api/bnpl/price').then(p => { if (alive) setPrice(p); }).catch(() => {}); return () => { alive = false; }; }, []);
  return <PageChrome><main id="main" className="page"><div className="wrap">
    <header className="trust-hero">
      <span className="eyebrow">{t('CoreGuard Pi Trust Layer')}</span>
      <h1>{t('Buy with Pi. Pay with Confidence. Verify Every Installment.')}</h1>
      <p className="lede">{t('Our response to Pi midpoint review: see the risk, understand the commitment, and follow the evidence.')}</p>
      <div className="trust-env" id="environment"><EnvLabel size="lg" /><p className="tc-fine">{t('A live network label is not an audit, regulatory approval or proof of a real payment.')}</p></div>
    </header>
    <div className="trust-answers">{answers.map(([note, reply, href]) => <a className="trust-answer" href={href} key={note}>
      <q>{t(note)}</q><strong>{t(reply)}</strong><em>{t('Try it yourself')}</em>
    </a>)}</div>
    <section className="trust-sec" id="simulator"><LivingPlan /></section>
    <section className="trust-sec" id="price"><h2>{t('Pi-only settlement. Transparent reference value.')}</h2><PriceSourceCard price={price} />
      <p>{t('Some venues quote PI/USDT and others PI/USD. USDT quotes are treated as a USD reference, not as settlement or a promise of a fixed exchange rate.')}</p>
      <p>{t('The system can use a configured reference feed at signing. Otherwise it uses available spot sources. The issued plan records the binding source and time; this public price card is not a binding quote.')}</p>
      <div className="trust-rule">{t('If all price feeds fail, the existing last-known price fallback remains. A stale price is labelled with its actual timestamp. There is currently no maximum cache age: do not treat stale data as a current market price.')}</div>
    </section>
    <section className="trust-sec" id="review"><h2>{t('Credit model: independent review required')}</h2>
      <p>{t('The credit model is awaiting independent review before commercial launch. No independent audit, credit licence or approval is claimed here.')}</p>
      <p>{t('A 20% price band bounds the Pi amount in both directions. A 2.5% seller fee puts 30% of that fee in the reserve, about $0.75 per $100. The reserve ratio is reported with each quote but does not block new plans today; a critical price-volatility signal can pause them when enough price samples exist.')}</p>
      <p>{t('The reserve is not unlimited insurance. Below the band it supports the seller toward an 80% value floor only to the extent funds exist. An unfunded residual is reported, never hidden or promised away.')}</p>
      <p>{t('Price-source disagreement, single-source resolution, stale prices, funding adequacy, consumer protection and local credit requirements must be reviewed before commercial use. These disclosures do not change existing payment rules.')}</p>
    </section>
    <section className="trust-sec" id="internal-review">
      <p>{t('An internal, AI-assisted review of the model was completed on 29 December 2026. It is not independent. Plan-term and double-payment faults it found are fixed; open risks are listed in the report.')}</p>
      <p><a href="https://github.com/coreguard-global/CoreGuard-Verify/blob/main/docs/CREDIT-MODEL-REVIEW.md" target="_blank" rel="noopener noreferrer">{t('Read the internal review')}</a></p>
    </section>
    <section className="trust-sec" id="missed"><h2>{t('A missed installment, step by step')}</h2>
      <p>{t('Shield example: 30 Pi due on 5 January 2027. The obligation remains recorded; missing proof is never enough to declare a successful payment or proven default.')}</p>
      <ol className="trust-steps">
        <li><strong>{t('Due date')}</strong><span>{t('5 January: payment is due. Follow the existing Pi checkout; the app never signs for you.')}</span></li>
        <li><strong>{t('Seven-day grace window')}</strong><span>{t('Until 12 January: follow up and reconcile the evidence. No CoreGuard late fee is added by this shield.')}</span></li>
        <li><strong>{t('UNKNOWN hold')}</strong><span>{t('After grace, missing or uncertain proof means UNKNOWN_HOLD. Reconciliation is needed; uncertainty is not proven default.')}</span></li>
        <li><strong>{t('Proven contradictory evidence')}</strong><span>{t('Only a BLOCK verdict after grace produces DEFAULT_EVIDENCED. No automatic refund or unilateral rescheduling is promised.')}</span></li>
      </ol>
      <p>{t('Eligibility and freeze rules differ by plan type. An overdue accepted promise can block a new store plan. The example explains the shield; it does not extend a due date or override the issued contract.')}</p>
    </section>
    <section className="trust-sec" id="refunds"><h2>{t('Refund example: only what was paid')}</h2>
      <p>{t('Illustration, not a real transaction: a 120 Pi item in four 30 Pi installments, plus the existing 24 Pi deposit because the price exceeds 100 Pi.')}</p>
      <dl className="tc-dl trust-ledger">
        <div><dt>{t('Two installments already paid')}</dt><dd dir="ltr">60 Pi</dd></div>
        <div><dt>{t('Installments not yet paid')}</dt><dd dir="ltr">60 Pi</dd></div>
        <div><dt>{t('Most refundable against those two payments')}</dt><dd dir="ltr">60 Pi</dd></div>
        <div><dt>{t('Deposit is a separate payment')}</dt><dd dir="ltr">24 Pi</dd></div>
      </dl>
      <p>{t('Installment refunds are recorded by the account that received the payment, today the app operator, and return Pi, not a USD value. Pending requests reserve their amount. Unpaid installments are not refundable and are not cancelled automatically. There is no buyer dispute button yet.')}</p>
      <p>{t('A paid deposit needs its own refund against its own payment. It is not silently included in the 60 Pi example. No fee or bond is promised refundable without its recorded payment and applicable agreement.')}</p>
      <ol className="trust-steps">
        <li><strong>{t('REQUESTED')}</strong><span>{t('The payment receiver submits the amount and reason against a settled payment.')}</span></li>
        <li><strong>{t('AWAITING_TRANSFER')}</strong><span>{t('In live mode, approval records an awaiting-transfer state. It does not prove Pi has returned to the buyer.')}</span></li>
        <li><strong>{t('Transfer and confirmation')}</strong><span>{t('The operator must complete the Pi transfer and confirm it through the existing process. Only then is the refund settled.')}</span></li>
        <li><strong>{t('Original evidence stays')}</strong><span>{t('Refund evidence is added separately. The original payment receipt is not rewritten. Sandbox records explicitly say no money moved.')}</span></li>
      </ol>
    </section>
    <section className="trust-sec" id="history"><h2>{t('Repayment passport: recorded evidence, not promises')}</h2>
      <p>{t('Open My installments to see every recorded installment, its amount, due date, payment time and receipt. Expand its evidence trail, open the verifier, and export your statement. Missing fields stay unrecorded, never invented.')}</p>
      <div className="trust-rule"><b dir="ltr">UNKNOWN never success.</b> {t('A receipt identifier is not a verification result. Recorded paid status is shown separately from independent receipt verification.')}</div>
      <div className="trust-cta"><a className="btn btn-primary" href="/installments">{t('Open My installments')}</a><a className="btn btn-ghost" href="/verify">{t('Verify a receipt')}</a></div>
    </section>
    <section className="trust-sec" id="tour"><h2>{t('Three-minute judge journey')}</h2>
      <ol className="trust-tour">
        <li><div><strong>{t('Minute 1: shock the price')}</strong><span>{t('Tap -80%, inspect every installment and open the worst case before continuing.')}</span></div><a href="#simulator" className="btn btn-ghost">{t('Start the simulator')}</a></li>
        <li><div><strong>{t('Minute 2: uncertainty stays uncertainty')}</strong><span>{t('Use the attack lab to see a failed or uncertain verification. This is a test, not a real failed Pi payment.')}</span></div><a href="/attack" className="btn btn-ghost">{t('Run the attack lab')}</a></li>
        <li><div><strong>{t('Minute 3: verify evidence yourself')}</strong><span>{t('Open a recorded receipt in the verifier. A valid receipt proves the checks shown, not universal safety.')}</span></div><a href="/verify" className="btn btn-ghost">{t('Verify a receipt')}</a></li>
      </ol>
      <p className="tc-fine">{t('BUILT means implemented. TESTED means exercised in tests. VERIFIED requires evidence for the specific claim. LIVE describes the deployment environment, not proof of funds moving. No real payment is performed by this tour.')}</p>
    </section>
  </div></main></PageChrome>;
}
