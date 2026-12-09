# CoreGuard Verify v0.40.0 — release notes

**Real value is sustainable daily use — not in the price.**
**القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر**

Testnet prototype. No lending by CoreGuard, no custodial wallet, no
guaranteed repayment, no interest imposed by the platform, no mainnet /
partnership / funding claims. `VERIFIED ≠ SAFE`.

## Global rollout

- **Acknowledgment v4**: both wallet addresses (the `wallet_address`
  scope at acceptance), ISO country per sanad, typed legal names,
  collateral, guarantor, governing law and arbitration clause — all
  fingerprinted (SHA-256) and verified before any state change.
- **Enabled-country gates** (`PI_ENABLED_COUNTRIES`): regulated features
  refuse countries that are not open yet, with the reason stated plainly.
  Each country opens only with its own counsel and licensed partner.
- **Partner KYB**: country, beneficial owner and a sanctions attestation
  are required to apply; verification tiers (standard / enhanced) gate
  activation for finance partners, and not-yet-enabled countries cannot
  activate at all.
- **Language packs**: dictionaries split per locale (`i18n-ar.ts`,
  `i18n-fr.ts`, `i18n-es.ts`, `i18n-pt.ts`, `i18n-id.ts`) behind one
  runtime — EN/AR/FR/ES/PT/ID in the switcher, English fallback by design.

## Receipt-Backed Security, completed

- **Collateral bonds** (20% in Pi) gate acceptance above 100 Pi and always
  for study/vehicle purposes.
- **Guarantor staking**: a named guarantor posts a 10% stake before the
  role records, can have it applied against an overdue promise, and earns
  a fee credit when the borrower repays on time.
- **Diversity-weighted trust**: levels weigh distinct settled
  counterparties, so wash cycles barely move the needle; any
  currently-overdue promise still freezes the level instantly.
- **Early-settlement rebates** and guarantor rewards recorded as fee
  credits that offset future platform fees at settlement.
- **Portable trust export**: canonical-core fingerprint endpoints plus
  `verifyTrustExport` in the SDK (fail-closed), so any partner can verify
  a pioneer's record anywhere.
- **Merchant holdback** (15%, released at plan completion) and
  **circle guarantee funds** (one full share per member, covering exactly
  one missed share per member) complete the two-sided skin-in-the-game.

## Closed pilot & financing readiness

- Partner status workflow with a pilot enrollment gate
  (`PI_PILOT_MODE=1`) and owner pilot metrics (overdue rate, on-time
  repayments, reserve allocation from settled fees).
- Indicative eligibility from settled-receipt evidence only — explicitly
  not a credit approval; no funds are disbursed by CoreGuard.
- Graduated facilities whose tranches unlock only by settlement
  (`TRANCHE_LOCKED`), for study/vehicle/purchase purposes.
- `docs/PATENT-PROVISIONAL-DRAFT.md` updated with diversity-weighted trust
  and early-rebate claims; `docs/FINANCING-LAUNCH-GATES.md` records the
  legal gates that must pass before any platform-funded credit ships.

## Verification

413 end-to-end checks (country gates on a spawned pilot server, KYB tier
gating, acknowledgment v4 fields, collateral/guarantor gates, freeze on
overdue, circle fund covers, tranche locks, fee settlement with rebate
discounts, trust-export fingerprint verification), `check:p5` 94/94,
SDK suite green.

## Boundaries (unchanged)

Testnet only. All obligations denominated in Pi. CoreGuard does not lend,
hold balances, charge interest, or collect debts; platform-funded credit
requires a licensed partner with capital and reserves first. Security
means collateral, guarantors, limits, holdbacks and enforceable records —
stated plainly, never as a promise that everyone will pay.
