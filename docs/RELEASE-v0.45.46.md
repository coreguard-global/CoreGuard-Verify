# v0.45.46 — Ecosystem listing category decided: Finance (+ form guidance)

From the live console dropdown (screenshots 2026-12-12: Commerce,
Games, Social, Education, Health & Fitness, Travel, Utilities, NFT,
Career, Entertainment, **Finance**, Lifestyle, Music, Productivity,
Sports), the listing category is **Finance**:

- The product is installment credit / BNPL settlement in Pi
  (subtitle promise: "Buy Now, Pay Later — in Pi").
- Commerce undersells (no storefront browsing — financing happens
  inside checkout flows); Utilities undersells (receipts are
  infrastructure, but the flagship is credit); NFT is a 2027
  roadmap surface, not today's product.

`docs/DEVELOPERS-LISTING.md` now also records the remaining form
decisions: Languages English + Arabic (full Arabic UI, p5 274/274),
intro image ≥400x400 (512 shield), previews ≥750x1500 (bnpl-page /
bnpl-mobile renders, ≤1MB), Developer Public Name `CoreGuard
Global`, PiOS-compatible true with PiOS#374 link, bump Version off
the stale `0.36.0` to the current release line, and both
confirmations honestly tickable — Pi-exclusive transactions
(CoreGuard settles in Pi only; merchant fiat preference is an
off-platform licensed-partner instruction) and Pi SDK-exclusive
authentication (no other login methods). Docs-only change.
