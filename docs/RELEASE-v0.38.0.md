# CoreGuard Verify v0.38.0 — release notes

**Real value is sustainable daily use — not in the price.**
**القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر**

Testnet prototype. No lending by CoreGuard, no custodial wallet, no
guaranteed repayment, no mainnet / partnership / funding claims.
`VERIFIED ≠ SAFE`.

## Global by design

- **Enabled-country gates** (`PI_ENABLED_COUNTRIES`): regulated features
  refuse countries that are not open yet with a plain reason; each country
  opens only with local counsel and a licensed partner.
- **Partner KYB**: country (ISO), beneficial owner, and a sanctions
  attestation are required to apply; activation is blocked for
  not-yet-enabled countries (`COUNTRY_NOT_ENABLED`).
- **Language packs**: dictionaries split per locale (`i18n-ar.ts`,
  `i18n-fr.ts`) behind one runtime; French joins English and Arabic in the
  switcher. Adding a language is one new dictionary file.

## Acknowledgment v4 (global form)

Both parties' verified Pi identities, typed legal names, wallet addresses
(`wallet_address` scope at acceptance; lender wallet recorded at issue),
country, purpose (loan / purchase / study / vehicle), collateral bond,
guarantor, governing law + arbitration clause, total-cost disclosure and
the SHA-256 terms fingerprint — verified before any state change on
acceptance. The acknowledgment remains evidence, never a payment guarantee.

## Receipt-Backed Security, completed

- **Collateral bonds**: 20% Pi deposits above 100 Pi and always for
  study/vehicle — acceptance is impossible until the bond settles.
- **Guarantors**: required above 500 Pi and for study/vehicle; co-sign via
  verified session, recorded on the acknowledgment.
- **Instant freeze**: any currently-overdue accepted promise drops the
  trust level to entry (limits included) until settled.
- **Merchant holdback**: 15% of installment-plan totals releases only when
  the final installment settles.
- **Circle guarantee fund**: one full share per member deposited up front;
  the organizer can cover exactly one missed share per member from it.
- **Recorded reminders** and the full late-term ladder (grace windows from
  7 days to 3 years; percent of the unpaid remainder only, after the window).

## Closed pilot & financing readiness

- Partner status workflow (received → invited → active → suspended) and a
  pilot enrollment gate (`PI_PILOT_MODE=1`) for installment plans.
- Owner pilot metrics: overdue rate, on-time repayments, plan/facility
  completion, reserve allocation (10% of settled fees, informational).
- Indicative eligibility from settled-receipt evidence (explicitly not a
  credit approval), and graduated facilities whose tranches unlock only by
  settlement (`TRANCHE_LOCKED`).
- `/partner.html`: slogan, plan table, live installment calculator,
  eligibility preview, security stack, risk disclosure and application.
- `docs/FINANCING-LAUNCH-GATES.md` + `docs/PATENT-PROVISIONAL-DRAFT.md`:
  the legal gates and a counsel-ready draft of the mechanism (prior art
  included; no patent is claimed as granted).

## Verification

- 403/403 end-to-end (collateral gate, guarantor mandate, freeze on
  overdue, circle fund cover, country gate on a spawned pilot server,
  tranche lock/unlock, eligibility ceilings, acknowledgment v4 fields).
- `check:p5` 94/94; SDK suite green; built pages executed live in DOM
  smokes (home slogan, sanad late terms, circle guarantee fund).

## Boundaries (unchanged)

Testnet only. All obligations denominated in Pi. CoreGuard does not lend,
hold balances, charge interest, or collect debts; platform-funded credit
requires a licensed partner with capital and reserves first.
