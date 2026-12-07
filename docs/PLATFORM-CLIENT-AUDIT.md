# Platform client audit

Date: 2026-12-07. Read-only comparison of this repository against the
official Pi material. No code was copied.

References: `pi-apps/pi-sdk-integration-guide`, `pi-apps/demo` FLOWS.md,
`pi-apps/pi-python`, `pi-apps/pi-ruby`, `fabricfoundation/skills`.

## x402 header vocabulary

Verified in `x402/packages/core/src/headers.js`: the module uses
`PAYMENT-REQUIRED` (server challenge) and `PAYMENT-SIGNATURE` (signed
payment), the same names documented by Fabric's robot skill. No change was
needed. The Pi scheme supports `exact` and `upto`.

## Pi Platform client vs the SDK integration guide

Matches:

- base URL `https://api.minepi.com/v2`, `Authorization: Key <api key>`;
- `POST /payments/{id}/complete` with `{ txid }`;
- approve and cancel for U2A, plus incomplete server payments listing;
- server-only key handling.

Divergences:

1. **A2U payment creation is absent.** The guide's A2U flow starts on the
   server with `POST /v2/payments` (`amount`, `memo`, `metadata`, `uid`) and
   needs no approval. Our client is U2A-oriented.
2. **Memo binding.** The guide requires the payment identifier as the
   transaction memo. Verification now blocks a text memo that is neither the
   authorized memo nor the payment id (see `MEMO_MISMATCH` in
   `piar1/packages/pi/src/verify-onchain.js`). A missing memo is still
   accepted; requiring the payment id unconditionally is a design decision
   left to the owner because it may reject legitimate U2A payments.
3. **No submission by design.** The guide builds, signs and submits from the
   server with the developer keypair. Our client never submits, so the
   guide's "reload the account before submitting" warning does not apply.
   This is a deliberate scope boundary, not an omission.

## Demo vs `pi-apps/demo` FLOWS.md

Their demo covers authentication plus `/me` verification,
`onReadyForServerApproval`, `onReadyForServerCompletion`, `onCancel`,
`onError`, and `onIncompletePaymentFound`. Our demo covers
create -> authorize -> link -> offline verify -> completion.

Gaps: no browser authentication flow, no incomplete-payment resume, and no
error-path UI. Our extra step is offline verification and receipt linking,
which theirs does not show. The demo is a demonstration surface; parity is
not claimed.

## Python verifier vs `pi-python` / `pi-ruby`

`pi-python` and `pi-ruby` are payment clients (`create_payment`,
`submit_payment`, `complete_payment`, `cancel_payment`). Our Python verifier
is an offline verifier. They are complementary, not interchangeable.

- If a Python client is ever shipped here, use their method vocabulary
  (`create_payment` / `complete_payment` / `cancel_payment`) so Pi developers
  recognize it.
- Verifying transactions produced by those clients is `NOT_EXERCISED` until
  a real testnet run is available.

## Explorer cross-check

Investigated 2026-12-07. `pi-apps/pi-explorer` is a steexp frontend that
reads Horizon itself, so it is not an independent source. `ExplorePi` runs
its own crawler/database and `door` its own analytics, but neither documents
a public API or a hosted demo endpoint in its README. A genuine second-source
check would require self-hosting their crawler. Still `NOT_EXERCISED`, now
with the reason pinned down instead of assumed.
