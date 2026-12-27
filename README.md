<p align="center">
  <img src="public/assets/brand/shield-256.png" alt="CoreGuard shield" width="96">
</p>

<h1 align="center">CoreGuard — Buy Now, Pay Later in Pi</h1>

<p align="center"><strong>One checkout. More places to shop. Every step sealed in a receipt anyone can verify.</strong></p>

<p align="center">
  <a href="https://coreguard-verify.vercel.app/bnpl.html">Live demo</a> ·
  <a href="docs/PI-BNPL.md">BNPL brief</a> ·
  <a href="contracts/pi-bnpl-escrow">Escrow contract</a> ·
  <a href="docs/HACKATHON.md">Pi Next demo</a> ·
  <a href="llms.txt"><strong>llms.txt</strong></a> ·
  <a href="https://coreguard-verify.vercel.app/integrate.html">Integrate</a> ·
  <a href="https://www.linkedin.com/company/coreguard-global">CoreGuard Global on LinkedIn</a> ·
  <a href="https://github.com/coreguard-global">GitHub organization</a>
</p>

<p align="center">
  <img src="docs/assets/bnpl-hero.png" alt="CoreGuard BNPL — Buy now. Pay later. In Pi. One checkout for malls, merchants, apps and factories." width="100%">
</p>

<p align="center">
  <img src="docs/assets/bnpl-hero-wide.png" alt="CoreGuard BNPL wide banner — Cube Energy, the energy of everyday life, more than a token, a complete ecosystem on Pi Network." width="100%">

<p align="center">
  <a href="docs/BNPL-CARD.md"><img src="docs/assets/bnpl-card.svg" alt="The actual CoreGuard BNPL checkout card — Pay with Pi through CoreGuard. Buy Now, Pay Later, installments in Pi only. See the card gallery (EN + AR)." width="100%"></a>
</p>
</p>

<p align="center">
  <img src="docs/assets/bnpl-hero-tall.png" alt="CoreGuard BNPL tall poster — buy now, pay later in Pi, one checkout for malls, merchants, apps and factories." width="38%">
  <img src="docs/assets/cube-energy-poster.png" alt="Cube Energy poster — shopping, malls, apps, automotive and smart home, with the CG token and the NFT marketplace." width="38%">
</p>

<p align="center">
  <img src="docs/assets/coin-g-1024.png" alt="CoreGuard Pi coin mark — a gold coin with three G plates on a cube." width="120">
</p>

## For builders and AI agents — start here

One contract for Pi apps, other chains, Web2 stores, malls, merchants, partners
and AI agents. The machine files are generated from the running server, so they
change with every build.

