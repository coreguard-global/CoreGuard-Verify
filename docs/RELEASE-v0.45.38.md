# v0.45.38 — Cube Energy max supply corrected to 200,100,000 CUBE (owner-confirmed)

Owner-confirmed correction, applied before any issuance (no token
exists yet, so the change is free): the fixed max supply is
**200,100,000 CUBE**, not 200,000,000. Allocation amounts now read
50,000,000 (early merchants/malls/apps) + 40,000,000 (liquidity) +
30,000,000 (customer rewards) + 30,000,000 (reserve/collateral) +
30,000,000 (team vesting) + **20,100,000** (ecosystem partnerships &
grants, including the 100,000 founding allocation) = **200,100,000**.
Percentages in summaries are rounded; amounts govern (stated in the
doc). Roadmap page, Arabic dictionary keys, status doc, and the
roadmap guard assertion updated to match. CG Points unchanged.

No other behavior changes. Verification: `npm run verify` 644/644,
`check:p5` 274/274, `smoke` 156/156. `VERIFIED != SAFE`; token launch
remains a gated H2 2027 roadmap target.
