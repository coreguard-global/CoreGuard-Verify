# Submitting the app

This runbook is the exact sequence for listing the app. Only the account owner
can do the portal steps: they need the Pi account, Pi Browser and the Developer
Portal credentials. The repository side is already prepared and checked by
`npm run check:submission`.

## Pi Network

1. **Developer Portal** (inside Pi Browser, `developers.minepi.com`):
   register the app, note the app id and copy the **Server API Key** into the
   deployment environment as `PI_API_KEY` (never into the frontend).
2. **App wallet**: set the wallet that receives payments and put its address in
   `PI_APP_WALLET`. The default in the repo is a demo address and must not
   receive funds.
3. **Domain validation**: set `PI_VALIDATION_KEY` to the key from the portal.
   The server serves it byte-for-byte at `/validation-key.txt`.
4. **PiNet subdomain**: after the domain is validated, register the subdomain
   and set `PI_PINET_SUBDOMAIN` / `PI_APP_DOMAIN`.
5. **Test in Pi Browser**: open the app, sign in with Pi, run one payment on
   testnet. If a payment is interrupted, the app resumes it instead of charging
   again.
6. **Ecosystem listing**: submit the listing using `submissions/pi-app/`
   (copy in `README.md`, metadata in `app-listing.json`). Screenshots must be
   taken inside Pi Browser.
7. **Terms**: the privacy policy is served at `/privacy.html`. A terms URL is
   listed as an owner action because legal text must be reviewed by a human.

## OM1 / FABRIC

1. Install OM1 and its runtime dependencies.
2. Copy `submissions/om1/coreguard_guard_modes.json5` into `config/` and set
   the secret paths in its `mcp_servers.env` block.
3. Run `make run CONFIG=coreguard_guard` and confirm the MCP tools appear.
4. FABRIC has no app listing in this package: `fabric/` is a conformance
   layer, not a marketplace participant. A FABRIC node needs its own identity,
   which the owner creates with the official SDK.

## What cannot be claimed

- Being the **first** app in Pi's or OM1's ecosystem is not verifiable from
  here and is never claimed. The listing says what the app does.
- No partnership with Pi Network, OpenMind, FABRIC or RoboPay.
- No mainnet, custody or audit claim.

## Verify the package

```bash
npm run check:submission   # 29 checks over the listing, OM1 mode and OpenMind pack
```
