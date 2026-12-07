# CoreGuard Verify

Independent payment-authorization receipts for Pi Network.

CoreGuard Verify issues and verifies **PIAR/1** receipts: a compact, signed
statement that a specific Pi payment intent — network, payment id, amount,
asset, destination and memo — was authorized for a specific window, under a
specific policy. A receipt can be checked **offline**, in a browser, without
trusting the issuer's server.

The first network is Pi. The verifier is not a wallet, a custodian, a payment
processor or a Pi Network product.

```
authorize first  ->  PIAR/1 receipt  ->  anyone verifies offline
                                      ->  Horizon read-back proves execution, separately
```

## What a receipt proves

A valid PIAR/1 receipt proves, and only proves:

1. this exact authorization record was signed by an Ed25519 key the verifier
   pinned out of band;
2. the canonical digest and signature are intact;
3. the binding still matches the intent (or the exact XDR envelope) supplied
   to the verifier;
4. the declared policy is satisfied by the intent (PAYMENT binding), or that
   the XDR bytes are byte-identical to the authorized bytes (XDR binding);
5. the authorization window is currently open.

Every verification result names its execution evidence. Offline receipts always
return `executionProof: "NOT_INCLUDED"`.

## What a receipt does not prove

- It does **not** prove that a payment executed. Execution evidence comes from
  Horizon, after submission, through `verify-onchain`.
- It does **not** mean the payment was safe, wise or understood by the Pioneer.
- An **XDR receipt** does not prove the amount or destination inside the
  envelope. PIAR/1 does not parse XDR, so XDR receipts are `NOT_OBSERVABLE`
  for policy. Use PAYMENT binding with `Pi.createPayment` when policy
  enforcement matters.
- It is not custody, escrow, a refund promise, or a guarantee against a
  compromised wallet.

## Status

| Area | State |
| --- | --- |
| PIAR/1 issue + offline verify | BUILT and exercised by tests |
| Pi Horizon read-back | BUILT; XDR read-back exercised against real Pi Testnet, PAYMENT branch against mocked Horizon |
| Pi Platform approve/complete/cancel client | BUILT, server-only, not exercised against the live Platform API |
| Browser verifier | BUILT, zero network calls, pure-JS Ed25519 |
| Merchant console | DEMO only |
| Mainnet execution | NOT_EXERCISED — no live mainnet transaction is claimed |

See [docs/STATUS.md](docs/STATUS.md) for the precise honesty ledger.

## Requirements

- Node.js 20 or newer (22 tested)
- No runtime dependencies
- A modern browser for the offline verifier

## Quickstart

```bash
npm test          # 80 tests: core, adapters, CLI, merchant API
npm run demo      # deterministic offline PASS/BLOCK demo
npm run claims    # refuses unsupported marketing claims
npm run live:testnet  # read-only real Pi Testnet read-back (needs network)
npm run merchant  # demo merchant console + verifier at http://127.0.0.1:8787/
```

`npm run merchant` creates a demo issuer key under `.data/` with mode `0600`
and serves:

- `http://127.0.0.1:8787/` — merchant demo console
- `http://127.0.0.1:8787/verify/` — standalone offline verifier

The verifier can also be served alone:

```bash
npm run verify:serve   # http://127.0.0.1:8080/apps/verify/
```

ES modules do not load over `file://`, so the verifier needs an HTTP origin.

## CLI

The CLI is `packages/cli/src/index.js` and is exposed as `coreguard-verify`.

