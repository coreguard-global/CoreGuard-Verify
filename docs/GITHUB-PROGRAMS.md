# GitHub programs — labels, types, issues & discussions

The public collaboration surface for CoreGuard Verify, kept in-repo so it
can never drift from what is actually open. Created 2026-12-15 around the
flagship: **Buy Now, Pay Later in Pi only** (`docs/PI-BNPL.md`).

Repo home: https://github.com/coreguard-global/CoreGuard-Verify ·
Discussions: https://github.com/coreguard-global/CoreGuard-Verify/discussions ·
Issues: https://github.com/coreguard-global/CoreGuard-Verify/issues

## Labels (created for this program; pre-existing defaults retained)

| Label | Purpose |
|---|---|
| `bnpl` | The flagship product surface |
| `pi-network` | Pi ecosystem integration (pre-existing) |
| `mainnet` / `testnet` | Lane-scoped work |
| `payments` | Pi payments, settlement, receipts |
| `merchant-settlement` | Dual-rail settlement profiles & payouts |
| `widget-sdk` | Embeddable widget + SDK surfaces |
| `soroban-escrow` | Escrow contract & deployment review |
| `security` | Review, hardening, evidence integrity |
| `documentation` | Guides & developer experience (pre-existing) |
| `good-first-issue` | Scoped starter tasks |
| `community` | Pioneer community & events (pre-existing) |
| `partners` | Merchant/mall/company/licensed-partner work |
| `hackathon-pi-next` | Pi NEXT entry & traction |
| `cube-energy` | CUBE roadmap & Launchpad readiness |
| `i18n-arabic` | Arabic completeness & RTL quality |
| `accessibility` | Mobile/Pi Browser a11y (pre-existing) |
| `performance` | Budgets & load performance |
| `testing` | Device-lab & e2e programs |
| `open-source` | Contributor experience |
| `release` | Releases, signing, provenance |
| `investor-relations` | Diligence materials (no promises implied) |
| `legal-patent` | Patent landscape & jurisdiction gates |
| `research` | Spikes with written outcomes |

Pre-existing defaults kept: `bug`, `enhancement`, `ci`, `duplicate`,
`funding`, `help wanted`, `integration`, `invalid`, `piar1`, `pq`,
`question`, `robotics`, `sdk`, `server`, `test`, `wontfix`, `zk`,
`attestation`, `good first issue`.

## Organization issue types

`Task` (default), `Bug` (default), `Feature` (default), **Enhancement**,
**Documentation**, **Partnership**, **Research**, **Security review**,
**Legal & patent** — created 2026-12-15 for the org so triage reflects how
this program actually works (partner and review work are first-class, not
forced into "Feature").

## Open program issues (created 2026-12-15)

