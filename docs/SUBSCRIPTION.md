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
- **Server-side gating is not yet wired.** The features above exist in the
  product today (attestation issuance and signing are tenant-scoped, the
  badge renders from verified receipts), but the hosted server does not yet
  check subscription status before issuing them. Wiring that check — and
  failing closed for non-subscribers — is the next engineering step, and
  this document will be updated when it lands.
- Hosted storage on the free Vercel tier is ephemeral (`/tmp`); a paid
  subscription launch needs the durable storage lane (Postgres) first.

Pi, Pi Network and the Pi logo are trademarks of the Pi Community Company.
