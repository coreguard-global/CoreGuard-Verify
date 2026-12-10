# v0.45.28 — live OKX reference price, widget auto-registration, partners wall goes live-data

## Live Pi reference price (OKX)

`GET /api/bnpl/price` serves the PI/USDT ticker from OKX's public market
API (`server/pi-price.mjs`): 30-second cache, strict ticker validation,
and honest failure semantics — a fresh price, a cached price, a stderr-
labelled stale cache value, or an explicit `502 PRICE_UNAVAILABLE` when
no value exists (never an invented number).

Quote-time resolution order is now:
1. `PI_BNPL_REFERENCE_PRICE_USD` server env (trusted feed) — overrides all.
2. Live OKX fetch when the caller supplies no price (source labelled
   `OKX_LIVE` / `OKX_CACHE_STALE` in the quote response).
3. Client-declared price (sandbox/demo), labelled `CLIENT_DECLARED`.

The embeddable widget uses the same endpoint when no price is passed, so
partner-site previews track the market instead of a stale constant; on
fetch failure it renders an honest unavailable state instead of numbers.

## Widget auto-registration + live partners wall

Mounting the widget now beacons the host's identity
(`POST /api/partners/widget/register`, sendBeacon, fire-and-forget):
name, URL/origin, merchant id, logo URL, brand color, language. The
server validates and dedupes by merchant/origin, stamps first-seen and
last-seen times, and counts mounts. Entries are **self-declared**
(`verified: false`) until a partner application is approved — recorded
instantly, never presented as vetted.

`GET /api/partners/wall` (public, CORS-open) feeds the partner page:
auto-registered partners render above the founding-category cards with
their own logo/color, name, and public URL. No partner is displayed
before it actually mounts the widget — the wall cannot be faked from
this side.

## Repay wallet recorded at origination

Facility creation now records `payerWallet` from the verified Pi session
(when the wallet_address scope was granted) — the address installments
are expected from, kept beside the schedule for reconciliation. It is
evidence, not custody: Pi payments still require the Pioneer's own
approval per payment in Pi Browser.

## Verification

- `npm run verify` — **610/610** checks (+7: registration dedupe, color
  validation, wall listing, OKX parse/cache/fail-closed, price endpoint).
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.

## What this release does not claim

OKX is a reference source, not a price guarantee — the collar still
bounds and allocates variance; a stale-cache price is labelled stale.
Widget registrations are self-declared until partner approval.
Disbursement remains with licensed lending partners.
