# Financing launch gates — from documentation to real credit

Status: gate checklist. Nothing in this repository lends money, holds client
balances, or guarantees repayment. A phase may ship only when every gate in
its row passes; failing gates are shown in the product, not hidden.

## Phase 1 — Merchant-funded documentation (shipped)

- [x] Merchant-funded installment plans documented as receipts settle.
- [x] 15% merchant holdback released on plan completion.
- [x] Trust limits from settled receipts; freeze on overdue.
- [x] Collateral bonds and guarantors recorded on acknowledgments.
- [x] Service fees in Pi; charity fee-free.

## Phase 2 — Closed pilot (this build)

- [x] Partner applications with owner-managed status (received → invited →
      active → suspended/rejected).
- [x] Pilot enrollment gate (`PI_PILOT_MODE=1`): installment plans only from
      active-enrolled sellers.
- [x] Pilot metrics endpoint: overdue rate, on-time repayments, plan and
      facility completion, reserve allocation from settled fees.
- [ ] Real pilot cohort recruited inside the Pi ecosystem (people, not code).
- [ ] Weekly default review cadence with pre-agreed tightening triggers
      (e.g. overdue rate above threshold ⇒ limits halve automatically —
      operator action recorded in the pilot log).
- [ ] Support playbook: reminder cadence, dispute intake, escalation to the
      acknowledgment's arbitration clause.

## Phase 3 — Platform-funded credit (partner-gated, not started)

All of the following must pass before any study/vehicle/general financing
where CoreGuard's partner advances funds:

- [ ] Jurisdiction chosen and lending/BNPL licensing route confirmed by
      qualified local counsel (this repo is not legal advice).
- [ ] Licensed finance partner signed: capital, reserve (5–10% of portfolio
      as first-loss, partner-held), and who bears first loss in writing.
- [ ] Pi Network developer terms re-checked for the exact flows used.
- [ ] KYC/AML responsibilities allocated contractually (CoreGuard records
      Pi-identity evidence; it does not perform KYC).
- [ ] Consumer disclosures reviewed in Arabic and English: total cost,
      service fee vs interest characterization, late terms, APR-equivalent
      where applicable, collateral application order, arbitration clause,
      governing law.
- [ ] Collateral custody design approved: segregated escrow/multisig or
      partner custodian — never the operating wallet.
- [ ] Collections conduct rules: neutral reminders, no harassment, dispute
      path, data-protection review.
- [ ] Default circuit breaker tested: limits shrink automatically when the
      portfolio overdue rate crosses the agreed threshold.

## Standing rules (every phase)

- Say "secured", never "guaranteed". No zero-default promises anywhere.
- All obligations denominated and settled in Pi on this platform; fiat legs,
  where they exist, belong to licensed partners only.
- Acknowledgments are evidence of terms and acceptance — paired with
  collateral/guarantor/holdback security, never used alone above thresholds.
