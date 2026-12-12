# v0.45.52 — My installments becomes a two-direction dashboard; active nav glows everywhere

## The dashboard (Sanad page, EN default / AR full)

"My installments" is rebuilt from raw text lines into a clear
two-direction ledger everyone can read at a glance:

- **Three summary tiles**: You owe (next due) · Owed to you (next
  receivable) · Settled so far (paid count of total) — with the Pi
  currency mark beside every figure.
- **One card per plan**, titled by what it is (Merchant purchase /
  Direct deal purchase / Sanad promise / Installment plan) with the
  **counterparty** named ("to \<seller\>" / "from \<buyer\>") and a
  direction pill (You owe / Owed to you).
- **Progress bar** per plan (settled share), per-tranche rows with
  seq, π-marked amount, due date, and a status pill
  (paid / pending / **overdue** in red when past due), each settled
  row linking to its sealed receipt verifier.
- Early-settlement buttons now appear only where they belong
  (plans you owe, with a balance), never on receivables.

Server side (`GET /api/bnpl/mine`): every installment now carries
`direction` (OWE/OWED), `counterpartyUsername`, `merchantId`,
`mallId`, and `title`; groups carry paidCount/direction/party; the
seller behind a facility is resolved from its frozen settlement
instruction's tenant profile, and sanad lender/borrower both see
their side. Totals add `receivablePi` and `nextReceivableDate`.
A merchant or partner sees what customers owe them; a Pioneer sees
what they owe each merchant — both directions, one screen (66M+
Pioneers and every seller read the same truth).

## Active page glow

The current page now lights up in **every** navigation surface:
primary links (existing), plus dropdown panels (Guarantees/More),
mobile menu groups, and the parent menu button (glows when any of
its children is current). Orange background wash + inset edge bar
(mirrored in RTL), `aria-current="page"` for assistive tech in all
menus. Previously only the flat primary links carried the active
state, so dropdown/mobile navigation gave no sense of place.

## Verification

- `npm run verify` — **657/657** (+2: two-direction dashboard API
  with counterparty names and receivable totals; active-glow wiring
  + dashboard rendering present)
- `npm run check:p5` — **274/274** (20 new Arabic entries; zero
  missing strings) · `npm run smoke` — **156/156** ·
  `check:llms` current

## Not claimed

Receivables are ledger views over the same sealed tranches — the
money still moves only through Pi payments with receipts;
`VERIFIED != SAFE` unchanged. Traditional-loan style statements or
PDF exports are out of scope.
