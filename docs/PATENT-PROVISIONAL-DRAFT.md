# Provisional patent draft — Receipt-Backed Graduated Security

Status: engineering draft for patent counsel. This document describes the
mechanism as implemented in this repository so counsel can assess novelty,
inventorship and filing strategy. It is not a filing, not legal advice, and
claims no granted rights anywhere.

## Title

System and method for receipt-backed graduated credit documentation between
identified members of a mobile payment network.

## Abstract

A promise of future payment between two identified network members is
documented as a schedule of individually payable installments. A trust level
derived exclusively from settled payment receipts determines documentation
limits (count and cumulative exposure), enforced before issuance and before
acceptance. Acceptance is bound to a cryptographic fingerprint of the
immutable terms acknowledged by both verified identities; obligations above
thresholds additionally require a collateral deposit invoice settled before
acceptance and/or a co-acknowledging guarantor identity. Installments settle
independently; the promise closes only when the final installment's settled
receipt exists. Merchant installment sales apply a holdback released only at
plan completion, and rotating savings circles carry per-member guarantee
deposits from which at most one missed share per member can be covered.

## Field

Consumer credit documentation, micro-lending records, rotating savings
groups, and reputation systems for mobile payment networks without
conventional credit bureaus.

## Background and prior art (honest)

- Custodial escrow for network trades exists (e.g. Coinskro on Pi mainnet).
- Receipt-attestation concepts for peer deals exist in hackathon systems
  (e.g. DealSeal) relying partly on human juries.
- Conventional credit scoring relies on bureau files or self-declared data.
- No examined system derives *enforceable documentation limits*, *graduated
  tranche unlocking*, *collateral bonds*, *guarantor co-signature* and
  *merchant holdback* **solely from settled receipts** in one mechanism.

## Summary of the mechanism

1. Compute a trust level from settled receipts only (distinct settled
   payments, store sales, promises repaid on time, currently overdue).
   Any currently-overdue accepted promise freezes the level to entry.
2. Derive count and exposure limits from the level; refuse issuance or
   acceptance beyond them with a machine-readable code.
3. Split the obligation into 1–36 installments (daily to monthly), each an
   independently payable invoice; settlement of each is recorded only from
   its settled receipt.
4. Above value/purpose thresholds, require a collateral deposit invoice
   (fixed percentage of principal) to settle before acceptance, and a
   guarantor identity co-acknowledging via a verified session.
5. Fingerprint the immutable terms (parties, amount, schedule, late terms,
   security note, purpose, collateral, guarantor, country) with SHA-256;
   acceptance recomputes and compares before any state change.
6. For merchant sales, withhold a fixed holdback percentage of the plan
   total, released only when the final installment settles.
7. For rotating savings circles, collect a one-share guarantee deposit per
   member; cover at most one missed share per member from the fund, as a
   recorded event, while the round's completion still requires every share
   settled or covered.

## Draft claims (for counsel to amend)

1. A computer-implemented method comprising: computing a trust level for a
   network identity exclusively from settled payment receipts attributed to
   that identity; deriving documentation limits from said level; receiving a
   promise naming a counterparty identity, an amount and a due schedule;
   creating one payable invoice per scheduled installment; refusing
   acceptance when a required collateral deposit has not settled; recording
   acceptance only upon a cryptographic fingerprint match of the promise
   terms; and closing the promise only upon settlement of every installment.
2. The method of claim 1, wherein the trust level automatically returns to
   an entry level while any accepted promise of the identity is overdue.
3. The method of claim 1, wherein a guarantor identity co-acknowledges the
   same fingerprint and is required above a value threshold or for defined
   purposes (education, vehicle).
4. The method of claim 1 applied to merchant installment sales, further
   comprising withholding a percentage of the plan total until the final
   installment settles.
5. The method of claim 1 applied to rotating savings circles, further
   comprising per-member guarantee deposits and covering at most one missed
   contribution per member from the accumulated fund.
6. The method of claim 1, wherein late charges are computed from the unpaid
   remainder only after an agreed grace window and recorded as terms in the
   fingerprint.
7. The method of claim 1, wherein the trust level is weighted by the number
   of distinct counterparties across settled receipts, such that repeated
   settlements with a single counterparty raise the level materially less
   than the same count distributed across distinct counterparties
   (diversity-weighted trust; wash-cycle resistance).
8. The method of claim 1, wherein settlement of an installment before its
   due date records a fee credit for the payer (and a reward credit for a
   staking guarantor upon on-time completion), applicable against future
   platform service fees — an incentive-side mirror of the late terms.

## Enablement map

See `docs/INVENTION-DISCLOSURE.md` for the element-by-element mapping to
endpoints (`/api/sanads`, `/api/finance/*`, `/api/store/items/:id/buy-plan`,
`/api/circles`, `/api/profile/:username`, `/api/pilot/metrics`).

## Filing checklist for counsel

- [ ] Prior-art search: escrow marketplaces, receipt-as-collateral credit,
      reputation-gated BNPL, ROSCA digitization.
- [ ] Jurisdiction and applicant/inventor determination.
- [ ] Decide provisional vs non-provisional and target offices.
- [ ] Confirm no public-disclosure bars from the open-source publication
      dates in this repository (MIT release history is itself prior-art
      evidence of dates — counsel to advise).
- [ ] Freedom-to-operate note for Pi Network developer terms.
