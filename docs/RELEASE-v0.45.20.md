# v0.45.20 — English mode is English-only: Arabic source strings moved to the dictionary

Reported from real mobile screenshots: with English selected, several
headings still rendered Arabic. Root cause: those strings were authored
in Arabic directly in the JSX sources, and the i18n overlay only
translates English → locale — an Arabic source string can never become
English at runtime.

## Fix

Every Arabic source string in pages/components is now English source with
its Arabic translation in the dictionary, so each mode renders purely in
its own language:

- **Hero headline** is now an English rich block
  (`data-i18n-html="home.hero.title"`); the Arabic rich entry carries the
  original slogan verbatim for Arabic mode.
- **"Real value is sustainable daily use, not price"** heading (home CTA,
  developers hero, partner card) — English source, one shared Arabic entry.
- **Suite wordmarks** on the homepage cards render conditionally from the
  subscribed language state: Latin name in English mode, Arabic script in
  Arabic mode — never both, never the wrong one.
- Pay-page expiry toast, sanad acknowledgment heading, circle eyebrow and
  placeholder — English sources with Arabic dictionary entries.

Measured, not eyeballed: homepage prose 68/68, pay page 23/23, developers
48/48, **overall 225/225 (100%)**, and the built English entry bundle
contains no Arabic hero text (Arabic lives only in the shared dictionary
chunk, applied solely in Arabic mode).

## Verification

- `npm run check:p5` — **94/94** (weight 374.3KB of 380KB).
- `npm run smoke` — **134/134**.
- `npm run verify` — **577/577**, including the suite/menu guards.

## What this release does not claim

Other locales (fr/es/pt/id/hi) still degrade uncovered strings to English
by design; brand wordmarks (SANAD, DAWRA, …) are Latin in every locale and
Arabic-script only in Arabic mode, by the conditional render above.
