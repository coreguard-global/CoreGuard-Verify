# Pi BNPL collar — Buy Now, Pay Later in Pi, without anyone eating the volatility

**Status:** engine built and exercised (`server/pi-bnpl.mjs`,
`POST /api/bnpl/quote`). Indicative plans only: disbursement is by a
licensed lending partner; every installment itself settles in Pi only.

## The problem this solves

Pi is volatile. A $100 item is 100 Pi at $1/Pi, 2,000 Pi at $0.05, or 10 Pi
at $10. Any BNPL design must answer, in advance and in writing:

- the **buyer** pays installments — in Pi, so a price crash can multiply
  their Pi obligation many-fold;
- the **merchant** expects $100 of value — a Pi-fixed plan can deliver
  $6.25 of value after a crash;
- the **intermediary/platform** collects a fee — on a plan whose economics
  just inverted.

Fixing the Pi amount sacrifices the merchant. Fixing the fiat value
sacrifices the buyer. Pretending nobody sacrifices anything sacrifices the
platform silently until it breaks. The collar instead **allocates** the
variance explicitly, zone by zone:

## The mechanism

The obligation is denominated in **value** (USD-equivalent micro-units),
anchored at a recorded origination reference price `P0`, repaid in N equal
value tranches. Each settlement computes the Pi due at the *effective*
price — the spot price clamped to the collar band `[P0·(1−band),
P0·(1+band)]`, default band 20%:

| zone | buyer pays (Pi) | merchant receives (value) | reserve moves |
| --- | --- | --- | --- |
| Inside band | floats: `ceil(value / spot)` | full tranche value | untouched |
| Crash below floor | **capped** at `value / floorPrice` — the maximum Pi known at signing | topped up to `(1−band)` of value from reserve | pays the shortfall; residue beyond reserve is **reported** as residual exposure |
| Moon above cap | **capped benefit** at `value / capPrice` | full tranche value (never the windfall) | collects the surplus spot value — countercyclical funding |

Worked tranche ($100 value, P0 = $1, band 20%):

- $1.00 spot → buyer 100 Pi, merchant $100, reserve untouched.
- $0.90 spot → buyer 111.1111112 Pi, merchant $100, reserve untouched.
- $0.05 spot → buyer capped at 125 Pi (their signing-day maximum),
  merchant receives $6.25 spot + $73.75 reserve top-up = **$80 floor honored**.
- $10 spot → buyer 83.3333334 Pi, merchant receives exactly $100, and the
  $733.33 surplus value flows into the reserve to fund future crashes.

## Funding and the circuit breaker

- Merchant discount (default 250 bps of value) splits: 30% to the
  Volatility Reserve, 70% platform net. Moon surpluses credit the reserve
  in value terms; crash top-ups draw it down.
- `evaluateOrigination` gates new plans on reserve ratio vs. open value:
  ≥10% HEALTHY, 5–10% THIN (accept, flagged), <5% **PAUSED** — the system
  stops writing new exposure into a crash instead of compounding it.

## Who this is for

Any seller of products or services — Pi-native apps, Web2/Web3 apps,
malls, merchants, companies, entities — that accepts Pi settlement on this
platform: they are paid full value at origination (by the lending partner,
through Pi rails), pay a known discount, and gain a repayment stream whose
volatility is contractually shared instead of dumped on them. Buyers know
their worst-case Pi obligation on day one, in writing, from the plan
itself (`maxPiAtFloor` per tranche). The platform earns its fee and a
reserve that grows precisely when times are good.

## The honest bound (stated on the product, not buried)

No fee-funded reserve can insure a systemic near-total collapse of the
settlement asset across the whole book. The collar bounds and prices
volatility for survivable moves, mutualizes the tails through the reserve
in ordinary stresses, reports residual exposure to the micro-unit when the
reserve is exhausted, and pauses origination before the tail can grow.
Anyone promising more than that is not describing a financial product.

## Embeddable widget + my installments

Any partner — mall, merchant, Web2/Web3 app, company, factory — embeds
the branded payment-method card with one snippet:

```html
<script type="module">
  import { mountBnpl } from 'https://coreguard-verify.vercel.app/sdk/cg-bnpl-widget.js';
  mountBnpl({ element: '#bnpl-slot', amountUsd: '100', referencePriceUsd: '1', tranches: 4 });
</script>
<div id="bnpl-slot"></div>
```

The card carries the shield, wordmark, "Pay with Pi through CoreGuard"
and "Buy Now, Pay Later · installments in Pi only" — in English by
default, in Arabic automatically when the host page is Arabic. It
computes the same collar plan locally as a preview (identical math to
`planBnpl`); the binding plan is issued server-side when the customer
continues into CoreGuard and signs in with Pi through the official SDK.
The widget never collects keys or payments. The full integration guide is this section plus the widget file header.

