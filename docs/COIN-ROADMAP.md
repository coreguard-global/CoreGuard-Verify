# Coin roadmap — the CoreGuard Pi mark

**Status: TESTNET · NOT A MAINNET TOKEN · NO SALE, NO LISTING APPROVAL OR Pi
NETWORK ENDORSEMENT CLAIMED.**

![CoreGuard Pi coin mark — a gold coin with three hexagonal G plates, circuit traces and glowing arcs](assets/coin-g-1024.png)

The gold G coin is the currency mark for Pi amounts on CoreGuard surfaces. It
is brand art, not an issued token: this repository holds no token contract, no
sale, no custody and no promise of value.

## The mark

| file | size | use |
| --- | --- | --- |
| `web/public/assets/brand/coin-g-1024.png` | 1024 | master, launchpad art, docs |
| `web/public/assets/brand/coin-g-512.png` | 512 | Pi app listing and launch platform |
| `web/public/assets/brand/coin-g-192.png` | 192 | in-app amount rows |

The site serves the same paths from `public/assets/brand/`. The mark appears:

- in the pay app (`/app.html`) beside the invoice amount and the total;
- in the homepage hero card, on the "Installments in Pi only" line;
- in the app listing metadata: `submissions/pi-app/app-listing.json` →
  `coinIcon`.

## Phases

### Phase 0 — now (testnet)

- The Pi app runs on testnet and every payment produces a sealed receipt.
- The coin mark is a currency label only.
- No token contract, no sale, no promise of value.

### Phase 1 — launchpad submission

- Submit the app and the coin mark to the Pi launchpad and the Ecosystem
  listing.
- Use `coin-g-512.png` for the currency slot. Keep the CoreGuard app icon
  (`icon-512.png`) separate from the currency mark.
- Required: privacy policy, terms, real screenshots, and no
  first/official/partner claims.

### Phase 2 — launch platform review

- Pi Browser end-to-end payment test.
- Domain validation key, app wallet and Server API Key set by the owner.
- Listing copy describes the mark as a brand label, never as an official Pi
  asset.

### Phase 3 — mainnet gate (not started)

- Pi Core Team approval for the incoming multisig wallet.
- Independent security review.
- A licensed partner for disbursement.
- Until all three land, every surface says testnet.

## Rules

- The mark is CoreGuard brand art; it does not imply Pi Network endorsement.
- Never replace the Pi logo with it. Use it only beside Pi amounts.
- Do not recolor, outline, stretch or animate it.
- `VERIFIED ≠ SAFE` still applies.

## Verification

- `npm run check:submission` — the listing's coin icon exists.
- `npm run check:p5` — app and homepage copy coverage.
- `npm run build:web` — the assets are copied into `public/`.
