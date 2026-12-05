# PiNet Integration

Source: Pi docs — `developers.minepi.com/docs/build-first-app/PiNet`, `.../RegisterApp`, and the
Developer Portal checklist. Requirements below are restated, not invented.

**Status in this repo:** hosting side implemented and tested · subdomain registration pending in the
Pi Developer Portal (only inside Pi Browser). No PiNet URL is claimed.

## What PiNet is

PiNet publishes a Pi app at a public `*.pinet.com` URL so that **non-Pioneers can open it in Chrome,
Safari, Brave — any browser** — without installing Pi Browser. A visitor can browse freely until the
moment the app needs `Pi.authenticate`; at that point they must continue inside Pi Browser.

Two consequences that shape the code:

1. **Do not gate the whole app behind Pi Browser.** Pi's docs are explicit: applications that block
   access from outside Pi Browser cannot use PiNet until that landing gate is removed.
2. **The interesting part of the app should work without an identity.** For us that is the receipt
   verifier, the attack lab and the published capability matrix — a judge or a curious visitor can
   check the product's core claim with no account at all.

## Eligibility and registration (Pi's rules)

| Step | Where | Notes |
|---|---|---|
| App listed in the **Ecosystem** | Pi Browser | Prerequisite: an app cannot register a PiNet URL unless it is in the Ecosystem. |
| App registered (testnet first) | Developer Portal, `pi://develop.pinet.com` | Network is fixed at registration; register a second app for mainnet later. |
| **App URL** set + **domain verified** | Configuration → Checklist → Validate Domain Ownership | Pi fetches `https://<your-domain>/validation-key.txt` and compares it byte-for-byte. |
| **PiNet subdomain** requested | Checklist → “PiNet Subdomain” | Must be a subdomain of the verified app domain. Pi appends a random 4–5 digit number to prevent squatting: `AppExample12345.pinet.com`. Must follow the Pi Trademark Guidelines. |

## What this repository implements

### 1. Domain ownership file

`GET /validation-key.txt` serves the key from `PI_VALIDATION_KEY`:

- `200` with the exact key, `Content-Type: text/plain`, `Cache-Control: no-store`;
- `404` with an explanatory line when the variable is unset — a silent empty file would look like a
  verification bug on Pi's side.

```bash
curl -s https://your-domain/validation-key.txt
```

### 2. PiNet readiness endpoint

`GET /api/pinet` publishes the hosting state without overstating it:

```json
{
  "hosting": "READY" | "NEEDS_VALIDATION_KEY",
  "registration": "DECLARED_IN_PORTAL" | "PENDING_DEVELOPER_PORTAL",
  "subdomain": null,
  "url": null,
  "validationKeyUrl": "/validation-key.txt",
  "ecosystemListingRequired": true,
  "rule": "Non-Pioneers may browse; Pi SDK actions are only available inside Pi Browser.",
  "steps": ["..."]
}
```

`LIVE` is never used here: nothing about PiNet can be `LIVE` until Pi issues the subdomain.

### 3. Non-Pioneer browsing (the actual PiNet behaviour)

- No route requires a session to render. `/`, `/verify.html`, `/attack.html` and `/developers.html`
  are fully usable without Pi.
- `pay.js` and `merchant.js` detect the missing Pi SDK (`window.Pi === undefined`) and explain, in
  place, that Pi sign-in happens inside Pi Browser — instead of failing silently or showing a dead
  button. In the sandbox lane the demo still runs end to end outside Pi Browser, clearly labelled.
- Writes are the only gated actions: starting a payment requires a session, and the store's price
  book and payment ledger require that session to be the **store owner** (the price book itself and
  the badge stay readable without an account). That is exactly the PiNet model — read anywhere, act
  as a Pioneer, write as the merchant whose store it is.
- Because a PiNet store is publicly reachable, ownership is explicit: a live deployment names its
  owner with `PI_MERCHANT_UID` or `scripts/set-merchant.mjs` on the server. The first-come demo claim
  never runs once Pi credentials are present, so an unowned store cannot be taken by a visitor.

### 4. Capability matrix

`/developers.html` shows two separate rows so the state cannot be misread:

| Row | Value today | Meaning |
|---|---|---|
| `piNetHosting` | `BUILT` | validation-key route, readiness endpoint, non-Pioneer flow |
| `piNetSubdomain` | `PLAN_ONLY` or `DECLARED` | `DECLARED` only when `PI_PINET_SUBDOMAIN` is set |

## Configuration

| Variable | Purpose |
|---|---|
| `PI_VALIDATION_KEY` | The key from Checklist → Validate Domain Ownership. Served at `/validation-key.txt`. |
| `PI_APP_DOMAIN` | The verified app domain (documentation and readiness output only). |
| `PI_PINET_SUBDOMAIN` | The subdomain Pi issued, e.g. `coreguardverify12345`. Setting it flips `piNetSubdomain` to `DECLARED`. |

Nothing above is a secret except the Server API Key, which PiNet does not change: `PI_API_KEY` stays
server-side.

## Remaining steps (require a human inside Pi Browser)

1. Register the app on **testnet** in the Developer Portal; copy the Server API Key to `PI_API_KEY`.
2. Set the App URL to the deployed domain, add `PI_VALIDATION_KEY`, deploy, then press
   **Verify Domain** in the checklist.
3. Request the **PiNet subdomain**, then set `PI_PINET_SUBDOMAIN` so `/api/pinet` reports `DECLARED`.
4. Submit the app to the **Ecosystem** listing (required for PiNet eligibility).
5. Re-check after the subdomain is issued:
   - `https://<sub>.pinet.com/validation-key.txt` returns the key;
   - `/api/pinet` reports `hosting: READY`, `registration: DECLARED_IN_PORTAL`;
   - sign-in still only works inside Pi Browser, and the page says so;
   - the badge embed loads from the PiNet origin (`Access-Control-Allow-Origin: *` on
     `/api/badge/:invoiceId`).

## Boundary

PiNet is distribution, not trust. It does not make a payment verifiable, and this repository does not
claim that a PiNet URL exists today. What exists is the hosting side of it, the honest state report,
and a flow that already behaves correctly for visitors who have no Pi account.
