# Pi Integration Guide

Three lines in your existing Pi payment handlers. No build step, no dependencies.

## 0. Prerequisites

1. A Pi app registered in the Developer Portal **inside Pi Browser** (`pi://develop.pinet.com`).
   The network (testnet / mainnet) is fixed at registration — register two apps if you need both.
2. Your **Server API Key** from the app dashboard, stored as `PI_API_KEY` in your server environment.
   It must never reach the browser.
3. Domain ownership proven with `validation-key.txt` at your hosting root.

## 1. Install the SDK

```bash
curl -O https://your-coreguard-host/sdk/pi-verify.mjs
```

## 2. Handle the two callbacks

Pi's SDK gives you `onReadyForServerApproval(paymentId)` and
`onReadyForServerCompletion(paymentId, txid)`. Those two server handlers are the entire integration.

```js
import { createPiVerify, GuardRefusal } from './sdk/pi-verify.mjs';

const guard = createPiVerify({ endpoint: 'https://your-coreguard-host' });

// frontend → your backend, at onReadyForServerApproval
app.post('/api/payments/approve', async (req, res) => {
  try {
    await guard.authorize({ intentId: req.session.intentId, paymentId: req.body.paymentId });
    res.json({ ok: true });
  } catch (e) {
    if (e instanceof GuardRefusal) return res.status(402).json({ verdict: e.verdict, reason: e.reason });
    throw e;
  }
});

// frontend → your backend, at onReadyForServerCompletion
app.post('/api/payments/complete', async (req, res) => {
  try {
    const { receipt } = await guard.complete({
      intentId: req.session.intentId,
      paymentId: req.body.paymentId,
      txid: req.body.txid,
    });
    res.json({ ok: true, receiptId: receipt.receiptId });
  } catch (e) {
    if (e instanceof GuardRefusal) return res.status(402).json({ verdict: e.verdict, reason: e.reason });
    throw e;
  }
});
```

## 3. The state contract

| Outcome | Meaning | What your app must do |
|---|---|---|
| `ALLOW` | every check passed, evidence complete | settle, store the receipt id |
| `BLOCK` | evidence is complete and contradicts the authorization | refuse, show the reason, keep the receipt, do not retry blindly |
| `UNKNOWN` | evidence missing/late, or the verifier could not answer | do **not** settle; reconcile later with the receipt id |

`authorize()` and `complete()` throw `GuardRefusal` for `BLOCK` and `UNKNOWN`. There is no "probably
paid" return value, by design.

Common `BLOCK` reasons: amount drifted from the price book, payee is not the app wallet, nonce
already used, invoice already settled. Common `UNKNOWN` reasons: pending payment, missing txid,
platform unreachable, completion call failed.

## 4. Local development without Pi Browser

Set no `PI_API_KEY` and the app runs the sandbox transport: sign-in returns a deterministic uid,
payments settle against a local ledger, and the attack lab can inject `no_txid`, `transport_down`,
amount drift and payee drift. This is how the prototype was built and demoed.

## 5. Verification without trust

```bash
curl -s -X POST https://your-coreguard-host/api/verify/receipt \
  -H 'content-type: application/json' \
  -d '{"receiptId":"rcpt_..."}'
```

The verifier recomputes the SHA-256 chain from the steps, checks the Merkle root and every
inclusion proof (`cg-pi-receipt/2`), and verifies the Ed25519 seal against the issuer key
published at `GET /api/issuer-key`. Editing a step, changing the verdict, or removing a step
all fail: `VALID` / `TAMPERED` / `INCOMPLETE`. Older `cg-pi-receipt/1` receipts (HMAC seal)
still verify. You can also run the standalone verifier with no CoreGuard code at all:

```bash
node scripts/verify-receipt.mjs receipt.json --key <base64 SPKI>
```

## 5b. Unified execution assurance (`cg-assurance/1`)

For flows that need one record linking intent → authorization → execution → settlement →
verdict, use the assurance endpoints (see `docs/UNIFIED-ASSURANCE.md`):

| Step | Call |
|---|---|
| Authorize an intent (seals `intent_commitment` + signed `authorization_proof`, durable nonce + idempotency) | `POST /api/assurance/authorize` |
| Execute the exact approved input once through the server-side Pi adapter | `POST /api/assurance/execute` |
| Complete through the adapter and verify the platform observation | `POST /api/assurance/settle` |
| Recompute the whole case without trusting stored digests | `POST /api/assurance/verify` |
| Sign a Merkle inclusion proof over evidence items (`cg-proof/1`, not ZK) | `POST /api/proof/build` / `POST /api/proof/verify` |

`UNKNOWN` verdicts stay `PENDING_RECONCILIATION`; they are never reported as settled.
Offline, `scripts/verify-assurance-case.mjs` and `scripts/verify-proof.mjs` re-derive every
digest and seal from the file alone. All of these routes are documented in the OpenAPI spec
at `GET /api/openapi.json`, which the test suite checks against the server routes in both
directions.

## 6. Enabling live mode

| Variable | Value |
|---|---|
| `PI_API_KEY` | Server API Key from the Developer Portal |
| `PI_NETWORK` | `testnet` (start here) |
| `PI_APP_WALLET` | the wallet your app receives U2A payments into |

Mainnet additionally requires the Pi Core Team to approve an incoming multisig wallet. Until that
approval lands, the product must say testnet — and this repository does.
