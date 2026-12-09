# Patent filing pack — Receipt-Backed Security (for counsel review)

Prepared for a patent attorney's first pass. This pack summarizes the
implemented system in this repository; the full technical disclosure is
`docs/PATENT-PROVISIONAL-DRAFT.md` and `docs/INVENTION-DISCLOSURE.md`.
No filing has been made and no rights are claimed as granted.

## One-paragraph summary

A credit-documentation system for members of a mobile payment network in
which every credit-relevant variable — trust level, documentation limits,
tranche unlocking, collateral application and reputation export — is derived
exclusively from settled payment receipts, with both counterparties staking
value (merchant holdback, borrower collateral bond, optional guarantor stake)
and an instant freeze on any overdue accepted promise.

## Novel combination (the point of departure)

1. **Diversity-weighted trust.** The trust level is a deterministic function
   of settled receipts weighted by *distinct counterparties*: ten settlements
   with ten different counterparties raise the level materially more than one
   hundred settlements with one counterparty. Wash cycles are therefore
   economically useless by construction.
2. **Instant freeze.** Any currently-overdue accepted promise returns the
   identity to the entry level and smallest limits until settled — reputation
   is lost automatically, without any operator decision.
3. **Two-sided staking.** Merchant holdback (15%, released only at plan
   completion) *and* borrower collateral bond (20% above thresholds, always
   for study/vehicle) *and* an optional guarantor stake (10%) coexist on the
   same obligation.
4. **Tranche unlocking by receipt.** Facilities disburse in tranches; tranche
   n+1's payable invoice cannot even be created until tranche n's settled
   receipt exists.
5. **Portable signed reputation.** The record exports as a canonical-JSON
   core with a SHA-256 fingerprint that any third-party system can recompute
   and verify (SDK helper included), making the reputation itself a portable
   asset — the economic cost of default.
6. **Early-settlement credits.** Paying before the due date records a fee
   credit; a staking guarantor earns a credit on on-time completion —
   incentives on both sides, recorded in the same ledger.

## Prior art and distinctions (honest)

| Reference | What it does | How this differs |
|---|---|---|
| Coinskro (Pi mainnet escrow) | Custodial escrow for trades | No receipt-derived limits, no tranches, no diversity weighting, custody-based |
| DealSeal (hackathon) | Signed deal receipts + human jury | Social adjudication; no collateral bonds, holdbacks, or computed limits |
| PayMeLater-type IOU trackers | Off-network IOU logging | No network payments, no settled receipts, no identity-bound acceptance |
| Conventional BNPL scoring | Bureau files / self-declared data | Here every input is a settled receipt; nothing is self-declared |

## Draft claims (condensed; full text in the provisional draft)

1. Receipt-derived trust level → documentation limits → installment schedule
   → acceptance gated on collateral/guarantor → closure only on final
   installment settlement.
2. Instant freeze to entry level while any accepted promise is overdue.
3. Diversity-weighted level computation (distinct counterparties).
4. Merchant holdback released at plan completion.
5. Guarantor stake co-signed by verified identity; applied on default;
   rewarded on on-time completion.
6. Rotating savings circles with per-member guarantee deposits covering at
   most one missed share per member.
7. Early-settlement and guarantor-reward fee credits applied at settlement.
8. Portable canonical fingerprint of the receipt-derived record, verifiable
   by third parties.

## Enablement map (implementation → element)

- Trust level, diversity, freeze: `computeProfile` in `server/index.mjs`
- Limits enforcement: sanad create/accept, buy-plan credit freeze
- Tranches: `POST /api/finance/facilities`, `TRANCHE_LOCKED` in `/api/intents`
- Collateral bond: `sanad-collateral` invoices, acceptance gate
- Guarantor stake: `guarantor-stake` invoices, `stake-apply` endpoint
- Holdback: `planView` (15%)
- Circle fund: `circle-guarantee` invoices + `.../cover`
- Fingerprint: `sanadAckHash` (SHA-256 over immutable terms)
- Export: `/api/profile/:username/export`, `/verifyTrustExport` in the SDK
- Verification: 415 end-to-end checks incl. gate/cover/lock regressions

## Disclosure-date note for counsel

This repository is MIT-licensed and publicly published; its git history
dates each feature. Counsel should advise on grace-period / novelty-bar
exposure in target jurisdictions before any filing decision.
