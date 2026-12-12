# Pi Network app listing

This is the submission package for the Pi Developer Portal and the Ecosystem
listing. Everything in it is prepared; only the owner can press submit, because
it needs the Pi account, Pi Browser and the Developer Portal.

## Listing copy

**Name:** CoreGuard Verify

**Tagline:** Verifiable Pi payments for robots and agents

**Short description:** Pre-authorize a robot's spend, prove the work, and keep
both receipts verifiable offline.

**Long description:** CoreGuard Verify is a payment authorization layer for Pi
Network. A robot or agent receives a signed capability token with per-operation
and daily spending ceilings, an allowed destination, an expiry and a sensor
binding. Every job is authorized with a PIAR/1 receipt before money moves, and
the measured outcome is sealed in a completion receipt linked to that
authorization. Payment is released only when both verify, offline, on the
device. Merchants get a public price book, a tamper-evident evidence ledger and
an embeddable verification badge. An x402/2 Pi scheme lets HTTP resources
charge agents through the standard 402 exchange.

**Category:** Developer Tools / Payments · **Network:** Testnet · **License:** MIT

**Coin mark:** `/assets/brand/coin-g-512.png` — the Pi currency icon for the launchpad and launch-platform listing. It is not the app icon and it does not imply Pi Network endorsement.

## Checklist

| requirement | state | who |
| --- | --- | --- |
| App registered in the Developer Portal | OWNER | pi account |
| Server API Key (`PI_API_KEY`) | OWNER | Developer Portal |
| App wallet (`PI_APP_WALLET`) | OWNER | Developer Portal |
| Domain ownership file (`/validation-key.txt`) | BUILT (`PI_VALIDATION_KEY`) | owner sets the key |
| PiNet subdomain | OWNER | Developer Portal |
| Ecosystem listing | OWNER | Developer Portal |
| Privacy policy (`/privacy.html`) | BUILT | — |
| Terms URL | OWNER | needs reviewed legal text |
| Icon + screenshots | OWNER | taken in Pi Browser |
| Pi Browser end-to-end test | OWNER | needs Pi Browser |

## What cannot be claimed

- **Not "the first app"**: being first in an ecosystem is not something this
  repository can verify, so it is not claimed anywhere. The listing describes
  what the app does.
- No partnership, investment or endorsement from Pi Network or OpenMind.
- No mainnet, custody or audit claim.

## Screenshots to capture in Pi Browser

1. Checkout with a priced invoice and the Pay with Pi button.
2. The authorization verdict (ALLOW) with its sealed receipt.
3. The standalone verifier accepting a receipt and rejecting an edited copy.
4. The merchant hub with the public price book.
5. The evidence ledger with verdict filters.

Store them under `submissions/pi-app/screenshots/` and list them in
`app-listing.json` before submitting.