| # | Title | Labels (abridged) |
|---|---|---|
| [#197](https://github.com/coreguard-global/CoreGuard-Verify/issues/197) | Merchant integration kit: one-snippet checkout hardening matrix | bnpl, widget-sdk, partners |
| [#198](https://github.com/coreguard-global/CoreGuard-Verify/issues/198) | Mall tenant onboarding: self-serve settlement profiles | bnpl, merchant-settlement, partners |
| [#199](https://github.com/coreguard-global/CoreGuard-Verify/issues/199) | Soroban deployment review packet for Pi Core Team | soroban-escrow, security |
| [#200](https://github.com/coreguard-global/CoreGuard-Verify/issues/200) | Reference-price resilience: venue-outage drills | payments, testing, security |
| [#201](https://github.com/coreguard-global/CoreGuard-Verify/issues/201) | Independent security review scope | security, soroban-escrow, testing |
| [#202](https://github.com/coreguard-global/CoreGuard-Verify/issues/202) | Licensed lending partner discovery: requirements kit | partners, merchant-settlement |
| [#203](https://github.com/coreguard-global/CoreGuard-Verify/issues/203) | Mall/company pilot program: three slots, honest criteria | partners, community |
| [#204](https://github.com/coreguard-global/CoreGuard-Verify/issues/204) | Widget SDK: typed config + framework examples | widget-sdk, good-first-issue |
| [#205](https://github.com/coreguard-global/CoreGuard-Verify/issues/205) | BNPL integration guide for Web2 stores (EN + AR) | documentation, i18n-arabic, partners |
| [#206](https://github.com/coreguard-global/CoreGuard-Verify/issues/206) | Pi NEXT traction plan: goals + weekly updates | hackathon-pi-next, community |
| [#207](https://github.com/coreguard-global/CoreGuard-Verify/issues/207) | Pioneer feedback round: testnet demo tasks | community, testing |
| [#208](https://github.com/coreguard-global/CoreGuard-Verify/issues/208) | Due-diligence data room index (no promises) | investor-relations, documentation |
| [#209](https://github.com/coreguard-global/CoreGuard-Verify/issues/209) | Patent landscape & invention-disclosure prep | legal-patent, research, security |
| [#210](https://github.com/coreguard-global/CoreGuard-Verify/issues/210) | Arabic UX review pass (screenshot checklist) | i18n-arabic, accessibility |
| [#211](https://github.com/coreguard-global/CoreGuard-Verify/issues/211) | Mobile Pi Browser accessibility pass | accessibility, documentation |
| [#212](https://github.com/coreguard-global/CoreGuard-Verify/issues/212) | Device-lab checklist: real Pi Browser flows | testing, testnet |
| [#213](https://github.com/coreguard-global/CoreGuard-Verify/issues/213) | Governed purge procedure for pre-guard legacy receipts | mainnet, security, documentation |
| [#214](https://github.com/coreguard-global/CoreGuard-Verify/issues/214) | CG Points evidence export for Launchpad tiers | cube-energy, payments |
| [#215](https://github.com/coreguard-global/CoreGuard-Verify/issues/215) | Research spike: BNPL for x402/machine buyers | research, payments, bnpl |
| [#216](https://github.com/coreguard-global/CoreGuard-Verify/issues/216) | Good-first-issues curation + contributor quickstart | open-source, good-first-issue, community |
| [#217](https://github.com/coreguard-global/CoreGuard-Verify/issues/217) | Partner sandbox program: keys, quotas, disclosure kit | partners, widget-sdk, security |
| [#218](https://github.com/coreguard-global/CoreGuard-Verify/issues/218) | Weekly BNPL build-in-public thread format | community, hackathon-pi-next |

Issue templates in `.github/ISSUE_TEMPLATE/` (BNPL integration, partnership,
feature, bug report, security review + contact links) pre-apply the right
labels so incoming work lands triaged.

## Discussions (enabled 2026-12-15; default categories)

Categories: Announcements · General · Ideas · Polls · Q&A · Show and tell.

| # | Discussion | Category |
|---|---|---|
| [#219](https://github.com/coreguard-global/CoreGuard-Verify/discussions/219) | Welcome — Buy Now, Pay Later in Pi only | Announcements |
| [#220](https://github.com/coreguard-global/CoreGuard-Verify/discussions/220) | Pi NEXT Hackathon 2026: live demo + weekly traction thread | Show and tell |
| [#221](https://github.com/coreguard-global/CoreGuard-Verify/discussions/221) | Merchants & malls: what would make BNPL checkout a yes? | Q&A |
| [#222](https://github.com/coreguard-global/CoreGuard-Verify/discussions/222) | Developers: widget/SDK integration help and feedback | Q&A |
| [#223](https://github.com/coreguard-global/CoreGuard-Verify/discussions/223) | Security & evidence: review the collar, sealing and lane model | General |
| [#224](https://github.com/coreguard-global/CoreGuard-Verify/discussions/224) | Cube Energy roadmap feedback | Ideas |
| [#225](https://github.com/coreguard-global/CoreGuard-Verify/discussions/225) | Device testing reports: Pi Browser flows | Show and tell |
| [#226](https://github.com/coreguard-global/CoreGuard-Verify/discussions/226) | مجتمعنا العربي: الشراء الآن والدفع لاحقًا بـPi | General |
| [#228](https://github.com/coreguard-global/CoreGuard-Verify/discussions/228) | Poll: which BNPL integration should land first? (vote by comment) | Polls |

## Pinned & polish (2026-12-15)

- **Pinned issues** (repo sidebar, max 3): #64 (pre-existing), **#197**
  (merchant integration kit) and **#199** (Soroban review packet) — pinned
  via the GraphQL `pinIssue` mutation. Slots are full; #206 (hackathon
  traction) is the next candidate when a slot frees.
- **Pinned discussions:** GitHub's GraphQL API exposes no discussion-pin
  mutation (UI-only, per category). The welcome thread #219 is the only
  post in Announcements, so it naturally tops that category; the owner can
  additionally pin #219/#220/#221/#226 from each thread's `···` menu in one
  click each.
- **Reactions seeded:** 🚀+❤️ on #219, 🎉 on #220, ❤️ on #226.
- **Starter comments:** index comment on #219, pilot questions on #221,
  Arabic welcome comment on #226.
- **Welcome index:** #219's body ends with a "Start here (pinned index)"
  section linking every thread and key issue.
- **Poll thread #228** in Polls: the API has no poll-creation mutation, so
  voting runs by comment letter (A–D) on the sequenced integration work.

## Claim boundaries (unchanged in every program surface)

`VERIFIED ≠ SAFE` · `UNKNOWN != success` · `PASS != SAFE`. No deployed
Soroban contract, granted patent, guaranteed listing/funding, token value,
or absolute prevention of evasion is claimed anywhere above. Testnet and
mainnet figures are never mixed; the testnet CUBE asset has no value and
confers no mainnet rights.
