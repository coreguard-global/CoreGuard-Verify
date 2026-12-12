# v0.45.51 — amounts carry the Pi currency mark (π disc), not our G-coin

Owner screenshot question: the gold G-coin (our CoreGuard coin art)
was rendered beside every Pi amount (invoice cards, totals), reading
as if CoreGuard had its own currency next to Pi. Root cause:
`PiCoin` in `web/src/components/bits.tsx` pointed at
`/assets/brand/coin-g-192.png` (our brand coin) instead of a Pi
currency mark.

Fix:

- New `web/public/assets/brand/pi-amount-mark.svg`: a gold π glyph
  on the purple Pi disc with an orange brand ring — our own
  rendering of the Pi currency symbol, matching the official Pi
  coin's purple/gold language without copying official art.
- `PiCoin` now uses it everywhere amounts render (invoice amounts,
  totals). The G-coin remains available as `BrandCoin` for brand
  art contexts (hero/poster) only — never next to money figures.
- verify-all guard: the `PiCoin` block must reference
  `pi-amount-mark.svg` and must not reference `coin-g`; `BrandCoin`
  must exist. Amounts can never silently regress to our coin.

Verification: `verify` 655/655 · `check:p5` 274/274 · `smoke`
156/156. Visual only — no amounts, math, or flows changed.
