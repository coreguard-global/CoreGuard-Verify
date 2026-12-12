# v0.45.53 — amounts now carry the OFFICIAL Pi Network logo artwork

Owner feedback (correct): the hand-drawn π-disc from v0.45.51 "has
nothing to do with anything" — it was our invention, not Pi's mark.

Fix: `PiCoin` (rendered beside every Pi amount — invoice cards,
totals, dashboard figures) now uses the **official Pi Network logo
artwork** — π inside the circle + "Pi Network" wordmark — retrieved
from minepi.com itself (500×116 PNG, sha256
`682ad045…03c1`), stored locally at
`web/public/assets/brand/pi-network-official.png` so the app never
depends on an external CDN at runtime. Attribution and trademark
notice added to `NOTICE` (Pi/Pi Network marks are trademarks of the
Pi Community Company; shown only to denote Pi-denominated amounts,
no affiliation implied). The hand-drawn `pi-amount-mark.svg` is
retired from amounts (file retained unused); our gold G-coin stays
brand-art-only via `BrandCoin`. The verify guard now requires the
`PiCoin` block to reference the official asset and forbids both
`coin-g` and the retired drawn mark.

Sized by height (wide artwork reads cleanly at amount scale);
`.pi-coin-official` removes the disc shadow/radius that suited the
square marks. Visual only — no amounts or flows changed.
Verification: `verify` 657/657 · `check:p5` 274/274 · `smoke`
156/156.