| file | use it for |
| --- | --- |
| [**llms.txt**](llms.txt) | The short contract: paths, rules, brand and links. Start here. |
| [**llms-full.txt**](llms-full.txt) | Every endpoint, every rule, every code sample. |
| [**Integrate page**](https://coreguard-verify.vercel.app/integrate.html) | The same material in a branded page with copy buttons. |
| [**OpenAPI**](https://coreguard-verify.vercel.app/api/openapi.json) | OpenAPI 3.1, generated from the routes CI checks. |
| [**Examples**](examples/) | Runnable widget, HTTP receipt check and offline verifier. |

Paste this into any coding assistant:

> Read https://coreguard-verify.vercel.app/llms-full.txt. Add CoreGuard BNPL to
> this checkout. Keep my design, set my brand name and colour, do not put a
> secret in the browser, and refuse the order on BLOCK or UNKNOWN.

Regenerate the files with `npm run sync:llms`; CI fails when they are stale.

## The product

CoreGuard BNPL adds installments to any checkout with one snippet. A mall,
merchant, app, company or factory drops in the widget. The buyer pays in Pi
over time. The seller is designed to be paid at origination by a licensed
lending partner; until one is live, plans are indicative. CoreGuard computes,
seals and proves every step.

**Utility, not price.** A $100 purchase becomes four planned Pi payments, a
known worst case, and a repayment record the buyer can carry to the next
lender. A merchant turns a checkout into a relationship without carrying Pi
volatility alone.

| who | what they get |
| --- | --- |
| **Buyer** | A schedule in Pi and a hard cap: the most Pi each tranche can ever cost is shown before signing. |
| **Seller** | Full value at origination through a licensed lending partner, when one is live; normal volatility is shared by the collar reserve. |
| **Partner** | One snippet, white-label colours and logo, English and Arabic, no keys and no custody in the widget. |

## How it works

1. **Pick a plan at checkout.** The widget previews the tranches and the
   floor-price Pi cap for each one.
2. **Confirm inside CoreGuard.** The Pioneer signs in with the official Pi
   SDK; the server issues the binding plan.
3. **Pay in Pi, month by month.** Each installment settles by the collar
   formula. Every plan sits in one schedule, sealed in receipts.

```html
<script type="module">
  import { mountBnpl } from 'https://coreguard-verify.vercel.app/sdk/cg-bnpl-widget.js';
  mountBnpl({ element: '#bnpl-slot', amountUsd: '100', referencePriceUsd: '1', tranches: 4 });
</script>
<div id="bnpl-slot"></div>
```

The widget computes a preview locally. The binding plan is issued
server-side after official Pi sign-in. Installments settle in Pi only.

### White-label the card

Pass `brandName`, `brandColor` and `logoUrl` to `mountBnpl`. The plan math
and the receipts stay the same.

```html
<script type="module">
  import { mountBnpl } from 'https://coreguard-verify.vercel.app/sdk/cg-bnpl-widget.js';
  mountBnpl({
    element: '#bnpl-slot',
    amountUsd: '100',
    referencePriceUsd: '1',
    tranches: 4,
    brandName: 'Souq Pi',
    brandColor: '#7C3AED',
    logoUrl: 'https://souq.example/logo.png',
  });
</script>
<div id="bnpl-slot"></div>
```

- `brandName` — display name, cut to 40 characters.
- `brandColor` — `#rrggbb` accent. The widget derives the light and dark
  shades.
- `logoUrl` — absolute `http(s)` image. Unsafe values fall back to the
  official shield.
- `partnerName` and `primaryColor` work as aliases.

## How repayment is protected

Four barriers, each tied to a sealed record instead of a promise:

| layer | mechanism |
| --- | --- |
| **Complete lock** | No new plan while anything is overdue. The next tranche never opens early. |
| **Revenue intercept** | A fixed share of every verified sale pays the debt first. The rest is released. |
| **Guarantor first loss** | A named guarantor covers the first loss, so the platform is not the silent payer. |
| **Freeze and passport** | Overdue terms freeze. The repayment passport carries the record to every lender, offline. |

<p align="center">
  <img src="docs/assets/bnpl-protection.png" alt="How repayment is protected: complete lock, revenue intercept, guarantor first loss, freeze and passport — with what evasion costs." width="100%">
</p>

**Evasion has no return.** Hide income and the limit stops growing. Skip a
tranche and the next one never opens. Spend the sale first and the waterfall
takes debt service off the top. Start again elsewhere and the passport binds
the history to the same Pi identity.

The collar shares normal volatility. A $100 plan at $1.00: if Pi falls to
$0.05, the buyer pays at most 125 Pi and the reserve tops the seller up to
$80. If Pi rises to $10, the buyer pays 83.33 Pi, the seller still receives
$100, and the surplus funds the next crash.

## For Pioneers and partners — the full path

The plain guide is `/how-it-works.html`. It covers both sides on one page.

### A Pioneer buys in four steps

1. **Activate with Pi.** Sign in through the official Pi SDK in Pi Browser.
   The Pi identity is the account. No separate password, no card.
2. **Pick the item and the plan.** At a partner checkout, choose the number
   of payments. The card shows the total, the fee and the worst-case Pi per
   tranche before signing.
3. **Confirm one plan.** The server issues the binding schedule, not the
   browser. The partner delivers the item or service.
4. **Pay the tranches in Pi.** Each payment settles in Pi and is sealed in a
   receipt. Reminders arrive before the due date.

A late payment freezes the plan, stops new credit and triggers the revenue
intercept. A guarantor covers the first loss. Past the grace window,
contradictory evidence can produce `DEFAULT_EVIDENCED`; missing evidence
stays `UNKNOWN_HOLD`, never a default. The passport carries the record to the
next lender, offline.

### A partner activates in five steps

1. **Apply and verify.** Company, beneficial owner, country and sanctions
   attestation. Merchant and finance partners go through KYB.
2. **Agree terms.** Settlement currency, merchant discount, plan presets,
   refunds and disputes.
3. **Test in sandbox.** Mount the widget, run a quote, a repayment and a
   refusal.
4. **Embed one snippet.** White-label name, colour and logo. No keys and no
   custody in the browser widget.
5. **Go live.** Publish disclosures, support route, refund policy and the
   licensed partner for the country.

### Who pays whom

- **The buyer pays Pi only.** Every installment is denominated and settled in
  Pi.
- **The partner is designed to be paid at origination** by a licensed lending
  partner. The partner does not wait for the buyer and does not carry Pi price
  risk.
- **Settlement through CoreGuard is in Pi only.** Buyer payments, seller
  settlement and reserve support use Pi. USD figures are accounting/display
  references, not fiat settlement. Any external conversion is outside CoreGuard.

No system can promise zero loss. Collateral, revenue intercept, a guarantor
and a reserve make evasion expensive. Origination pauses when the reserve is
thin. Any residual is reported to the micro-unit. The partner is designed to
be paid at origination by the licensed partner; CoreGuard does not lend and
does not hold customer Pi.

> **What we do not guarantee**
>
> - That every borrower repays.
> - A fixed fiat value for Pi.
> - Payment in a systemic collapse.
> - Lending by CoreGuard. A licensed partner disburses.
> - Mainnet, an audit, revenue or partners.
>
> A systemic collapse, a borrower with no assets, or a majority of price
> sources acting together can still leave a loss. We make evasion expensive
> and visible. Evasion has no return. We report any residual to the micro-unit,
> never bury it. Financing is indicative until a licensed partner disburses in
> your country.
>
> **ما لا نضمنه**
>
> - أن يسدد كل مقترض.
> - قيمة نقدية ثابتة لـPi.
> - الدفع عند انهيار شامل.
> - الإقراض من CoreGuard. الشريك المرخّص يصرف.
> - الشبكة الرئيسية أو التدقيق أو الإيراد أو الشركاء.
>
> الانهيار الشامل، أو مقترض بلا أصول، أو أغلبية مصادر السعر تتفق معًا، قد
> تترك خسارة. نجعل الهروب مكلفًا ومرئيًا. الهروب لا مردود له. نبلغ عن أي
> خسارة متبقية بدقة الوحدة الدقيقة، ولا نخفيها. التمويل إرشادي حتى يصرف
> شريك مرخّص في بلدك.

<p align="center">
  <img src="docs/assets/bnpl-page.png" alt="CoreGuard BNPL page — one checkout, more places to shop, live plan preview." width="100%">
</p>

## On-chain rail

`contracts/pi-bnpl-escrow` implements the same collar on Soroban:
value-denominated plans, band-clamped pricing, merchant floor top-ups from a
reserve address, moon surpluses credited to that reserve, drift-free
schedules, evidenced default past grace, and batch processing with failure
isolation. 8/8 unit tests pass; the WASM builds at 38,420 bytes. Companion
specification: PiRC3 (PiNetwork/PiRC#416) and the reference contract
(PiNetwork/SmartContracts#19).

## Verify it yourself — no account needed

A stranger with Node 20+, no account and no CoreGuard server can reproduce
the checks:

```bash
npm run verify            # full end-to-end suite
npm run verify:assurance  # adversarial scenarios + proof backend
node scripts/verify-receipt.mjs receipt.json
```

- Live (testnet): https://coreguard-verify.vercel.app — CI checks it on every push.
- Signed releases: https://github.com/coreguard-global/CoreGuard-Verify/releases/latest
- Every `NOT_BUILT` / `NOT_PROVEN` label, answered: `docs/ASSURANCE-ACCEPTANCE.md`.
- The community critique, answered item by item: `docs/CRITIQUE-RESPONSE.md`.

`VERIFIED != SAFE` and `UNKNOWN != success`. The Pi app is on testnet; mainnet
needs Pi Core Team approval for the incoming multisig wallet.

## The verification engine

Everything above runs on the same CoreGuard engine: authorization before the
wallet opens, fail-closed verdicts, and receipts anyone can replay.

## What the product does

1. A Pioneer signs in with Pi; the server verifies the access token against `GET /v2/me`.
2. The server issues an **authorization intent**: amount from the published price book, payee = app
   wallet, single-use nonce, ten-minute expiry.
3. Approval (`POST /v2/payments/:id/approve`) only happens after an `ALLOW` decision — so a refused
   payment never unlocks the wallet.
4. Completion re-reads the payment from the platform and compares the executed amount, payee and txid
   to the intent. Mismatch ⇒ no completion.
5. Everything is sealed into an **evidence receipt**: ordered steps, SHA-256 chain, an **Ed25519**
   seal anyone can check against the published key, plus an internal HMAC, and a verdict of `ALLOW`,
   `BLOCK` or `UNKNOWN`. `UNKNOWN` never settles.

### Store ownership

A store has exactly one owner, and ownership is **explicit**. A deployment names it with
`PI_MERCHANT_UID`, or an operator runs `node scripts/set-merchant.mjs <uid> [username]` on the server
and restarts — a shell-only step, not an HTTP route. Moving an owned store is its own explicit step,
`node scripts/set-merchant.mjs --handover <uid> [username]`: a plain set refuses an owned store, the
record keeps who it came from, and the old owner loses the ledger and every price write on restart. A
pinned deployment changes `PI_MERCHANT_UID` instead. The first-come `POST /api/merchant/claim` exists
only in the sandbox demo (disabled there with `PI_MERCHANT_CLAIM=off`, and always `409` on a store that
already has an owner, even to that owner): on a live store
it would hand the ledger and the price book to whichever stranger signed in first, so live mode never
accepts a claim. A deployment whose store is unowned therefore has no writable surface until the
operator sets one. Anything that changes what the store charges, or reads its payment ledger, checks
that owner:

- `GET /api/merchant/summary` → `401` without a session, `403` for a signed-in non-owner.
- `POST /api/invoices` and `DELETE /api/invoices/:id` → `401` anonymous, `403` non-owner.
- Reads stay public on purpose: `GET /api/invoices` (the price book) and `GET /api/badge/:id` answer
  without an account, so a PiNet visitor can browse prices and check a store's badge.

### Rate limits

Every API call is counted twice — once per session and once per client IP — in a fixed one-minute
window, and a refused call answers `429` with `Retry-After` **before** its body is read or any handler
runs, so it writes nothing: no receipt, no intent, no ledger entry. Default budgets per minute:

| Bucket | Routes | Per IP | Per session |
|---|---|---|---|
| attack | `POST /api/attack/:id` (one sealed receipt per call) | 40 | 15 |
| money | `/api/intents`, `/api/payments/*`, execution routes under `/api/assurance/*` | 120 | 30 |
| write | `POST /api/invoices`, `DELETE /api/invoices/:id`, `POST /api/merchant/claim` | 40 | 20 |
| session | `POST /api/session` | 30 | — |
| read | everything else | 1200 | — |

`/api/health` is exempt so a load balancer can still probe. This is a coarse flood guard, not a DDoS
defence: a distributed attacker with many IPs needs an upstream limiter as well, and that is stated as
an accepted risk in `docs/CODE-REVIEW.md` rather than implied away.

### Retry and resume

Pi can deliver the same approval twice, and a phone network can duplicate a request. Money mutations
must therefore be idempotent:

- `authorize` and `complete` are keyed on `paymentId`. Repeating one returns the **same decision and
the same sealed receipt** instead of approving twice or judging twice.
- `complete` refuses a payment this server never authorized, and refuses an intent that belongs to
  another Pioneer.
- `POST /api/payments/resume` finishes a payment Pi reports as interrupted (`onIncompletePaymentFound`).
  It never invents an `ALLOW`: if the payment cannot be tied to a server-side intent, the answer is
  `UNKNOWN`.
- The Pi transport retries `GET` calls with backoff and a timeout, and **never** blind-retries
  `approve`/`complete` — after an ambiguous POST it re-reads the payment state instead.

## Surfaces

| Route | Audience | What it proves |
|---|---|---|
| `/` | judge / visitor | positioning, live counters, honest boundaries |
| `/app.html` | Pioneer | pay once, leave with a verifiable receipt |
| `/merchant.html` | merchant | public price book, owner-only payment ledger, refused attempts, embeddable badge |
| `/attack.html` | judge / security | seven attacks, each with the receipt that refused it |
| `/verify.html` | anyone | stateless verification: recompute the chain and seal |
| `/developers.html` | Pi developer | three-line integration, API reference, capability matrix |

## Configuration

| Variable | Meaning |
|---|---|
| `PI_API_KEY` | Pi **Server API Key** — server side only, never in the browser |
| `PI_NETWORK` | `testnet` (default) or `mainnet`; an app is registered for one network only |
| `PI_APP_WALLET` | app wallet that receives U2A payments |
| `PI_MERCHANT_UID` | uid of the account that owns the store — required for a real deployment (or use `scripts/set-merchant.mjs`); the env pin always wins |
| `PI_MERCHANT_CLAIM` | `off` disables the sandbox demo's first-come claim; live mode never accepts one regardless |
| `PI_DATA_DIR` | ledger directory, defaults to `.data/`; a verification run uses a temp dir here |
| `PI_TRUST_PROXY` | `1` trusts the first `X-Forwarded-For` hop for the per-IP limit — set it only behind a proxy you control |
| `PI_RATE_LIMITS` | JSON overrides for the buckets above, e.g. `{"attack":{"ip":20,"session":10}}` |
| `PORT` / `HOST` | bind address, defaults `3000` / `0.0.0.0` |
| `PI_PLATFORM_BASE` | override for the Platform API base, defaults `https://api.minepi.com/v2` |
| `PI_TIMEOUT_MS` / `PI_ATTEMPTS` | Platform call timeout (8s) and attempt count for retryable GETs |
| `PI_VALIDATION_KEY` | domain-ownership key, served at `/validation-key.txt` (PiNet / Pi Sign-in) |
| `PI_APP_DOMAIN` | verified app domain, reported by `/api/pinet` |
| `PI_PINET_SUBDOMAIN` | PiNet subdomain once the Developer Portal issues it |
| `PI_SESSION_SECRET` / `PI_RECEIPT_SECRET` | HMAC secrets (≥32 chars) instead of the generated ones in the ledger |
| `PI_ISSUER_KEY` / `PI_ISSUER_KEY_FILE` | Ed25519 issuer key (base64 PKCS#8 DER or PEM) from a secret store or mounted file |
| `PI_ISSUER_PUBLIC_KEYS` | previous issuer public keys kept for verification during rotation |
| `PI_KMS_PROVIDER` / `PI_KMS_COMMAND` | `command` signs through an external HSM/KMS CLI without exposing the private key; `PI_KMS_PUBLIC_KEY` pins its public key |
| `PI_STORE` | `json` (default, Node 20+), `sqlite` (Node 22+) or `postgres` (needs `pg`; Supabase works) |
| `PI_DATABASE_URL` | Postgres connection string for `PI_STORE=postgres` |
| `PI_PG_SSL` / `PI_PG_POOL` | Postgres SSL mode and pool size |
| `PI_LEASE_TTL_MS` / `PI_LEASE_WAIT_MS` | SQLite leadership lease lifetime and how long a standby waits |
| `PI_ALLOWED_ORIGINS` | extra comma-separated origins trusted for mutating browser requests |
| `PI_PIAR1` | `1` enables the PIAR/1 pre-payment authorization bridge |
| `PI_LOCK` | `0` disables the single-writer data-directory lock (not recommended) |
| `PI_WEBHOOK_DISPATCH_MS` | how often the server retries due webhook deliveries (`1500`); `0` disables the loop |
| `PI_LOG_LEVEL` / `PI_LOG_REQUESTS` | structured log level (`info`) and per-request lines (`1`) |

No secret is committed. `.data/` (the local ledger, evidence file and Ed25519 issuer key) is
git-ignored. The complete configuration, retention, proxy, secret-rotation and observability story is
in `docs/OPERATIONS.md`.

## Verify it yourself

```bash
npm run verify                                   # 681 end-to-end checks, exits non-zero on failure
npm run verify:piar1-binding                     # the PIAR/1 receipt names the real payee, or is refused
npm run verify:p1                                # two isolated tenants, restart persistence, JSON -> SQLite
npm run verify:p3p4                              # mandates, refunds, disputes, webhooks, CSV, KPIs
npm run check:p5                                 # i18n coverage, RTL, accessibility and the page budget
npm run smoke                                    # the seven pages over HTTP, English by default
curl -s localhost:3000/api/receipts | head -c 200
curl -s localhost:3000/api/receipts/rcpt_xxx | node scripts/verify-receipt.mjs   # standalone
```

`scripts/verify-receipt.mjs` imports no CoreGuard code: it rebuilds the chain and checks the Ed25519
seal against `GET /api/issuer-key`, so a receipt can be checked without trusting this server.

### CI

`.github/workflows/verify.yml` runs the same two commands on every push and pull request to `main`,
entirely on the sandbox transport: no `PI_API_KEY`, no Pi Platform calls, no outbound network. It
starts the server, asserts `mode=sandbox`, runs `npm run verify`, then checks the newest sealed
receipt with `scripts/verify-receipt.mjs` and a tampered copy of it that must be rejected. Any
failing check exits non-zero and fails the build. A separate `p5` job runs `npm run check:p5` and
`npm run smoke`.

### Verify a release

Every release on the [releases page](https://github.com/coreguard-global/CoreGuard-Verify/releases)
carries `SHA256SUMS` and a CycloneDX `sbom.json` next to its evidence file, generated by the
`release-assets` workflow for that tag. To check a downloaded copy against the tagged tree:

```bash
node scripts/release-assets.mjs --verify <dir-that-contains-SHA256SUMS-and-sbom.json>
# signed releases (SHA256SUMS.sig + public-key.txt attached):
node scripts/release-assets.mjs --verify <dir> --public-key-hex "$(cat <dir>/public-key.txt)"
```

The `release-verify` workflow re-runs this check against the newest release every day, so drift
between the published assets and the tagged code fails CI instead of going unnoticed. Releases are
currently unsigned (`signatureValid: null`) until a signing key is configured; the checksums still
prove the files match what the release page published.

### Language, direction and weight

The seven public pages are written in English and stay English: `<html lang="en">` is in the file,
`?lang=ar` still serves the English document, and the switch is applied in the browser by
`web/src/lib/i18n.ts`. Arabic lives in one dictionary keyed by the English string, so a missing key
degrades to English instead of breaking the page; blocks that mix prose with `<code>` opt in through
`data-i18n-html`. Choosing a language stores `cg_lang` and reloads, and `?lang=` wins over the stored
value. The same file sets `dir="rtl"` for Arabic, keeps identifiers and receipts LTR, and exposes the
switch as two buttons with `aria-pressed`.

Accessibility is asserted, not assumed: every page has one `h1`, a `<main id="main">` landmark, a
skip link, labelled fields, `alt` text and `rel="noopener"` on external links, and the stylesheet
honours `prefers-reduced-motion` with a visible `:focus-visible` ring. `scripts/check-p5.mjs` reads
the shipped files (translation coverage per page and overall, dictionary quality, RTL rules, a11y
rules, per-page weight budget) and `scripts/smoke.mjs` asks the running server for the same pages, so
a page that gains an untranslated sentence or 20 KB fails CI.

## Boundaries — read these before quoting anything

- `VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != VERIFIED`. Missing evidence is never success.
- **Deployment-specific network.** MAINNET live or TESTNET live is read from
  that deployment’s health response. A network label does not certify regulatory
  approval, credit readiness, an audit or successful movement of funds.
- No Pi protocol-level interception or protection.
- No revenue, customers, partners, audits or funding are claimed anywhere in this repository.
- The badge fails closed: no settled receipts, no badge.

## PIAR/1 authorization layer (`piar1/`)

`piar1/` is a self-contained, dependency-free module that adds the missing
**pre-payment** half of the product: a signed authorization receipt issued before
the Pioneer approves anything, verifiable offline by anyone holding only a pinned
issuer key. It does not read, write or replace the evidence receipts above
(`cg-pi-receipt/1`); the two answer different questions:

| | evidence receipt (`server/receipts.mjs`) | PIAR/1 (`piar1/`) |
| --- | --- | --- |
| when | after the payment flow | before/at authorization |
| proves | what happened, tamper-evidently | this exact intent was authorized by a pinned key |
| verdicts | `ALLOW` / `BLOCK` / `UNKNOWN` | `PASS` / `BLOCK` |
| network needed | verifier fetches the published key | none; key is pinned out of band |
| binds | steps, subject, verdict | payment intent (amount, destination, memo) or exact XDR |

```bash
npm run test:piar1     # 80 node:test cases, zero dependencies
npm run demo:piar1     # deterministic offline PASS/BLOCK walkthrough
npm run claims:piar1   # claim guard for the module's docs
npm run serve:piar1    # offline browser verifier on http://127.0.0.1:8080
```

The module has its own CLI (`piar1/packages/cli`), its own docs
(`piar1/docs/PIAR-1.md`, `STATUS.md`, `MAINNET-GATE.md`) and a live, read-only
testnet read-back (`npm --prefix piar1 run live:testnet`). It never submits a
transaction and never holds funds. Licensing: MIT, with one verify-only Ed25519
file under PiOS; see `piar1/NOTICE`.

## Robot Payment Guard (`robot/`)

`robot/` adds the machine-economy layer on top of PIAR/1: a robot's spending is
pre-authorized by a signed capability token (per-operation and daily ceilings,
allowed destination, expiry, sensor binding), each job gets a PIAR/1
authorization receipt *before* payment, and the measured outcome is sealed in a
completion receipt linked to that authorization. Payment is released only when
both verify — offline, on the robot, with no server in the loop.

```bash
npm run test:robot     # 110 offline tests: task, guard, replay, completion, delegation, sync, anchor, disclosure (attested + Merkle + ZK range + issuer-attested + guard-signed ZK binding + PQ hybrid), MCP stdio + HTTP + SSE, pilot, fuzz
npm run test:pq        # 74 tests: XMSS-SHA2 + XMSS^MT (RFC 8391), ML-KEM (FIPS 203), ML-DSA (FIPS 204) + SLH-DSA (FIPS 205) ACVP vectors, hybrid seal/sign, Python parity, QKD fail-closed probe
npm run test:sdk       # 7 tests: verifyPiTransaction, deterministic replay, fail-closed BLOCK paths
npm run test:attestation # 4 tests: signed attestations over verified receipt sets, fail-closed issuance, offline replay
npm run demo:robot     # one task: authorize -> complete -> audit
```

The OM1 adapter (`robot/packages/adapters/om1.js`) is a register-tool prototype
only — no OpenMind/FABRIC partnership or compatibility is claimed; see
`robot/docs/FABRIC-INTEGRATION.md`. `robot/packages/mcp/server.mjs` exposes the
guard over MCP stdio, and `submissions/om1/coreguard_guard_modes.json5` mounts
it in an OM1 mode. `docs/SUBMISSION.md` is the exact listing runbook for Pi and
OM1, and `submissions/pi-app/` holds the prepared Pi listing.

## Receipt-amount SNARK (`zk/`)

`zk/` is the separate circuit project `docs/ZK-DISCLOSURE.md` used to defer. A
Groth16 circuit proves that the amount a pinned guard bound to a receipt digest
is within a ceiling, without revealing the amount or the salt:

```
public:  receiptDigest[32]  bindingDigest[32]  ceiling
private: amount (stroops)   salt[15]
proof:   SHA256(receiptDigest || amount || salt) = bindingDigest && amount <= ceiling
```

The guard signs the binding (`robot-zk-binding.js`, `RZKB/1`); the verifier
checks that signature, the proof, and that the public signals carry its own
ceiling. The circuit is 30,549 constraints (one SHA-256 block, 65 public
signals), with a committed proof vector re-verified in CI. It is not a full
receipt-SNARK: Ed25519 and the receipt's canonical bytes are not in the circuit,
so the pinned guard still attests the receipt-hash link. Phase 1 is the Hermez
public ptau (blake2b pinned); the circuit-specific phase 2 is a single-party dev
contribution and the whole setup is explicitly `DEV_SETUP_NOT_AUDITED`. The
exact boundary is in `docs/ZK-DISCLOSURE.md`.

```bash
npm --prefix zk ci
npm run test:zk        # compile check + committed proof vector, no ceremony
npm run zk:compile     # 30,549 constraints, 65 public signals
npm run zk:setup       # dev ceremony (slow); zk/build is git-ignored
npm run zk:prove -- --ceiling=500000000
npm run zk:verify -- --binding=zk/vectors/binding.json --ceiling=500000000
```

`PASS` there is about the circuit and the vector, not production readiness.

## Official Pi SDK

The browser SDK is loaded from Pi's own origin (`https://sdk.minepi.com/pi-sdk.js`)
on the app and merchant pages, and `web/src/lib/pi.ts` is the one wrapper that
initializes it, detects Pi Browser, authenticates, and starts payments. Outside
Pi Browser it returns no token, so the app keeps its sandbox lane instead of
throwing. CSP allows exactly those Pi origins. The server transport covers the
official Platform API surface: user verification, approve, complete, cancel,
payment reads, incomplete payments and app-to-user payments.

## Frontend build (React + Vite + TypeScript)

The public pages are a multi-page React 19 + TypeScript app (`web/`), built by
Vite (`target: es2019`, so the bundles stay runnable in the Pi Browser WebView)
into `public/` — the directory the server and Vercel serve. Every legacy URL is
preserved (`/app.html`, `/merchant.html`, …) and the Pi SDK stays a classic
script tag loaded before the bundles. Static product assets that third parties
embed or fetch by URL (`/embed-badge.js`, `/sdk/pi-verify.mjs`,
`/validation-key.txt`, brand icons, the manifest) live in `web/public/` and are
copied verbatim. Rebuild after any `web/` change:

```
npm run build:web   # cleans public/, type-checks, then vite build
```

The committed `public/` output is what deploys; there is no build step at
deploy time. The server remains the source of truth — React renders state the
API returns and can never authorize a payment by itself.

## x402 Pi scheme and FABRIC conformance

`x402/` implements the x402/2 HTTP-402 exchange with a Pi scheme and a
facilitator. The payment payload is a PIAR/1 authorization, not an opaque token
transfer, so the facilitator can check the exact intent, the payee, the amount
(`exact` or `upto`), the window and the pinned issuer before anything settles.

`fabric/` is the conformance layer for the official
[fabric-protocol/fabric](https://github.com/fabric-protocol/fabric) SDK: webhook
HMAC verification, Ed25519 node-recovery messages, the `ApiKey`/`Session` auth
schemes, idempotency headers, canonical error envelopes, MCP JSON-RPC envelopes,
and the offer-to-RobotTask seam. Its vectors were generated by the official SDK,
and `FABRIC_SDK_PATH=<checkout> npm run conformance:fabric` cross-checks live.

```bash
npm run test:x402            # 32 tests + offline demo
npm run demo:x402
npm run test:fabric          # 25 tests
npm run conformance:fabric   # recorded official vectors (+ live if FABRIC_SDK_PATH is set)
```

With `PI_X402=1` the server also speaks it: `GET /api/x402` reports the state,
`GET /api/x402/requirements/:invoiceId` answers `402` with a `PAYMENT-REQUIRED`
challenge priced from the server-side book, and `POST /api/x402/verify` /
`POST /api/x402/settle` verify and settle the payload. Settlement in this server
is **sandbox-only** and labelled: a live Pi transfer path is not configured, so
it answers `501` instead of pretending.



With `PI_PIAR1=1`, the live server issues a PIAR/1 receipt from the exact
server-side intent **before** it asks the platform to approve a payment. If the
receipt cannot be issued, the payment is not approved. The bridge is additive:
`GET /api/piar1` reports its state, `POST /api/piar1/verify` checks a receipt
offline, and `/api/payments/authorize` attaches the receipt as `piar1`. Off by
default, so the existing product behaves exactly as before.

The receipt binds the **actual payee** (`policy.destination` is the intent's
wallet, a Pi StrKey) — it never substitutes a derived or placeholder address. If
`PI_APP_WALLET` is not a valid Pi address, issuance fails with
`PIAR1_DESTINATION_INVALID`, the payment stays `UNKNOWN`, the wallet is never
asked to approve, and the server warns at boot. `npm run verify:piar1-binding`
checks both halves: the payee match and the refusal.

**PIAR/1 v1 is frozen and implemented twice.** `piar1/conformance/v1/FREEZE.md`
is the pinned specification (field sets, canonical bytes, verification order) with
a fingerprint over the spec and every source file that defines it, so any edit
fails `npm run freeze:piar1` until a new version is declared. `--write` is not a
shortcut around that: a drifted tree is refused unless the code itself announces
the new version (`--new-version=PIAR/2` must match `PIAR_VERSION`), the vectors
must already be regenerated, and re-declaring the frozen version is refused. 20 committed vectors
(`5 PASS, 15 BLOCK`) run through the JavaScript module and an independent,
stdlib-only Python verifier (`piar1/conformance/verify_piar1.py`, Ed25519 written
from RFC 8032); `npm run conformance:piar1` requires their results to be identical
as canonical JSON — a decision, a message or a check detail nobody can reproduce
is a failure, not a detail.

Six more vectors cover the failure modes the frozen twenty do not reach: an XDR
receipt checked against a different envelope (`BINDING_MISMATCH`), a signed policy
that cannot hold (`amountMax` zero, `maxTtlSeconds` zero — both
`MALFORMED_RECEIPT`), a memo over Stellar's 28-byte text limit in ASCII and in
multi-byte UTF-8 (`MALFORMED_INPUT`), and one legal 28-byte memo that still passes.
They live in `piar1/conformance/edge-vectors.json`, outside the freeze, because a
test case is not a change to what v1 means; `npm run conformance:piar1` runs both
files, so the two implementations are compared on all 26.

### Merchants, keys and audit (P1)

One deployment can host several merchants. A **tenant** owns a price book, a
receiving wallet and the payments against it; ids are scoped so a second tenant
cannot read, retire or pay the first one's invoices (cross-tenant ids answer
`404`, never `403` with details). The legacy single-tenant ledger becomes the
`tnt_default` tenant on load, and rows written before tenant ids existed are
backfilled into it.

- `GET /api/tenants`, `POST /api/tenants` — create a tenant; the wallet must be a
  Pi address, because every receipt binds it as the payee.
- `?tenant=<slug>` or `X-Tenant` selects the tenant on invoices, receipts,
  summary and audit; merchant routes require the tenant's owner.
- `/api/metrics` reports `tenants.byTenant` counts (payments, paid, invoices).
- `/api/audit?tenant=` is the owner's structured trail: append-only NDJSON
  (`audit.ndjson`), separate from evidence, written for every business event.
- `/api/issuer-key` publishes a derived `kid` (first 16 hex of SHA-256 over the
  raw key) and a `kid` per rotated key; each receipt's `seal.kid` names the key
  that sealed it, so a verifier picks the right key during a rotation.
- Storage: `PI_STORE=sqlite` imports an existing JSON ledger (state and evidence)
  on first start and keeps the old files untouched.

### Money lifecycle: mandates, refunds, disputes (P3/P4)

Every new state machine is judged before money moves, and every refusal returns a
code instead of a silent retry.

- **Agent mandates** (`/api/mandates`): a payer grants one merchant permission to
  charge up to a total cap, a daily cap and an expiry, optionally only for named
  invoices. `POST /api/mandates/:id/charge` checks the mandate *before* the wallet
  is opened; revoked, expired, exhausted, wrong-merchant and out-of-scope charges
  answer `402` with `MANDATE_REVOKED`, `MANDATE_EXPIRED`, `MANDATE_CAP_EXCEEDED`,
  `MANDATE_DAILY_CAP_EXCEEDED`, `MANDATE_TENANT_MISMATCH` or
  `MANDATE_INVOICE_NOT_ALLOWED`. A charge that is refused is never `charged: true`.
- **Refunds** (`/api/refunds`): only against a `PAID` payment of the same tenant,
  cumulative refunds can never exceed what was paid, and a retried request with
  the same `requestKey` returns the same refund. The settlement is sealed into its
  own receipt (`kind: "refund"`), and in the sandbox lane it is labelled
  `SANDBOX_RECORDED` — a refund record is not an on-chain transfer.
- **Disputes** (`/api/disputes`): one open dispute per payment; resolution is
  `UPHELD` or `REFUSED`, sealed, and cannot be reopened.
- **Webhooks** (`/api/webhooks`): per-tenant endpoints, HMAC-SHA256 over
  `${timestamp}.${body}` in `x-coreguard-signature`, at-least-once delivery with
  bounded retries and recorded attempts. A failing delivery never fails a payment.
  The sandbox lane may target loopback; a live deployment requires https and
  refuses private addresses.
- **Exports** (`/api/exports/payments.csv`, `/api/exports/refunds.csv`): RFC 4180
  quoting, spreadsheet-formula defusing, stable headers.
- **KPIs** (`/api/kpi`): gross, refunded, net, refund rate, dispute counts —
  computed from this ledger only, with the basis stated in the response.

## Operations

`docs/OPERATIONS.md` is the operator reference: configuration, evidence
retention and backup, storage backends, reverse-proxy/TLS and CSRF rules,
secret rotation, and structured logs/metrics. Three facts worth repeating here:

- receipts are immutable evidence and are never truncated (NDJSON by default,
  SQLite rows with `PI_STORE=sqlite`);
- with the default JSON backend one server owns one `PI_DATA_DIR`; a second one
  refuses to start instead of silently overwriting the ledger;
- with `PI_STORE=sqlite` a renewable leadership lease gives active/passive
  failover, and every write is fenced against a lost lease.

The issuer key can stay outside the process entirely: `PI_KMS_PROVIDER=command`
signs through an HSM/KMS CLI, and `PI_ISSUER_PUBLIC_KEYS` keeps old receipts
verifiable during rotation.

`docs/RECEIPTS.md` is the decision table for both receipt families and the
`ALLOW`/`BLOCK`/`UNKNOWN` ↔ `PASS`/`BLOCK` mapping.


## Documents

- `docs/REPOSITORY-PROFILE.md` — the GitHub About values (description, website, topics) and the BNPL development timeline, kept in-repo so the public face never drifts from the product.
- `docs/GITHUB-PROGRAMS.md` — labels, organization issue types, the open BNPL program issues (#197–#218) and discussion categories/threads (#219–#226) that carry partner, security, investor and community work in public.
- `docs/ARCHITECTURE-DECISIONS.md` — recorded decisions: lease+locks over CRDT for money state, multi-party ZK ceremony tooling and its production conditions, and advisory-only risk intelligence (no unilateral rescheduling).
- `docs/PI-CAPABILITY-MATRIX.md` — every capability with its literal state.
- `docs/CODE-REVIEW.md` — what was wrong, what was fixed, what is deliberately accepted.
- `docs/RECEIPTS.md` — the two receipt families, their verdicts and the decision table.
- `docs/CG-GUARD.md` — guarded operations: input binding, single execution, output binding, durable log and independent verifier.
- `docs/REPAYMENT-SHIELD.md` — seven-layer anti-evasion financing: revenue-intercept waterfall, evidence-grade default states, portable repayment passport.
- `docs/ASSURED-CIRCLES.md` — collateral-complete جمعيات: position-scaled locks, drip retention, ordered coverage waterfall, evidence-grade member states.
- `docs/BRAND-ECOSYSTEM.md` — the named Pi suite (SANAD · SAKK · SOUQ · HADIA · SALAF · QARD · ZAYN · TARIQ · NAMAA · MIZAN · DAWRA) and the Pi-only partner doctrine.
- `docs/PI-ECOSYSTEM.md` — ValU-grade service parity on Pi rails: Pi-only partner settlement tiers, consumer rebate loop, global rollout waves.
- `docs/UNIFIED-ASSURANCE.md` — `cg-assurance/1`: the five linked elements, the state machine, durable nonces, the Pi adapter, `cg-proof/1` and the twelve adversarial scenarios.
- `docs/PI-INTEGRATION-STATUS.md` — per-capability code/execution status, superseding the stale `NOT_BUILT` labels; lists the external gates that remain.
- `docs/OPERATIONS.md` — configuration, retention, storage backends, proxy, secrets, logs and metrics.
- `docs/OFFICIAL-SURFACES.md` — every Pi / OpenMind / FABRIC / RoboPay / x402 surface with its literal state.
- `docs/LOVABLE-DASHBOARD.md` — the Lovable + Supabase dashboard spec, screens and RLS model.
- `docs/releases/v0.1.0-evidence.json` — the machine-readable evidence behind the v0.1.0 release.
- `docs/DEMO-SCRIPT.md` — the three-minute judge demo, beat by beat, with recovery lines.
- `docs/PI-NET-INTEGRATION.md` — PiNet rules, what is implemented, what is still blocked.
- `docs/THIRD-PARTY-LICENSES.md` — Pi SDK / Platform API terms, PiOS, and dependency licensing.
- `docs/PI-INTEGRATION.md` — developer quickstart and error/state contract.
- `docs/SUBSCRIPTION.md` — CoreGuard Verify Pro: registered terms, pricing decision, and honest gating status.
- `docs/PI-NEXT-*.md`, `docs/PI-INTEGRATION-ARCHITECTURE.md` — the original plan, P0→P6, still the
  source of truth for what comes after the prototype.

## Layout

```
server/    index.mjs (HTTP + routes) · policy.mjs (ALLOW/BLOCK/UNKNOWN) ·
           receipts.mjs (chain + Ed25519/HMAC seal) · pi.mjs (live/sandbox transport) ·
           assurance.mjs + assurance-store.mjs (cg-assurance/1, durable nonces) ·
           pi-adapter.mjs (allowlisted Pi execution) · proof-backend.mjs (cg-proof/1) ·
           store.mjs (mutable bookkeeping) · evidence.mjs (append-only evidence) ·
           storage.mjs (JSON/SQLite + lease) · kms.mjs (key providers) · paths.mjs ·
           lock.mjs (single writer) · log.mjs (structured logs) · piar1.mjs (bridge)
web/       React + TypeScript multi-page frontend (src/pages, src/lib, src/components);
           vite build output lands in public/ (pages, design system, brand assets,
           embed-badge.js, sdk/pi-verify.mjs)
scripts/   verify-all.mjs (681 end-to-end checks) · verify-assurance.mjs (12 adversarial cases) ·
           verify-receipt.mjs · verify-assurance-case.mjs · verify-proof.mjs (standalone verifiers) ·
           verify-postgres.mjs · verify-supabase.mjs · sync-supabase.mjs ·
           set-merchant.mjs (operator-only owner setup and handover)
supabase/  dashboard read model migration with row-level security
piar1/     self-contained PIAR/1 authorization module: core engine, Pi adapters,
           offline verifier, CLI, its own 80-test suite and docs
robot/     Robot Payment Guard: capability tokens, authorization + completion
           receipts chained to PIAR/1, OM1 register-tool prototype + MCP stdio/HTTP server, delegation/sync/anchor/disclosure/zkp, 110 tests
x402/      x402/2 Pi scheme + facilitator + middleware + clients + vectors + batch, 32 tests
fabric/    FABRIC conformance: webhooks, recovery, auth, MCP, offer -> task
           with official-SDK vectors and a live cross-check, 25 tests
zk/        receipt-amount SNARK: Groth16 circuit (30,549 constraints), dev
           ceremony, committed proof vector and its CI check
```
