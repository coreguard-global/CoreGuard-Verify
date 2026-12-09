# CoreGuard Verify v0.39.0 — release notes

**Real value is sustainable daily use — not in the price.**
**القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر**

Testnet prototype. No lending by CoreGuard, no custodial wallet, no
guaranteed repayment, no interest imposed by the platform, no mainnet /
partnership / funding claims. `VERIFIED ≠ SAFE`.

## Global by design

- **Acknowledgment v4**: both wallet addresses (the `wallet_address`
  scope at acceptance), ISO country per sanad, typed legal names,
  guarantor, collateral bond, governing law and arbitration clause —
  fingerprinted over the immutable terms, verified before any state
  change on acceptance. Legacy sanads keep their original hash.
- **Enabled-country gates** (`PI_ENABLED_COUNTRIES`): regulated features
  refuse countries that are not open yet, with the reason stated plainly.
  Each country opens only with its own counsel and licensed partner.
- **Partner KYB**: country, beneficial owner and a sanctions attestation
  are required to apply; activation is refused for not-yet-enabled
  countries. Applications are recorded under a verified Pi identity.
- **Language packs**: dictionaries split per locale with French added to
  English/Arabic behind one runtime (missing keys fall back to English).
  Adding a language is one new dictionary file.

## Receipt-Backed Security, completed

- **Collateral bonds**: 20% Pi deposits above 100 Pi and always for
  study/vehicle purposes — acceptance is impossible until the bond settles.
- **Guarantor staking**: guarantors post a 10% stake before their role is
  recorded, can have it applied against an overdue promise, and earn a
  fee credit when the borrower repays on time.
- **Diversity-weighted trust**: levels now weigh distinct settled
  counterparties, so wash cycles with one partner barely move the needle;
  any currently-overdue promise still freezes the level instantly.
- **Early-settlement rebates**: paying an installment before its due date
  records a fee credit; guarantor rewards likewise. Credits offset future
  platform fees at settlement — recorded, never paid out as cash.
- **Portable trust export**: canonical core + SHA-256 fingerprint any
  partner can recompute (server endpoints + `verifyTrustExport` in the
  SDK, fail-closed).
- **Circle guarantee fund**: one full-share deposit per member; the
  organizer can cover exactly one missed share per member from the fund.
- **Merchant holdback**: 15% of installment-plan totals releases only when
  the final installment settles.
- `docs/PATENT-PROVISIONAL-DRAFT.md`: counsel-ready draft naming the
  mechanism Receipt-Backed Security, prior art included, no patent claimed
  as granted.

## Closed pilot & financing readiness

- Pilot enrollment gate (`PI_PILOT_MODE=1`), owner-managed partner status,
  and pilot metrics (overdue rate, on-time repayments, reserve allocation).
- Indicative eligibility from settled-receipt evidence only — explicitly
  not a credit approval; no funds are disbursed by CoreGuard.
- Graduated facilities whose tranches unlock only by settlement
  (`TRANCHE_LOCKED`), for study/vehicle/purchase purposes.
- `docs/FINANCING-LAUNCH-GATES.md`: the legal gates that must pass before
  any platform-funded credit ships.

## Also in this release train (since v0.37.0)

- Sanad-first face with the official slogan; installment schedules
  (daily → 3 years of presets), documentation limits by trust level.
- Pioneer storefront with unlock-by-receipt content and installment plans.
- Charity box with a receipt-built public ledger; savings circles.
- Platform service fees in Pi (store/plan commissions, sanad issuance)
  with owner revenue view and settlement invoices; charity stays fee-free.
- CI fully green again (submission icon restored; HTTP smoke rewritten
  for the React shells across all 18 pages) and every product linked in
  the header, not only the footer.

## Verification

403+ end-to-end checks (country gate on a spawned pilot server,
acknowledgment v4 fields, collateral and guarantor gates, freeze on
overdue, circle guarantee covers, tranche locks, fee settlement,
pilot metrics), `check:p5` 94/94, SDK suite green including the trust
export verifier.