```bash
# 1. Create an issuer key (store the seed in a KMS/HSM in real use).
node packages/cli/src/index.js keygen --out .data/issuer.json

# 2. Issue a PAYMENT-bound receipt.
node packages/cli/src/index.js issue \
  --seed "$PIAR_ISSUER_SEED" \
  --network testnet \
  --intent '{"v":"PIAR/1","network":"pinet:testnet","paymentId":"pay_1","amount":"1.5","asset":"PI","destination":"G...","memo":"order-1"}' \
  --max 2 --to G... --ttl 600 \
  --out .data/receipt.json

# 3. Verify offline with a key pinned out of band.
node packages/cli/src/index.js verify \
  --bundle .data/bundle.txt \
  --issuer <64-hex-public-key> \
  --now 1800000010

# 4. Check execution (the only command that uses the network).
node packages/cli/src/index.js verify-onchain \
  --receipt .data/receipt.json \
  --context .data/context.json \
  --issuer <64-hex-public-key> \
  --tx <64-hex-transaction-hash>
```

Exit codes: `0` PASS, `1` BLOCK, `2` usage/error, `3` HOLD.

`verify` never calls the network. `verify-onchain` only reads Horizon; there is
no submit path in this repository.

## Offline bundle links

A bundle (`#v1.<base64url>`) carries the receipt, the context and, for
convenience, the issuer public key. The key in a bundle is **never trusted
automatically**: the verifier must already have it pinned, or the user must
pin it explicitly after checking it through another channel. A bundle cannot
bootstrap its own trust.

```bash
node scripts/make-verify-link.mjs \
  --receipt .data/receipt.json \
  --context .data/context.json \
  --issuer <64-hex-public-key> \
  --base https://verify.example/
```

## Repository layout

```
packages/core       PIAR/1 deterministic engine (browser-safe) + node signing
packages/pi         Pi adapters: Horizon (read-only), XDR checks, Platform API, execution verify
packages/verify     #v1. bundle encoding and offline verification facade
packages/cli        coreguard-verify command line
apps/verify         standalone offline browser verifier
apps/merchant       demo merchant console and HTTP API
vendor/piproof      vendored pure-JS Ed25519 verify (PiOS, see NOTICE)
vendor/coreguard    upstream reuse map and notice (MIT)
scripts             demo, claim guard, static server, link builder
test                node:test suites
docs                architecture, protocol, threat model, status, mainnet gate
```

## Design rules

- **Fail closed.** Malformed input, a bad digest, a bad signature, an unpinned
  issuer, a network/binding/policy mismatch or a closed window all BLOCK. A
  verifier exception BLOCKs too.
- **No money in JS Numbers.** Amounts are decimal strings with at most 7
  fractional digits; comparisons use BigInt stroops.
- **Exact authorization object.** Receipt and intent field sets are closed.
  Unknown fields are a defect.
- **Byte-exact XDR.** The XDR fingerprint hashes the exact UTF-8 envelope
  string the DApp will submit, not a parsed form.
- **Separate execution proof.** Offline verification says `NOT_INCLUDED`;
  on-chain verification returns PASS, BLOCK or HOLD, and HOLD is never a pass.
- **No submit path.** Horizon access is read-only. The Pi Platform client is
  server-only and refuses to load in a browser-like runtime.
- **Separate canonical profiles.** PIAR/1 is its own canonical profile; it does
  not mix with PEP/1 or any other profile.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [PIAR/1 protocol](docs/PIAR-1.md)
- [Threat model](docs/THREAT-MODEL.md)
- [Status and honesty ledger](docs/STATUS.md)
- [Reuse map](vendor/coreguard/UPSTREAM.md)
- [Mainnet gate](docs/MAINNET-GATE.md)
- [Security policy](SECURITY.md)

## License and attribution

The repository is MIT (see [LICENSE](LICENSE)). The vendored
`vendor/piproof/web-ed25519.js` remains under the PiOS License; see
[vendor/piproof/NOTICE](vendor/piproof/NOTICE) and
[LICENSE-PiOS](vendor/piproof/LICENSE-PiOS). Parts of the deterministic engine
are derived from CoreGuard (MIT); see [NOTICE](NOTICE) and
[vendor/coreguard/UPSTREAM.md](vendor/coreguard/UPSTREAM.md).

Pi, Pi Network and the Pi logo are trademarks of the Pi Community Company.
This project is independent and is not endorsed by Pi.
