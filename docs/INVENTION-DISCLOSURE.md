# Invention disclosure — Receipt-Backed Security for Pi-native promises

Status: engineering disclosure for patent counsel review. This document
describes the mechanism as built; it is **not** a patent filing, not legal
advice, and makes no claim that any element is patentable until counsel
searches the prior art. Pi, Pi Network and the Pi logo are trademarks of the
Pi Community Company; this project is independent and not endorsed by Pi.

## Field

Documented micro-commitments between identified users of a mobile network
(Pi Network pioneers) where every credit-relevant fact is derived solely from
settled payment receipts produced inside the same system.

## Problem

Chat-based lending and installment buying between network members produces
disputes that screenshots cannot settle ("I paid", "you never sent it",
"we agreed a different date"). Conventional credit bureaus do not exist for
this population; platform-issued credit scoring would be self-declared and
gameable; and a custodial lender balance sheet is neither desired nor
licensed.

## Prior art located (2026-12-09 search, not exhaustive)

- Coinskro (formerly Piscrow): escrow for Pi mainnet trades since 2022 —
  custody-based escrow, different mechanism.
- DealSeal (Pi Next Hackathon): signed deal receipts plus a pioneer jury for
  P2P deals — social adjudication, no graduated receivable limits.
- Generic merchant marketplaces and payment gateways on PiNet — no
  receipt-derived credit limits, collateral bonds, or merchant holdback
  tied to installment completion.
- Off-network IOU trackers (e.g. PayMeLater) — no Pi payments, no settled
  receipts, no identity-bound acknowledgment.

## The combination (as implemented in this repository)

1. **Receipt-derived trust level.** A deterministic level (new / settled /
   trusted) computed exclusively from settled ALLOW receipts: distinct
   settled payments, store sales, promises repaid on time, currently
   overdue. Any currently-overdue accepted promise freezes the level back
   to entry automatically.
2. **Documentation limits by level** (count and cumulative Pi exposure),
   enforced server-side at issuance and at acceptance, refusing with an
   explicit machine-readable code.
3. **Graduated schedules.** Amounts split into 1–36 installments (daily /
   weekly / biweekly / monthly) whose individual invoices settle
   independently; a promise closes only when the last installment's
   settled receipt exists. On-time status is judged per installment
   against its own due date plus the agreed grace window.
4. **Collateral bond invoices.** Above a value threshold (and always for
   study/vehicle purposes) acceptance is blocked until a 20% Pi collateral
   invoice settles; its receipt is bound to the promise id.
5. **Guarantor co-acknowledgment.** A named third identity accepts the
   guarantor role with its own verified session and typed legal name;
   required above a higher threshold and for study/vehicle purposes.
6. **Digital acknowledgment fingerprint.** SHA-256 over the immutable terms
   (parties, amount, schedule, late terms, security note, purpose,
   collateral, guarantor). The borrower's acceptance recomputes and must
   match before any state change; the acknowledgment document (participants
   only) renders the terms, both legal names, security basis and status.
7. **Merchant holdback.** Installment purchase plans withhold 15% of the
   total, released only when the final installment settles — aligning the
   seller's incentive with buyer selection instead of volume.
8. **Circle guarantee fund.** Rotating savings circles collect a mandatory
   guarantee deposit per member (20% of one contribution); a single missed
   contribution can be covered from the fund exactly once per share, with
   the covering itself recorded as a first-class event.
9. **Recorded collection ladder.** Lender-issued reminders are append-only
   records on the promise; late charges are documented terms (percent of
   unpaid remainder after the agreed grace window) computed from receipts,
   never enforced by the platform as a lender.

Elements 1–9 use only settled-receipt evidence as input; no element trusts a
client-declared score, balance, or promise to pay.

## Draft independent claims (for counsel to amend)

1. A method of extending documented micro-credit between network identities
   comprising: computing a trust level solely from settled payment receipts;
   deriving issuance and acceptance limits from said level; splitting a
   promise amount into a schedule of individually payable invoices; marking
   each installment paid exclusively upon a settled receipt; and closing the
   promise only upon settlement of the final installment.
2. The method of claim 1, further comprising a collateral bond invoice whose
   settlement is a precondition to acceptance for amounts above a threshold.
3. The method of claim 1, further comprising a named guarantor identity that
   co-acknowledges the same terms fingerprint.
4. The method of claim 1, applied to merchant installment sales with a
   holdback percentage released upon plan completion.
5. The method of claim 1, applied to rotating savings circles with a
   per-member guarantee deposit fund covering at most one missed share per
   member per cycle.

## Enablement map

| Element | Implementation |
|---|---|
| Trust level + freeze | `computeProfile` in `server/index.mjs` |
| Limits | `SANAD_LIMITS`, enforced in sanad create/accept |
| Schedules | `splitAmount` server-side; `web/src/lib/finance.ts` preview |
| Collateral bond | `sanad-collateral` invoices; acceptance gate |
| Guarantor | `guarantor-accept` endpoint + acknowledgment fields |
| Fingerprint | `sanadAckHash` (SHA-256), verified before mutation on accept |
| Holdback | `planView` holdback fields (15%) |
| Circle fund | `circle-guarantee` invoices + `.../cover` endpoint |
| Reminders | `POST /api/sanads/:id/remind` append-only records |

## Explicit non-claims

No element guarantees repayment, insures losses, or makes CoreGuard a lender.
Platform-funded credit, if ever offered, requires a licensed partner,
capital and reserves outside this codebase.
