# CoreGuard Verify v0.41.0 — release notes

**Real value is sustainable daily use — not in the price.**
**القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر**

Testnet prototype. No lending by CoreGuard, no custodial wallet, no
guaranteed repayment, no interest imposed by the platform, no mainnet /
partnership / funding claims. `VERIFIED ≠ SAFE`.

## This release completes the roadmap

### Languages: ES · PT · ID · HI

Dictionary packs now live one-file-per-locale (`i18n-ar.ts`, `i18n-fr.ts`,
`i18n-es.ts`, `i18n-pt.ts`, `i18n-id.ts`, `i18n-hi.ts`) behind one runtime —
EN/AR/FR/ES/PT/ID/HI in the switcher, English fallback by design. Adding a
language is one new dictionary file; no engine changes.

### Receipt-Backed Security, completed

- **Diversity-weighted trust**: levels weigh distinct settled
  counterparties, so wash cycles barely move the needle; any
  currently-overdue accepted promise still freezes the level instantly.
- **Guarantor staking**: guarantors post a 10% Pi stake before their role
  records, can have it applied against an overdue promise, and earn a fee
  credit when the borrower repays on time.
- **Early-settlement rebates**: paying an installment before its due date
  records a fee credit (sanads and store plans alike) that offsets future
  platform fees at settlement.
- **Collateral bonds** (20% above 100 Pi, and always for study/vehicle)
  gate acceptance until settled; **merchant holdback** (15%) releases only
  when a plan completes; **circle guarantee funds** cover exactly one
  missed share per member.
- **Portable trust export**: canonical fingerprint endpoints plus
  `verifyTrustExport` in the SDK — any partner can verify a pioneer's
  record anywhere, fail-closed.
- **Acknowledgment v4** (global form): wallet addresses for both parties
  (the `wallet_address` scope at acceptance), ISO country per sanad with
  `PI_ENABLED_COUNTRIES` as a hard gate, typed legal names, governing law
  and arbitration clause, total-cost disclosure — all fingerprinted
  (SHA-256) and verified before any state change.

### Closed pilot & financing readiness

- Partner status workflow (received → invited → active → suspended) with
  **KYB tiers**: finance partners cannot activate below enhanced
  (beneficial owner + contact channel), and activation refuses
  not-yet-enabled countries.
- **Pilot enrollment gate** (`PI_PILOT_MODE=1`) and owner pilot metrics
  (overdue rate, on-time repayments, reserve allocation).
- Indicative eligibility from settled-receipt evidence only — explicitly
  not a credit approval; no funds are disbursed by CoreGuard.
- Graduated facilities whose tranches unlock only by settlement
  (`TRANCHE_LOCKED`), for study/vehicle/purchase purposes.
- `/partner.html`: slogan, plan table, live installment calculator,
  eligibility preview, security stack, risk disclosure and application.
- `docs/PATENT-PROVISIONAL-DRAFT.md` updated with diversity-weighted trust
  and early-rebate claims; `docs/FINANCING-LAUNCH-GATES.md` records the
  legal gates that must pass before any platform-funded credit ships.

### Platform economics

- Service fees in Pi only: store/plan commissions
  (`PI_PLATFORM_FEE_PERCENT`, default 5%) and a flat sanad issuance fee,
  accrued on settlement and collected through settlement invoices.
  Charity donations stay fee-free.

## Verification

415 end-to-end checks (country gates on a spawned pilot server, KYB tier
gating, acknowledgment v4 fields, collateral and guarantor gates, freeze
on overdue, circle fund covers, tranche locks, fee settlement with rebate
discounts, trust-export fingerprint verification, language-pack wiring),
`check:p5` 94/94, SDK suite green.

## Boundaries (unchanged)

Testnet only. All obligations denominated in Pi. CoreGuard does not lend,
hold balances, charge interest, or collect debts; platform-funded credit
requires a licensed partner with capital and reserves first. Security
means collateral, guarantors, limits, holdbacks and enforceable records —
stated plainly, never as a promise that everyone will pay.
