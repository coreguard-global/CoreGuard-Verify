# v0.45.54 — official Pi lockup fully visible in the widget (uncropped), amounts guard fixed

Owner screenshot: the official Pi Network artwork beside amounts
rendered **cropped** (tight inline slots + the disc-oriented CSS
from the square marks clipped the wide 500×116 lockup).

Fixes:

- **Widget (v1.5.0)**: the embeddable BNPL card now carries a
  dedicated `pimark` row under the subtitle — the full official
  Pi Network lockup (π-in-circle + wordmark) at 20px height,
  width:auto, flex-wrapping, never clipped by the card's
  `overflow:hidden`. Hosts loading from our URL receive it
  automatically (never vendored). EN/AR `sub2` strings added.
- **Site amounts**: `.pi-coin-official` gains `max-width: none`
  (no container may shrink the wide artwork) and amount rows wrap
  instead of clipping; the lockup keeps its natural aspect by
  height. A square 500×500 mount (`pi-amount-mark.svg`, embedding
  the same official PNG) is provided for any future tight slot —
  amounts reserve horizontal space, never crop.
- Guard: widget source must contain the official lockup row +
  `1.5.0`; the existing amounts guard (official asset, no G-coin,
  no drawn mark) unchanged.

Verification: `verify` 658/658 · `check:p5` 274/274 · `smoke`
156/156 · `check:llms` current. Visual only.
