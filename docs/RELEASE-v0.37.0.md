# CoreGuard Verify v0.37.0 — release notes

**Real value is sustainable daily use — not in the price.**
**القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر**

Testnet prototype. Pi Mainnet, partnerships, funding and prizes are never
claimed until they exist. `VERIFIED ≠ SAFE` — a verified receipt proves
authorization and execution evidence, never that anyone is safe.

## The face: Sanad first

The app now leads with **Sanad (سَنَد)** and the official line:
**«سلّفت حد Pi؟ خُد سَنَد. رجّعهولك؟ السند يتقفل بإيصال»**
(Lent Pi to a Pioneer? Take a sanad. Paid back? The sanad closes with a
receipt.)

## Consumer products (all live)

- **Pioneer storefront** (`/store.html`) — sell digital items for Pi; the
  content unlocks only for the buyer whose settled receipt opens it.
- **Sanad promises** (`/sanad.html`) — documented promises between two
  Pioneers: amount, due date, typed legal names, a SHA-256 acknowledgment
  fingerprint both verified Pi identities accept, repayment by ordinary
  invoice payments whose settled receipts close (or part-close) the promise.
  Schedules: daily / weekly / biweekly / monthly, 1–36 installments.
  Documented late terms with grace windows (7 days – 3 years presets);
  CoreGuard never lends, holds funds, or collects.
- **Trust profiles** (`/profile.html`) — reputation computed only from
  settled receipts: settled payments and volume, store sales, promises
  repaid on time, currently overdue. Levels new → settled → trusted,
  frozen back to entry on any overdue promise. Nothing self-declared counts.
- **Charity box** (`/charity.html`) — donations settle as receipts; campaign
  totals, donor counts and recent donors are recomputed from those receipts
  on every view. Fee-free forever.
- **Savings circles** (`/circle.html`) — documented rotating savings groups
  (2–20 members, weekly/monthly rounds): each round opens one contribution
  invoice per member and completes only when every contribution settled;
  a one-share guarantee deposit per member covers one missed share.
- **Partner landing** (`/partner.html`) — the slogan, plan table (Daily /
  Short / Medium / Long / Group savings), a live installment calculator,
  the security stack, and the partner application intake.
- **Platform service fees** — store/plan commissions and a flat sanad
  issuance fee accrue in Pi on settlement and are collected through
  settlement invoices (`/api/platform/*`, owner-only revenue view).
  Charity stays at 0%.

## Receipt-Backed Security (ضمان الإيصالات)

Layered, honest security instead of promises: trust-derived documentation
limits (new 3/50 Pi → settled 10/500 → trusted 25/5000, enforced at issuance
and acceptance), 20% Pi collateral bonds above 100 Pi and always for
study/vehicle purposes, mandatory guarantors above 500 Pi, 15% merchant
holdback on installment plans released at completion, graduated facility
tranches that unlock only by settlement, an instant freeze on overdue
promises, and a recorded reminder → guarantor → collateral → arbitration
ladder. No custodial wallet: balances stay in Pi Wallet; commitments shown
are documentary. `docs/INVENTION-DISCLOSURE.md` records the mechanism
(prior art included, draft claims for counsel — not a granted patent) and
`docs/FINANCING-RISK.md` + `docs/FINANCING-LAUNCH-GATES.md` record the risk
checklist and the gates that must pass before any platform-funded credit —
which still requires a licensed partner, capital and reserves.

## Phases 2–3 readiness (this release)

- **Closed pilot**: partner applications with owner-managed status
  (received → invited → active → suspended), a pilot enrollment gate for
  installment plans (`PI_PILOT_MODE=1`), and owner pilot metrics (overdue
  rate, on-time repayments, reserve allocation from settled fees).
- **Facility eligibility (indicative only)**: evidence-based limits and
  required collateral/guarantor per purpose — explicitly not a credit
  approval, and no funds are disbursed by CoreGuard.
- **Graduated facilities**: study/vehicle/purchase tranches that unlock
  one-by-one as settled receipts arrive (`TRANCHE_LOCKED` guard).

## Platform & migration

- Frontend migrated from vanilla to **React 19 + TypeScript + Vite**
  (multi-page build, `target: es2019` for the Pi Browser WebView); every
  legacy URL preserved; the Pi SDK remains a classic script loaded before
  the bundles. Rebuild any frontend change with `npm run build:web`.
- Official brand identity everywhere: the real CoreGuard shield, favicon
  set, app/PWA icons, Open Graph cards, manifest, and a `/brand.html`
  asset page (shield size ramp 16–512, audited color system, downloads).
- Pi Browser fixes: real authentication auto-starts inside Pi Browser /
  Pi Sandbox and shows the verified username; session cookies survive the
  embedded context (`SameSite=None; Secure` over HTTPS) with an explicit
  CSRF origin guard; dropped sessions self-repair at payment time;
  expired payment windows reset cleanly instead of colliding on retry.

## Verification

- 402/402 end-to-end checks (including retranslated Arabic leaves,
  installment math, collateral/guarantor gates, tranche locks, circle
  guarantee covers, pilot gate on a spawned server, and fee settlement).
- `check:p5` 94/94 (i18n coverage, RTL, accessibility, weight budgets —
  now computed from the real TSX sources and chunk graph).
- SDK suite green; every built page executed in a DOM smoke against the
  running server.

## Boundaries (unchanged)

Testnet only. No custody, no internal wallet, no lending by CoreGuard, no
interest imposed by the platform, no guaranteed repayment, no mainnet,
partnership, funding, prize or endorsement claims. Sanads and
acknowledgments are evidence — paired with collateral, guarantors, limits
and holdbacks, they reduce loss; they do not remove it.
