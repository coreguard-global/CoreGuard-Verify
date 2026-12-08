# Subscription service — CoreGuard Verify Pro

Status: **registered on Pi Testnet, service ID 588, Active** (registered
2026-12-07 via the Pi Developer Portal; the portal shows "live on-chain").

## Registered terms

| Field | Value |
| --- | --- |
| Service name | CoreGuard Verify Pro |
| Service ID | 588 |
| Price | 5 Test-Pi per month |
| Billing cadence | Monthly |
| Free trial | 14 days |
| Approval length | 1 period |
| Merchant wallet | The app's connected wallet (portal-masked, starts `GA3RG`) |
| Network | Pi Testnet — prices are in Test-Pi until a mainnet launch |

Second registered tier — **CoreGuard Verify Sprint** (service ID 590,
Active): 2.5 Test-Pi/week, 7-day free trial, approval length 4 periods.
The Developer Portal offers a Weekly cadence (no biweekly option as of
December 2026), so Sprint is weekly by construction: about 10 Test-Pi
per 4 weeks against Pro's 5/month. That makes Sprint the
short-commitment option — enter and leave weekly, align billing with a
weekly market rhythm — not a discount tier; merchants who stay switch
to Pro. The claim endpoint recognizes both amounts (5 Pi monthly grants
30 days, 2.5 Pi weekly grants 7 days); see `SUBSCRIPTION_TIERS` in
`server/subscription.mjs`.

## What subscribers get

- **Merchant attestations** — signed, replayable `CG-ATTEST/1` track-record
  attestations issued from settled, verified receipts.
- **Verified merchant badge** — the embeddable badge that renders only from
  settled verified receipts.
- **Payment protection** — the fail-closed verify-before-settle guard: the
  server authorization gate, the developer SDK, the wallet sign guard, and
  Horizon read-back with envelope-hash recomputation.

## Pricing decision (recorded 2026-12-07)

- **5 Pi/month** is deliberately below the cost of one payment mistake
  (a wrong-amount settlement, a double charge, or a disputed order), which
  is the loss this service exists to prevent. It is priced for the long tail
  of Pi merchants, not for enterprises.
- **14-day free trial, no card.** Pi has no card rail to fall back on; the
  trial is the conversion mechanism. A merchant who has run one real
  settlement through the guard has evidence, not a pitch.
- **Monthly cadence.** Predictable recurring revenue aligned with how Pi
  merchants already think about rent-like costs; annual prepay can be added
  later as a second service.
- **Revisit trigger:** at 100 active subscribers, reprice to 10 Pi/month and
  re-register. Until then, adoption beats margin.

## Honest status

- Registration is on-chain and the service is subscribable. Income starts
  only when real subscribers subscribe and renew; nothing here claims
  revenue, customers, or a mainnet price.
- **Server-side gating is wired behind a flag.** With
  `PI_SUBSCRIPTION_GATE=1`, attestation issuance requires an active
  entitlement (14-day trial from first use, or a verified subscription
  payment claimed by txid — 5 Pi monthly or 2.5 Pi weekly; Horizon
  read-back, 7-day recency, single-use),
  and refuses with `402 SUBSCRIPTION_REQUIRED` otherwise. The gate is off by
  default, so existing deployments are unchanged. Entitlement can also come
  directly from the contract: `server/soroban.mjs` reads
  `is_subscription_active` via Soroban RPC `simulateTransaction` (zero
  dependencies; the hand-built invoke encoding is byte-verified against
  the Stellar SDK and exercised live against Pi Testnet). RPC answers are
  advisory-fast-path only in the sense that failures fail closed — an
  unreachable RPC is treated as not entitled by that source, never as
  entitled.
- Hosted storage on the free Vercel tier is ephemeral (`/tmp`); a paid
  subscription launch needs the durable storage lane (Postgres) first.

Pi, Pi Network and the Pi logo are trademarks of the Pi Community Company.
