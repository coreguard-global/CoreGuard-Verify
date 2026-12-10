# v0.45.31 — BNPL card visible at the top of the README; self-versioning widget

## What's new

- **README card preview**: the embeddable BNPL card now appears as a
  rendered preview (`docs/assets/bnpl-card.svg`) directly under the intro
  — shield, CoreGuard wordmark, "Pay with Pi through CoreGuard", the
  BNPL line in English and Arabic, plan summary, and CTA — so the
  product is visible before any scrolling, with a link to the live demo.
- **Self-versioning widget**: `web/public/sdk/cg-bnpl-widget.js` declares
  `WIDGET_VERSION` (`1.1.0`, also exposed as `CoreGuardBNPL.version`).
  Hosts load the widget from our URL, so improvements and fixes reach
  every embedding app/site on its next page load automatically; hosts
  that pin `?v=` freeze their own copy at their own risk (documented in
  the widget header).
- **External PRs updated**: the PiRC3 proposal (PiNetwork/PiRC#416) and
  the reference contract PR (PiNetwork/SmartContracts#19) each received a
  maintainer comment linking the live demo and widget, so reviewers can
  try the exact embed path partners will use.

## Verification

- `npm run verify` — **614/614** checks (+1 card/version guard).
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.
- Widget module imports cleanly and reports version 1.1.0.

## What this release does not claim

The README preview is a static rendering of the widget card; the live,
interactive widget is at `/bnpl.html`. No new routes; OpenAPI unchanged.
