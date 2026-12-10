# v0.45.30 — live BNPL demo page with the real embeddable widget

`/bnpl.html` is the judges' surface for the flagship product: the actual
merchant widget mounted on our own page, computing the collar plan at
the **live OKX reference price** (amount/tranche controls recompute the
preview instantly), the worked $100-tranche example in both languages,
and the three-step flow (pick at checkout → confirm inside CoreGuard
after official Pi sign-in → pay month by month, grouped in one schedule).

The header's Buy Now, Pay Later tab now opens this demo page.

Implementation notes: the widget loads as a classic module script (the
same way any partner host integrates it) rather than a bundler import,
so the demo exercises exactly the embed path partners use — including
the live-price fetch and its honest unavailable state.

## Verification

- `npm run verify` — **613/613** checks (+1 demo-page guard).
- `npm run check:p5` — **94/94** (coverage 229/229; index weight
  387.5KB of the raised 392KB budget).
- `npm run smoke` — **134/134**.

## What this release does not claim

The demo computes previews; binding plans are issued server-side after
official Pi sign-in (v0.45.24–26). No disbursement by CoreGuard, no
signed partners displayed, no 100% repayment guarantee.
