# v0.45.16 — named Pi suite on the homepage, in English and Arabic

The public site now presents the full product suite under its own brand
names, in both languages through the existing switcher:

**SANAD · SAKK · SOUQ · HADIA · SALAF · QARD · ZAYN · TARIQ · NAMAA ·
MIZAN · DAWRA** — eleven short Arabic-rooted names, transliterated
identically worldwide (the shield/wordmark discipline of
`/brand.html`), each with a one-line promise in English and Arabic:
documented BNPL, partner-issued prepaid Pi card, marketplace cashback,
gift cards with receipt provenance, invoice advances, evidence-priced
loans, collateral-complete luxury, verified-evidence auto financing,
licensed-partner growth products, Pi payroll/settlement, and
collateral-complete circles.

## What's included

- **Homepage suite section** ("One alphabet for every financial moment" /
  «أبجدية واحدة لكل لحظة مالية») with all eleven names and taglines,
  plus the honesty strip (cards/invest via regulated partners, country by
  country; no repayment guarantee).
- **Arabic dictionary** entries for every new sentence (homepage prose
  coverage 66/67, overall 99% — measured by the P5 gate, not eyeballed).
- **`docs/BRAND-ECOSYSTEM.md`** — naming architecture: roots, meanings,
  status per name, voice rules (Latin wordmarks everywhere, verdict
  vocabulary untranslated, Pi-only doctrine), and the explicit
  no-affiliation statement toward ValU-category inspiration.
- **Guard test**: `npm run verify` now fails if any suite name leaves the
  homepage or its Arabic entries leave the dictionary.
- **`public/` rebuilt** and committed with the source (page weight
  365.3KB of the 380KB budget).

## Verification

- `npm run check:p5` — **94/94**.
- `npm run smoke` — **134/134**.
- `npm run verify` — **576/576** (unchanged +1 suite guard).
- Built bundles contain the English source strings and Arabic entries.

## What this release does not claim

No affiliation with ValU; SAKK/NAMAA and long-tenor disbursement require
regulated partners (ROADMAP rows, stated on the page itself); no
unverifiable "first/only" superlatives — the site claims the
*recomputable combination* (collateral-complete math, sealed evidence,
evidence-typed states, Pi-only partner tiers), which anyone can check.
