# v0.45.18 — modern language menu, Arabic coverage completed to 100%

## Language switcher, rebuilt

The seven loose buttons in the header are gone. In their place: a single
globe button showing the current language's native name, opening a glass
panel (brand glow shadow, blur, animated caret) listing every supported
language by its native name — English, العربية (badged RTL), Français,
Español, Português, Bahasa Indonesia, हिन्दी — with a check on the active
one. Outside-click and Escape close it; `aria-haspopup`/`aria-expanded`/
`role=listbox`/`aria-selected` keep it fully keyboard- and screen-reader
accessible. English remains the default (`stored || 'en'`), stored per
browser as before; picking a language reloads into it through the existing
runtime.

## Arabic coverage: 99% → 100%

The last three untranslated prose strings are now translated:

- the partner-settlement paragraph on the homepage (its dictionary key
  used a curly apostrophe where the gate decodes `&rsquo;` to ASCII — a
  key-mismatch bug, fixed);
- "Sign in with Pi (browser)" (pay page);
- "Sanctions attestation" (developers page).

Measured by the P5 gate, not eyeballed: homepage prose 67/67, pay page
23/23, developers 47/47, **overall 223/223 (100%)**. Other locales keep
the designed degrade-to-English behaviour for strings they don't cover.

## Verification

- `npm run check:p5` — **94/94** (page weight 374.2KB of the 380KB budget
  after the menu styles).
- `npm run smoke` — **134/134**.
- `npm run verify` — **577/577**, including a new guard that the switcher
  is a menu listing every language by native name.

## What this release does not claim

Non-Arabic locales remain partial by design (missing strings degrade to
English, never blank). No new routes; OpenAPI unchanged.
