# v0.45.40 — direct P2P deals, live price strip, plain-words BNPL, offers on the wall, richer owner admin

## Direct deals (buyer ⇄ seller, no mall needed)

Two Pioneers who know each other can now agree a purchase on
installments through CoreGuard itself:

- The **seller** registers a MERCHANT_FUNDED settlement profile once
  (its payout destination + term ceiling are the offer terms).
- The **buyer** opens a direct deal (`POST /api/bnpl/direct-deal`:
  seller, value, term — governed by the seller ceiling up to 36
  months — and item). Status `AWAITING_SELLER`; nothing is financed
  on creation, and self-deals / profile-less sellers are refused.
- The **seller accepts** (`POST /api/bnpl/direct-deal/accept`, only
  the named seller — 403 otherwise, 409 on replay): acceptance
  originates the facility with tranches, the frozen signed settlement
  instruction to the seller's registered payout, reserve-cover credit
  when opted in, and accrues the platform's direct-deal fee (the
  profile's tiered engine fee, e.g. 100 bps = $0.40 on $40) into the
  existing platform-fee ledger.
- Both sides list their deals (`GET /api/bnpl/direct-deals/mine`);
  shield/passport/evasion rules apply exactly as on mall sales.
  Sandbox username normalization (prefix + separators) is handled for
  seller matching — caught by a real failing test during development
  and fixed before release.

## BNPL page: live price + plain words

- A **live reference-price strip** under the hero: current Pi/USD
  median price and its venues (OKX · MEXC · Gate · Kraken), linking
  OKX's Pi price page as one transparent source. The widget already
  priced from the same endpoint; now humans see the number too.
- An **"In plain words"** section: what the shopper does, what the
  seller does, in one short paragraph each (fully translated).

## Partners wall: live offers & cashback

The widget auto-registration beacon now also records an `offer`
(e.g. "10% cashback this week") and `category`; the public wall API
returns them and the partners page renders each partner's offer —
registered partners surface their live promotions, not just logos.

## Owner admin, richer (still owner-only)

`GET /api/admin/overview` (reachable only by the configured owner Pi
username, normalized across sandbox/mainnet) additionally reports
**open BNPL value (USD)**, **reserve status**
(HEALTHY/THIN/PAUSED from the live reserve ratio), and **direct
deals awaiting acceptance**; known-Pioneer counting now includes
settlement-profile owners and direct-deal parties. The Admin page
renders the new tiles. The owner's coverage order is unchanged:
retained drip → guarantor → member lock → reported residual — the
owner never silently absorbs evasion.

## Verification

- `npm run verify` — **647/647** (+3: profile-less seller refused,
  full direct-deal lifecycle with fee/accept/replay discipline,
  both-sides listing)
- `npm run check:p5` — **274/274** · `npm run smoke` — **156/156**
- `npm run verify:assurance` — **97/97** ·
  `npm run verify:postgres` — **36/36** · `check:llms` current

## Not claimed

Direct deals still settle in Pi through the existing facility rails;
platform fee accrual is ledger-recorded (collection follows the
existing platform-fee settlement paths). External gates unchanged:
licensed-partner fiat/USDT execution, Pi core-team contract
deployment, CUBE/NFT 2027 windows. `VERIFIED != SAFE`.
