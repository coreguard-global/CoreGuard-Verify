# v0.45.19 — language menu fixes: panel stays on-screen, button always tells the truth

Two defects reported from real mobile screenshots, fixed at the root:

## 1. The panel escaped the viewport in RTL

`inset-inline-end: 0` anchors to the *logical* end — in an RTL document
that is the left edge, so on an Arabic page the panel extended past the
right side of the screen and its language names were cut off. The panel
is now anchored physically (`right: 0`, both directions — it always opens
toward the viewport interior) with a `max-width: calc(100vw - 24px)`
safety bound.

## 2. The button could claim English while the page rendered Arabic

The i18n module boots as `en`; `initI18n()` applies the stored/query
language *after* React mounts. The switcher captured its initial state
before that, so a returning Arabic reader saw an "English" button over an
Arabic page (and the dropdown's checkmark on the wrong language).

Fixes:

- `onLangChange` subscription in `lib/i18n.ts`, notified when the applied
  language is set at boot and when `setLang` runs; the switcher resyncs
  from it (and once on mount), so the button can never disagree with the
  rendered page.
- `setLang` now also sets the module language immediately (so the button
  flips at once) and forces a real `location.reload()` when the target
  URL equals the current one — some browsers treat a same-URL
  `location.href` assignment as a same-document no-op, which could leave
  the previous language's DOM in place.

## Verification

- `npm run check:p5` — **94/94** (coverage still 223/223; weight
  374.5KB of 380KB after the menu CSS).
- `npm run smoke` — **134/134**.
- `npm run verify` — **577/577**, including the language-menu guard.
- Built CSS contains the physical anchoring; bundles contain the resync.

## What this release does not claim

Non-Arabic locales still degrade uncovered strings to English by design.
No new routes; OpenAPI unchanged.
