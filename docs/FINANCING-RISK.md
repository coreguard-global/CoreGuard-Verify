# Financing risk & security checklist (Sanad / plans / circles)

Status: design record, not legal advice. Lending, interest and group savings
are regulated in most jurisdictions, and Pi Network's own rules bind any
deployment. No financing feature ships beyond documentation until the gates
below are satisfied for the launch jurisdiction.

## The hard limit

No system guarantees that every person pays. Never promise "zero default" or a
guaranteed return. The honest word is **secured**: collateral, limits,
reminders and enforceable records reduce loss; they do not remove it.

## Two models — never mixed

1. **Merchant-funded plans (current design).** The merchant offers the plan
   and carries the credit risk. CoreGuard provides the contract record,
   schedule, reminders and receipts. CoreGuard does not lend.
2. **Platform-funded credit (future, partner-only).** A licensed finance
   partner with capital and a reserve funds purchases; CoreGuard provides
   underwriting data (trust profile from settled receipts), servicing and
   records. This needs licensing, capital, reserves and legal review before
   any pilot — not a code change.

## Pricing discipline

- Fixed service fee, disclosed in full before signing. Do not call it
  "interest" until counsel confirms interest is lawful for the launcher.
- Short plans: 0% inside the window or a small fixed fee. A 7-day plan with a
  fixed fee can imply a very high yearly rate — disclose the total cost and
  the period, always.
- Late charge: small, capped, agreed between the parties, only after the
  grace window recorded on the sanad (7d–3y presets). CoreGuard documents
  the term; it does not collect it.
- All obligations are denominated in Pi. A Pi reference value may be shown
  for accounting only; never promise a fixed fiat value.

## The agreement (what a sanad acknowledgment is — and is not)

Recorded per sanad: both Pi usernames and app-scoped uids, typed legal names
when provided, amount, full schedule (daily/weekly/monthly, 1–36
installments), late-charge percent and grace window, agreed security note,
timestamps, and a SHA-256 fingerprint of the immutable terms acknowledged by
both verified sessions.

An acknowledgment is evidence of terms and acceptance. It is not a guarantee
of payment and not a substitute for security.

## Security stack for financed pilots (partner-gated)

1. Collateral or deposit in Pi (guide: 20–50% by risk).
2. Escrow with a neutral holder or multisig — never customer Pi pooled in the
   platform wallet without separation.
3. A guarantor (person or company); circles carry a group guarantee.
4. First-loss reserve (guide: 5–10% of the financed portfolio), partner-held.
5. Real insurance only — cover must exist in writing before it is claimed.
6. Credit limits by trust level, raised only on settled history; block new
   credit on late installments; reminders, then arbitration/legal escalation.
7. Diversification caps per person, per merchant, per circle.

## Savings circles (jameya) rules to fix before any payout automation

Group size and fixed contribution, payout order (agreed or lottery),
one payout per member per cycle, per-member reserve/guarantor, late/missing
contribution rule, and no new cycle until the old one closes. Today the
circle is a documentation-and-receipts record; payouts stay member-to-member.

## Launch gates (all required before platform-funded credit)

- [ ] Jurisdiction chosen; lending/BNPL licensing route confirmed by counsel.
- [ ] Pi Network developer terms reviewed for the exact flows used.
- [ ] KYC/AML responsibilities allocated (Pi identity ≠ CoreGuard KYC).
- [ ] Consumer disclosures (total cost, late terms, APR-equivalent where
      applicable) reviewed in Arabic and English.
- [ ] Reserve and (if claimed) insurance actually in place, in writing.
- [ ] Collections conduct rules: neutral reminders, no harassment, dispute path.
- [ ] Default-rate circuit breaker: limits shrink automatically when overdue
      rates rise (already the trust-level behavior).
