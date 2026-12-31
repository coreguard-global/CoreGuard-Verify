# Safe tests and activation gates

| Journey | Offline, both network labels | Testnet with official Test Pi | Mainnet with real Pi |
|---|---|---|---|
| Reminder rehearsal | Allowed; no external call or stored consent | Allowed; same no-send action | Allowed; same no-send action |
| One Pi notification test | Fake provider only | Explicit own-account permission + official scope; no payment | Same consent; user confirms received; no payment |
| Scheduled reminders | Fake due, due-today, overdue, paid and revoked fixtures | Activate only after one-message receipt test, distinct secrets, durable claim/state | Separately verify same gates; never copy recipients/credentials |
| Buyer dispute/refund request | Own paid synthetic record; test foreign-UID refusal | Own settled Test Pi payment; request does not transfer | Read/rehearse first; actual request only on owner's real transaction |
| Seller allocation | Synthetic exact Pi totals and frozen destination | Operator reconciles one paid tranche | Requires verified available funds and operator approval |
| A2U preparation | Fake DTO; pending never counted paid | Approved outgoing wallet, funded Test Pi wallet, small explicit cap | Outgoing approval evidence and funded wallet first; off otherwise |
| Chain submission/completion | Not executed | Approved operator uses official outgoing-wallet process | No unattended real transfers; explicit small pilot after external review |
| Transfer confirmation | Fake matching/mismatching DTO, wrong network/UID/address/amount, duplicate txid | Read official completed verified DTO and issue receipt | Read-only confirmation of an already authorized real transfer |
| Reserve stress | Synthetic deterministic shocks and defaults | No capital claim from Test Pi | Actual segregated Pi capital and independent opinion required |

This turn's tests do not send real notifications, move Test Pi or real Pi, or prove the outgoing-wallet chain operation. The owner has consented to one notification on their own account, not all users or schedules. The owner must sign in in Pi Browser and use the dedicated test button; assistant tests use fake identities only.

## Reminder consent
The screen discloses purchase name, Pi amount and due-date context, one advance notice, one due notice and one overdue notice per installment. The user ticks agreement then grants Pi's `in_app_notifications` permission. Revocation removes future app scheduling. Legacy advance-only consent is not reused for new due/overdue notices. Rehearsal changes nothing. The test sends at most one self-message, persists its claim before sending and never blindly resends ambiguous outcomes. Pi acknowledgement is not proof that the user saw the notification.

## Deployment gates
Existing GitHub Actions checks each separately configured deployment every ~15 minutes (96 checks/day/network; scheduling may delay); its interval is unchanged. `PI_INSTALLMENT_SCHEDULER_ENABLED=1` and `PI_INSTALLMENT_DELIVERY_TESTED=1` are both required. Do not set the tested flag from fake test results. Public cron requires the correct deployment's secret. Durable Postgres per-action claims prevent cross-instance double sends; ambiguous/unconfirmed claims stay locked for investigation. Further partial payouts require manual investigation, not automatic retries.

No wallet seeds are stored or handled in this release. Mainnet preparation also requires explicit `PI_MAINNET_OUTGOING_APPROVED=1` after the evidence is verified. New transfers require persisted source obligations, exact allocation, frozen recipient and caps. No A2U toggle is changed by this release.