Pioneers track their own schedule at `GET /api/bnpl/mine`: every facility
tranche and sanad installment unified, sorted by due date, with paid
count, outstanding total (exact stroop sum), and next due date —
server-derived from settled records, session-gated.

## Checkout flow: choose anywhere, confirm inside CoreGuard

The embeddable widget (`/sdk/cg-bnpl-widget.js`) computes the same collar
plan locally as a preview and deep-links the customer's choices into the
CoreGuard app (`?bnpl=1&amountUsd=…&tranches=…&referencePriceUsd=…`).
Inside Pi Browser, the Pioneer signs in with the official Pi SDK (the
native Pi consent dialog, never a lookalike), the server re-issues the
binding plan from `/api/bnpl/quote`, and confirming creates the facility
record — every step sealed in receipts. The binding limit rationale is
returned on every quote as `creditLine` (tier, limit, fee, intercept,
reasons), derived from settled evidence via the shield profile: limits
grow with settled history, freeze on overdue obligations, and are shaped
by guarantor coverage — so why a given Pioneer has the limit they have is
always explainable.

## My installments, grouped

`GET /api/bnpl/mine` returns the caller's schedule grouped by source plan
(each facility/sanad on its own: count, outstanding, next due) plus the
flat list and totals. A Pioneer paying many places sees each plan
separately and its exact remaining balance.

## Owner administration

`GET /api/admin/overview` and the `/admin.html` tab exist for exactly one
Pi username — the configured owner (`CG_ADMIN_USERNAME`, default
`eslamheshamX`) — verified server-side from the Pi session, never from a
client claim. It reports known Pioneers (distinct usernames across
settled evidence and promises), installment plan count and total value,
total outstanding, and per-person outstanding balances so settlements
with partners can be reconciled person by person. Everyone else gets a
flat 403 with no metrics attached; the tab itself is hidden unless the
session username matches. The default exposure doctrine still applies:
overdue obligations freeze new terms via the shield, UNKNOWN evidence
never becomes a default claim, and coverage order (retained → guarantor →
lock) is what absorbs misses — the owner is never the silent payer of
last resort by design of the earlier layers.

## Reference-price authority

The collar is only as honest as its reference price. When the deployment
sets `PI_BNPL_REFERENCE_PRICE_USD` (its own trusted feed), that value
overrides any client-supplied price at quote time
(`resolveReferencePrice`) — neither buyer nor merchant can move the bands
by naming their own price. Without the env (sandbox/demo), the caller's
declared price is used and recorded verbatim in the issued plan.

## Live reference price + widget auto-registration

The reference price comes from the multi-source median of public
tickers (OKX/MEXC/Gate PI/USDT + Kraken's official PI/USD;
`GET /api/bnpl/price`, 30s cache, stale-labelled fallback,
`502 PRICE_UNAVAILABLE` fail-closed) when the caller supplies none;
the deployment env still overrides everything. Quote responses label
the source (`SERVER_ENV` / `MULTI_SOURCE_LIVE` /
`MULTI_SOURCE_STALE` / `<SOURCE>_LIVE` / `<SOURCE>_CACHE_STALE` /
`CLIENT_DECLARED`, with `sourcesUsed`) so nobody mistakes a declared
price for a market one.
The widget fetches the same endpoint when no price is passed, and on
failure renders an honest unavailable state instead of invented numbers.

Mounting the widget also beacons the host partner's identity (name,
URL/origin, merchant id, logo, brand color) to
`POST /api/partners/widget/register`; the server dedupes by
merchant/origin and stamps first/last seen. `GET /api/partners/wall`
feeds the partner page, which renders registered partners above the
founding-category cards. Registrations are self-declared
(`verified: false`) until a partner application is approved — instant
visibility without inventing vetting.

Facility creation also records the borrower's verified wallet
(`payerWallet`, from the Pi session) beside the schedule as repayment
evidence. It is a record for reconciliation, not custody: each
installment is still a Pioneer-approved Pi payment.

## Smart-contract rail: interim subscription rail now, dedicated escrow next

Two rails, one math:

