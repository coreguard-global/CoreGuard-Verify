# v0.45.15 — bilingual financing section on the public site

The homepage now explains the financing stack where visitors (and Pi NEXT
judges) land first — in English by default, in Arabic through the existing
language switcher, with every new sentence present in both dictionaries.

## What visitors now see

A "Financing where nobody pays on trust alone" section with three cards:

- **Circles (AssuredCircle)** — worked example: in a five-member circle of
  100 Pi shares, position one locks its remaining 400 Pi of obligations and
  retains 150 Pi of the 500 Pi pot as drip, releasing 350 Pi now; the final
  position locks zero and releases in full. Coverage order for a miss
  (retained → guarantor → lock → reported residue) and the doctrine that
  UNKNOWN evidence never declares a default.
- **Shield** — limits grow only from settled receipts, tranches release
  sequentially, and a fixed share of every verified sale services
  outstanding debt before withdrawal.
- **Partners** — settlement always leaves the platform in Pi; fees step
  250 → 180 → 120 bps with settled Pi volume (80 bps loyalty floor),
  consumer cashback rises 50 → 200+ bps, cadence turns priority at anchor;
  conversion afterwards is the partner's private off-platform choice.

An honesty strip closes the section: no system can guarantee that everyone
pays; collateral-complete design removes the unsecured surface instead;
financing is indicative until a licensed partner disburses.

## Verification

- `npm run check:p5` — **94/94** (homepage prose coverage 52/53, overall
  99%; page weight 360.6KB of the 380KB budget after the section).
- `npm run smoke` — **134/134**.
- `npm run verify` — **575/575** (unchanged count).
- Built bundles contain both the English source strings and their Arabic
  dictionary entries; `public/` rebuilt and committed with the source.

## What this release does not claim

Positioning language is deliberately bounded: distinctive *verifiable*
combination (collateral-complete math, evidence-typed defaults, portable
passport, Pi-only partner tiers) rather than unverifiable "first/no-one
else" claims. No affiliation with ValU; no disbursement by CoreGuard; no
100% repayment guarantee.
