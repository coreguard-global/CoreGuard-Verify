# v0.45.17 — homepage product showcase in the big-card format

The homepage suite section is rebuilt as large product showcase cards —
the presentation pattern leading regional BNPL suites use (visual brand
band, product name in Latin and Arabic script, one-line promise, status,
call to action) — executed entirely in CoreGuard's own identity: shield
colors, our names, our copy, our honesty strip. No ValU assets, text, or
trademark are used; the layout grammar is the inspiration, the brand is ours.

Each of the eleven products (SANAD · SAKK · SOUQ · HADIA · SALAF · QARD ·
ZAYN · TARIQ · NAMAA · MIZAN · DAWRA) gets a gradient brand band with its
wordmark and Arabic name, its existing bilingually-translated tagline, a
status pill (BUILT / PARTNER / ROADMAP — the same literal states as
`docs/PI-ECOSYSTEM.md`), and an Explore link into the working surface.

## Verification

- `npm run check:p5` — **94/94** (homepage prose 66/67, page weight
  371.7KB of the 380KB budget after the showcase).
- `npm run smoke` — **134/134**.
- `npm run verify` — **576/576**, including the suite-names guard.
- Built bundles contain the showcase strings in both languages;
  `public/` rebuilt and committed.

## What this release does not claim

Layout inspiration is not affiliation: ValU's name, marks, and copy are
theirs; SANAD…DAWRA are ours. Statuses on the cards match the parity map
exactly (cards and investment products remain partner/roadmap rows).
