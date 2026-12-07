# coreguard-verify-sdk — verify Pi payments before you settle them

For Pi ecosystem apps (DApps, wallets, agents, merchant services): replay
a CoreGuard authorization **deterministically before settlement** and
fail closed. Zero dependencies. Browser + Node ≥ 20.

## Install (in this repo)

Until this is published to a registry, consume it as a workspace
package: the SDK lives in `sdk/` and builds on the PIAR/1 core in
`piar1/packages/core` (in-repo relative imports).

## Five lines

```js
import { verifyPiTransaction } from "coreguard-verify-sdk";

const result = verifyPiTransaction({
  receipt,                        // PIAR/1 receipt from CoreGuard
  issuerPublicKeys: [ISSUER_KEY], // pin the CoreGuard issuer key(s)
  nowSeconds: Math.floor(Date.now() / 1000),
});
if (result.decision !== "PASS") return refuse(result); // fail closed
// settle / continue — with eyes open: PASS proves authorization,
// executionProof stays "NOT_INCLUDED" until completion evidence exists.
```

## Deterministic replay

```js
import { replayPiVerification } from "coreguard-verify-sdk";

const replay = replayPiVerification({ receipt, issuerPublicKeys, nowSeconds });
// replay.deterministic === true and replay.decision identical, on any
// machine, at any later time (same inputs). Audit with replayDigestHex.
```

Pass a fixed `nowSeconds` for replay: the decision is a pure function of
(receipt, pinned keys, time), and replay proves it didn't change.

## Result shape

The PIAR/1 result (`decision` PASS/BLOCK, `checks`, `reasons`,
`executionProof: "NOT_INCLUDED"`) plus `settlementAdvice`:

- `PASS` → `AUTHORIZATION_VALID__EXECUTION_NOT_PROVEN`
- `BLOCK` → `REFUSE_SETTLEMENT` (malformed, expired, unpinned, tampered —
  there is no "probably fine")

`VERIFIED != SAFE`, and `PASS != executed`. Completion and ledger
read-back are separate evidence layers in the main product.

## Try it

```sh
npm --prefix sdk test    # 7 tests: PASS, replay determinism, tamper BLOCK, pins/expiry/malformed, wallet sign policy (+ browser parity)
npm --prefix sdk run demo
```
