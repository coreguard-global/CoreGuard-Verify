# v0.45.23 — flagship product showcase cards + Buy Now, Pay Later tab

The homepage suite section is rebuilt as large product showcase cards in
the presentation grammar leading BNPL suites use — executed entirely in
CoreGuard identity (no third-party assets, copy, or trademarks):

- **Brand band per product**: rotating brand gradients (ember orange /
  graphite), an oversized shield watermark, the product wordmark large
  (Latin in English mode, Arabic script in Arabic mode), and a status
  pill (BUILT / PARTNER / ROADMAP) matching `docs/PI-ECOSYSTEM.md` exactly.
- **Body**: the existing bilingually-translated tagline and an Explore
  link into the working surface.
- **Motion**: cards lift and glow on hover (suppressed under
  `prefers-reduced-motion`); this upgrade applies app-wide —
  the base `.card` style gained the same hover lift/glow, so cards on
  every page share the richer feel.

## Buy Now, Pay Later, front and center

- Header gains a **Buy Now, Pay Later** tab (→ `/sanad.html`, the
  documented BNPL surface), translated in Arabic («اشترِ الآن وادفع
  لاحقًا») and rendered from the same NAV_LINKS source as every other tab.
- The financing section on the homepage carries the same phrase as a pill
  («Buy Now, Pay Later · Pi only» / «اشترِ الآن وادفع لاحقًا · بالـPi
  فقط»), so the default English homepage states the offer before any
  scrolling, in whichever language is selected.
- English stays the default language; Arabic coverage remains 100%
  (226/226 prose strings including the new tab/pill phrases).

## Budget note

`scripts/check-p5.mjs` page budget raised 380 → 392 KB with the reason
recorded at the constant: the flagship showcase redesign plus bilingual
suite content. Actual index weight after the redesign: 380.8KB.

## Verification

- `npm run check:p5` — **94/94**.
- `npm run smoke` — **134/134**.
- `npm run verify` — **580/580**, including a guard that the header tab
  and homepage phrase exist.

## What this release does not claim

Layout inspiration is not affiliation: ValU's name, marks, and copy are
theirs; SANAD…DAWRA are ours. Card statuses match the parity map
(ROADMAP/PARTNER rows stay roadmap/partner rows). No new routes.
