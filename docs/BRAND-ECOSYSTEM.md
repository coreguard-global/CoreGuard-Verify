# Brand ecosystem — the named Pi suite

**Umbrella:** CoreGuard (shield mark, Core Orange `#FF8A00`, Deep Core
`#0B0F14` — governed identity on `/brand.html`). **Code** is MIT; the
**brand** is protected. Product names below are CoreGuard product brands,
inspired by the *feature categories* of leading regional BNPL/fintech
suites. This suite is independent: no affiliation with, or endorsement by,
ValU or any named company.

## Naming system

Eleven short names with Arabic roots, transliterated in Latin letters for
global consistency (the same reason regional leaders keep Latin wordmarks
on Arabic interfaces). Each name is pronounceable in English, Arabic,
French, Spanish and most other languages, carries a trust/finance meaning
in its root, and maps to exactly one service:

| name | Arabic | root meaning | service | status |
| --- | --- | --- | --- | --- |
| **SANAD** | سَنَد | bond, support, documented obligation | BNPL + documented lending/installments (the lead product) | BUILT core |
| **SAKK** | صكّ | cheque / writ | Prepaid Pi card, partner-issued | ROADMAP (licensed partner) |
| **SOUQ** | سوق | market | Marketplace with instant cashback | BUILT core |
| **HADIA** | هدية | gift | Gift cards with receipt-grade provenance | BUILT |
| **SALAF** | سلف | advance | Settled-invoice advances | PARTIAL (partner disburses) |
| **QARD** | قرض | loan | Personal loans priced from settled evidence | PARTIAL (partner disburses) |
| **ZAYN** | زين | adornment, beauty | Luxury, travel and home financing | PARTIAL |
| **TARIQ** | طريق | road, path | Auto financing | PARTIAL (dealer partners) |
| **NAMAA** | نماء | growth | Savings/investment products | ROADMAP (regulated partners; circles savings BUILT) |
| **MIZAN** | ميزان | balance, scale | Business suite: payroll, benefits, partner settlement | PARTIAL |
| **DAWRA** | دورة | cycle, turn | AssuredCircle — collateral-complete جمعيات | BUILT |

**DAWRA** has no incumbent-suite equivalent — it is the distinctly
CoreGuard-native product: position-scaled locks, drip retention, ordered
coverage, evidence-grade member states (`docs/ASSURED-CIRCLES.md`).

## Voice rules

- Names are always Latin caps in UI pills (`SANAD`, `DAWRA`, …) in every
  locale; the Arabic-script meaning lives in taglines, so the wordmark is
  identical from Cairo to Kuala Lumpur.
- Taglines carry the honesty contract next to the glamour: e.g. SAKK says
  "issued with licensed partners" in both languages; NAMAA says "with
  licensed partners". No name ever implies a banking license we do not hold.
- Verdict vocabulary (`ALLOW` / `BLOCK` / `UNKNOWN`) stays English in every
  locale — it is a protocol term, like `txid`.
- The Pi-only doctrine is part of the brand voice: settlement in Pi,
  partners convert privately off-platform if they wish. We never market a
  fiat rail we do not operate.

## Rollout

Documentation, store, circles, passports and verification tooling are
global today. Disbursement (SAKK, SALAF/QARD at scale, ZAYN, TARIQ, NAMAA)
arrives country-by-country with licensed partners under the existing
country gates (`docs/FINANCING-LAUNCH-GATES.md`) — brand names ship ahead
of licenses, products activate behind them.

## Verification

- Homepage presents all eleven names with Arabic taglines
  (`npm run check:p5`: homepage prose 66/67, overall 99%; weight
  365.3KB of the 380KB page budget).
- `npm run verify` asserts the suite names on the homepage and the Arabic
  dictionary entries beside them, so the brand surface cannot silently rot.
