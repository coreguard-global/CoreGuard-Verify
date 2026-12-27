import assert from 'node:assert/strict';
import { issuedTrustPlan, collarPlan, fixedPlan, collarPi, shockPrice, refundExample, missedTimeline, environmentLabel, evidenceState, SHOCKS } from '../web/src/lib/trust-plan';
import { settleInstallment, BNPL_DEFAULTS } from '../server/pi-bnpl.mjs';
import { SHIELD_CONFIG } from '../server/repayment-shield.mjs';
let n = 0; const ok = (c: unknown, m: string) => { assert.ok(c, m); n++; };
ok(shockPrice(0.056745, -80) === 0.011349, '80% shock preserves real price precision');
const start = Date.UTC(2027, 0, 5);

// Pi review: $100, 10 installments, Pi at $0.50 -> 20 Pi each at signing.
const p = collarPlan({ amountUsd: 100, tranches: 10, signingPrice: 0.5, startMs: start });
ok(p.rows.length === 10, 'full schedule lists every installment');
ok(p.rows.every((r) => r.piAtSigning === 20), '20 Pi per installment at the signing price');
ok(p.rows[0].dueDate === new Date(start + 30 * 86400000).toISOString(), 'first due date is a real date 30 days out');
ok(p.rows[9].dueDate === new Date(start + 300 * 86400000).toISOString(), 'last due date is a real date');
ok(p.rows.every((r) => r.piMax === 25), 'upper Pi limit: 25 Pi when the price falls 20% or more');
ok(Math.abs(p.rows[0].piMin - 16.66666667) < 1e-8, 'lower Pi limit: 16.67 Pi when the price rises 20% or more');
ok(p.worstCaseTotalPi === 250, 'worst case total is 250 Pi');
ok(p.sellerFeeUsd === 2.5 && p.buyerFeePi === 0, 'fee: 2.5% on the seller, nothing added to the buyer');
ok(BNPL_DEFAULTS.bandPct === 20 && BNPL_DEFAULTS.feeBps === 250 && SHIELD_CONFIG.graceDays === 7, 'display constants match the system rules');

// Shocks: every installment moves, and never beyond the limits.
for (const pct of SHOCKS) {
  const price = shockPrice(0.5, pct);
  const s = collarPlan({ amountUsd: 100, tranches: 10, signingPrice: 0.5, scenarioPrice: price, startMs: start });
  ok(s.rows.every((r) => r.pi <= r.piMax + 1e-9 && r.pi >= r.piMin - 1e-9), `shock ${pct}%: every installment stays inside both limits`);
  const server = settleInstallment({ trancheValueUsd: '10', referencePriceUsd: '0.5', priceNowUsd: String(price) });
  ok(Math.abs(Number(server.piDuePi) - s.rows[0].pi) < 1e-5, `shock ${pct}%: preview equals the system collar`);
}
ok(collarPi(10, 0.5, 0.1) === 25 && collarPi(10, 0.5, 0.01) === 25, 'an 80% or 98% drop cannot exceed the cap');
ok(collarPlan({ amountUsd: 100, tranches: 10, signingPrice: 0.5, scenarioPrice: 0.1 }).zone === 'below', 'below-limit zone is named');
ok(collarPlan({ amountUsd: 100, tranches: 10, signingPrice: 0.5, scenarioPrice: 1 }).zone === 'above', 'above-limit zone is named');

// Store plan: Pi amounts are fixed whatever the price.
const f = fixedPlan({ totalPi: 120, installments: 4, price: 0.5, startMs: start });
ok(f.rows.every((r) => r.pi === 30 && r.piMax === 30 && r.piMin === 30), 'fixed plan: both limits equal the Pi amount');
ok(f.depositPi === 24 && f.worstCaseTotalPi === 144, 'deposit of 20% above 100 Pi is disclosed in the total');
ok(fixedPlan({ totalPi: 90, installments: 3 }).depositPi === 0, 'no deposit at or below 100 Pi');
ok(fixedPlan({ totalPi: 100, installments: 3 }).rows.reduce((s, r) => s + r.pi, 0).toFixed(2) === '100.00', 'installments add up to the price exactly');

// Refund worked example and missed installment.
const r = refundExample({ totalPi: 120, installments: 4, paidCount: 2 });
ok(r.paidPi === 60 && r.refundablePi === 60 && r.unpaidPi === 60 && r.accepted, 'refund can never exceed what was paid');
ok(!refundExample({ totalPi: 120, installments: 4, paidCount: 2, requestPi: 61 }).accepted, 'a refund above the paid amount is refused');
ok(missedTimeline(new Date(start).toISOString()).graceEnds === new Date(start + 7 * 86400000).toISOString(), 'grace window is 7 days');

// One accurate environment label; unknown is never success.
ok(environmentLabel('mainnet', 'live').text === 'MAINNET live', 'mainnet app label is MAINNET live');
ok(environmentLabel('testnet', 'live').text === 'TESTNET live', 'testnet app label is TESTNET live');
ok(!environmentLabel('', '').known && !environmentLabel('mainnet', '').known, 'an unreadable environment is labelled unconfirmed');
ok(evidenceState({ status: 'paid', receiptId: 'r1' }) === 'RECORDED', 'a receipt id alone is recorded, not confirmed');
ok(evidenceState({ status: 'paid', receiptId: 'r1', verificationStatus: 'VALID', verificationVerdict: 'ALLOW' }) === 'CONFIRMED', 'confirmation requires a valid ALLOW verification');
ok(evidenceState({ status: 'UNKNOWN', invoiceId: 'i1' }) === 'NOT_VERIFIED', 'UNKNOWN never success');
ok(evidenceState({ status: 'paid', receiptId: null }) === 'NOT_VERIFIED', 'paid without a receipt is NOT_VERIFIED, never success');
ok(evidenceState({ status: 'pending', invoiceId: 'i1' }) === 'REQUESTED', 'an open invoice is only a request');
const issued = issuedTrustPlan({valueUsd:'100',referencePriceUsd:'0.5',bandPct:20,feeBps:250,tranches:[{seq:1,valueUsd:'100',maxPiAtFloor:'250',minPiAtCap:'166.6666667'}],totals:{feeUsd:'2.5'}},40,start);
ok(issued.rows[0].piMax===250 && issued.rows[0].piMin===166.6666667 && issued.worstCaseTotalPi===290 && issued.sellerFeeBps===250, 'issued bounds and fees copied exactly, collateral added separately');
console.log(`${n} checks passed: schedule, both limits, worst case, fees, refunds, grace, environment label, evidence states.`);