- **Interim (today): the Pi Subscription service.** Installments can ride
  the existing Pi subscription contract model that PiRC2/PiNetwork
  SmartContracts already ships: the buyer pre-approves a token allowance
  once (via the official SDK's subscription service), and per-tranche
  pulls execute against it on schedule. Cancellation/revocation is
  possible in that model — which is precisely why it is interim: our
  evidence layer records every outcome (settled, grace, evidenced
  default), the shield freezes further credit on overdue balances, and
  the passport carries the record everywhere.
- **Dedicated (this repo): `contracts/pi-bnpl-escrow`** — a Soroban
  contract implementing the identical collar settlement on-chain:
  value-denominated plans, band-clamped effective pricing, merchant
  floor top-ups from a reserve address, moon surpluses credited to that
  reserve, drift-free scheduling, evidenced default past grace, batch
  processing with failure isolation. 8/8 unit tests pass; WASM builds
  at 38,420 bytes. Companion proposals are in review:
  PiRC3 specification (PiNetwork/PiRC#416) and the reference contract
  PR (PiNetwork/SmartContracts#19).

The dedicated contract does not magic away the last tail risk (allowance
revocation, reserve exhaustion in a systemic collapse) — it makes both
*legible on-chain* instead of silent, which is what makes the interim
rail safe to operate in the open.

## Live demo page

`/bnpl.html` is the judges' surface: the actual embeddable widget
mounted with the live multi-source median reference price (amount/tranche controls
recompute the preview instantly), the worked collar example in both
languages, and the three-step flow (pick at checkout → confirm inside
CoreGuard after official Pi sign-in → pay month by month, grouped in
one schedule). The header's Buy Now, Pay Later tab opens it.

## Reference price: median of independent venues

A single feed is a single point of manipulation and failure, so the
default resolution is a **median of independent public tickers** —
OKX, MEXC and Gate.io PI/USDT spot, plus **Kraken's official PI/USD
pair** (`api.kraken.com/0/public/Ticker?pair=PIUSD`, last-trade `c[0]`;
Kraken pads prices to 9 decimals, truncated to micro precision, and
any non-empty Kraken `error` array is a hard rejection) — fetched in
parallel, strictly validated, with sources deviating more than 5%
from the median discarded and the median recomputed over survivors
(30-second cache; a warm cache is served labelled stale on upstream
failure; a cold failure is an explicit `502 PRICE_UNAVAILABLE`, never
an invented number). Kraken quotes USD directly while the other three
venues quote USDT; both are treated as the USD reference and the 5%
outlier band absorbs any USDT/USD peg difference. Availability of any
two venues still yields a price; price manipulation on any one venue
— Kraken included — is rejected by construction (verified in tests:
a deviating Kraken print at 2× the pack is excluded from
`sourcesUsed` and cannot move the median alone). The deployment env
(`PI_BNPL_REFERENCE_PRICE_USD`) still overrides everything when
configured, and every quote labels its source (`SERVER_ENV` /
`MULTI_SOURCE_LIVE` / `MULTI_SOURCE_STALE` / `<SOURCE>_LIVE` /
`<SOURCE>_CACHE_STALE` / `CLIENT_DECLARED`) with `sourcesUsed` where
applicable.

## Reserve funding lifecycle (automatic)

- **At origination**, a BNPL facility created with `bnplValueUsd`
  automatically credits the Volatility Reserve with its contribution
  (`reserveContributionFor`: default 30% of the 250 bps fee = 0.75% of
  financed value) — recorded server-side, visible in every quote's
  `origination.reserveUsd`.
- **Open exposure is computed, not stored**: the circuit breaker reads
  a live sum over pending BNPL facilities, so ratios can never drift
  from reality through forgotten bookkeeping.
- Moon surpluses credit the reserve at settlement (see collar math);
  crash top-ups draw it down, bounded by balance.

## Where the money comes from (no hidden interest)

Three disclosed streams, all visible in quote responses:

1. **Merchant discount (origination fee, default 250 bps of value)** —
   split 30% to the Volatility Reserve, 70% platform net. The buyer
   owes the *value* tranches; the engine charges no compounding
   interest markup on the buyer side.
2. **Partner settlement fees** — volume-tiered on settled Pi volume
   (`docs/PI-ECOSYSTEM.md`): 250 → 180 → 120 bps base, loyalty floor
   80 bps.
3. **Consumer cashback** — funded from the same fee pools by tier
   (50 → 200+ bps), which is what pulls demand toward Pi-accepting
   sellers.

Seller gets paid full tranche value at origination (via the licensed
lending partner); buyer Pi exposure is capped at signing; the platform
earns disclosed fees; the reserve mutualizes the tail. Nobody's profit
depends on anybody else's loss going unreported.

## Verification

- `npm run verify` — BNPL collar section: plan schedule and fee split,
  same-price/crash/moon/inside-band settlements with exact stroop math,
  thin-reserve residual reporting, origination circuit-breaker states,
  refusal of invalid inputs, HTTP quote gates (401/422/200).
- `POST /api/bnpl/quote` — session-gated; optional `priceNowUsd` previews
  the first tranche's settlement against the current reserve.
