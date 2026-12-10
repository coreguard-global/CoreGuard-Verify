# v0.45.32 — premium widget card redesign with the 3D shield mark; language-pure renders

Reported from partner-side screenshots: the card looked plain, mixed
languages appeared in one render, and the flat placeholder shield did not
match the brand. All three fixed:

## New card design (widget + README preview)

- **Dark premium card**: deep graphite gradient with brand-orange glow
  border/shadow instead of the flat orange block. Header row carries the
  new **shield-mark** (orange shield, graphite core — vector, crisp at
  every size, with a soft glow), the CoreGuard wordmark, and a BNPL pill.
- **One language per render, enforced**: the widget chooses exactly one
  language (explicit opt → host document language → English) and renders
  only that language's strings — no mixed lines. On our own demo page the
  widget now also receives the site's synced language, so switching the
  site language re-renders it immediately in the matching language.
- **README preview rebuilt** to match: dark card, embedded shield mark,
  English-only copy (the previous preview mixed an Arabic line into the
  English rendering, which read as garbled).
- **Splash** now uses the same shield mark on a dark badge, so the brand
  moment matches the card.
- Widget version bumped to **1.2.0**; hosts loading from our URL receive
  the redesign automatically on next page load.

## Verification

- `npm run verify` — **614/614** checks (widget guard now also requires
  the shield-mark asset reference and version 1.2.0).
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134**.
- Built demo bundle contains the shield-mark reference; widget preview
  math unchanged and still asserted equal to the server plan.

## What this release does not claim

The mark is a vector recreation of the brand shield (crisp at every
size), used consistently across widget, splash, and previews. No new
routes; OpenAPI unchanged.
