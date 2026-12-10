# v0.45.25 — embeddable BNPL widget, founding partners wall, my-installments endpoint

The flagship product — Buy Now, Pay Later in Pi only — gets its
distribution surfaces:

## Embeddable widget (`/sdk/cg-bnpl-widget.js`)

Any mall, merchant, Web2/Web3 app, company or factory embeds one branded
payment-method card with a single mount call:

```html
<script type="module">
  import { mountBnpl } from 'https://coreguard-verify.vercel.app/sdk/cg-bnpl-widget.js';
  mountBnpl({ element: '#bnpl-slot', amountUsd: '100', referencePriceUsd: '1', tranches: 4 });
</script>
<div id="bnpl-slot"></div>
```

The card carries the shield, wordmark, "Pay with Pi through CoreGuard"
and "Buy Now, Pay Later · installments in Pi only" — English by default,
Arabic automatically when the host page is Arabic (shadow-DOM isolated
styles, so host CSS can't break it). It computes the identical collar
plan locally as a preview (asserted equal to the server plan in tests);
the binding plan is issued server-side when the customer continues into
CoreGuard and signs in with Pi through the official SDK. The widget
never collects keys, passwords, or payments.

## My installments (`GET /api/bnpl/mine`)

The Pioneer sees exactly what they owe: every facility tranche and sanad
installment unified, sorted by due date, with paid count, outstanding
total (exact stroop sum), and next due date — derived server-side from
settled records, session-gated.

## Founding partners wall

The partner page now presents the wall by category — malls & retail,
electronics, fashion & beauty, travel, clinics & education, factories &
wholesale, Web2/Web3 apps, global & local brands — under the honest rule
printed on the page: founding partners are published here as they join,
with real offers/cashback/discounts; no fake logos, no paid placements.
Settlements to partners always leave in Pi; conversion afterwards is
their private off-platform choice.

## Homepage BNPL flagship card

The financing section gains a wide BNPL showcase card explaining the
partner offer end-to-end (any seller on Pi or beyond it; customer pays
Pi tranches; seller paid at origination via licensed partner; volatility
shared by the collar reserve), in both languages.

## Verification

- `npm run verify` — **596/596** checks (+4 widget/mine/wall checks;
  widget preview math asserted identical to the server plan).
- `npm run check:p5` — **94/94** (coverage 229/229; index 384.0KB of the
  392KB budget).
- `npm run smoke` — **134/134**.

## What this release does not claim

The widget is a quote/preview surface, not a checkout: binding plans and
disbursement happen in CoreGuard with a licensed lending partner.
Founding-partner slots are open — no partner logos are displayed because
none are signed yet; that honesty is printed on the wall itself.
