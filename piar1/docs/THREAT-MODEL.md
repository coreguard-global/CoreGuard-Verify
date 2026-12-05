# Threat model

## Assets

- correctness of the authorization decision (PASS must mean the receipt is
  authentic and still applies);
- issuer private key;
- merchant destination address and amount;
- Pioneer trust: a verifier must not turn a missing proof into a green check;
- Pi Platform app server key.

## Adversaries

1. **Network attacker** — can alter, replay, reorder or withhold messages
   between merchant, Pioneer, verifier and Horizon.
2. **Malicious or compromised merchant server** — can issue receipts, choose
   policies and display any UI it wants.
3. **Malicious Pioneer / payer** — can submit a different amount, destination,
   memo or transaction than the one authorized.
4. **Malicious verifier host** — serves modified JavaScript to the visitor.
5. **Key thief** — obtains an issuer seed or Pi Platform API key.
6. **Accidental operator** — misconfigures network, clock, pin or store.

## Properties and how they are protected

### P1. Receipt authenticity

An attacker without the issuer private key cannot produce a receipt that
verifies under a pinned issuer key. Protected by Ed25519 over canonical bytes
and a SHA-256 digest. Changing any core field breaks the digest; re-signing
requires the key.

### P2. Exact authorization object

A receipt cannot be replayed for a different amount, destination, payment id,
memo or network. PAYMENT binding hashes the whole normalized intent; XDR
binding hashes the exact envelope. Context network is compared separately, so
a testnet receipt cannot be presented as mainnet.

### P3. Policy cannot be swapped after signing

The policy is inside the signed core and is re-evaluated at verification. A
verifier may also pin an expected policy, which must match byte-for-byte after
normalization. An intent that violates the signed policy BLOCKs.

### P4. Time window

`issuedAt`/`expiresAt` are signed. Verification checks both ends with a
bounded skew, and the TTL cannot exceed the policy cap or 86,400 seconds. A
receipt cannot be made effectively permanent by the issuer.

### P5. Trust cannot be bootstrapped by a link

A bundle may carry an issuer key, but it is not trusted unless the verifier
already pinned that key or the user explicitly pins it after checking another
channel. A phishing bundle therefore verifies only if the user pins the
attacker's key.

### P6. Execution is not faked offline

Offline results always report `executionProof: "NOT_INCLUDED"`. A verifier
cannot mistake a valid receipt for a completed payment. Execution checks
require a real transaction hash and ledger evidence, and return HOLD when
evidence is missing.

### P7. Wrong-chain and wrong-transaction evidence

The Horizon client network must match the receipt network. The returned
transaction hash must match the requested hash, `successful` must be true, the
execution time must be inside the window, and the ledger content must match the
binding (envelope fingerprint, or payment amount/destination/memo).

### P8. Server key never reaches the client

`packages/pi/src/platform.js` throws if it detects a browser-like runtime and
never includes the key in an error. The demo does not call it. The browser
verifier has no network calls and imports no node-only module.

### P9. Fail closed

Malformed input, unknown fields, missing fields, unpinned issuer, missing
clock, unknown network, bad binding, bad policy, invalid window or verifier
exception all BLOCK. HOLD is a distinct on-chain state and is never a pass.

## Attacks considered

| Attack | Result |
| --- | --- |
| Change amount in the receipt | `BAD_DIGEST` |
| Change amount in the context intent | `BINDING_MISMATCH` |
| Sign a forged receipt with another key | `BAD_SIGNATURE` under the pinned issuer |
| Present a receipt without a pinned key | `ISSUER_KEY_NOT_PINNED` |
| Replay a testnet receipt on mainnet | `NETWORK_MISMATCH` |
| Swap the policy after signing | `BAD_DIGEST` / `POLICY_MISMATCH` |
| Sign a receipt whose policy the intent violates | `POLICY_VIOLATION` |
| Use an expired receipt | `RECEIPT_EXPIRED` |
| Use a receipt before its window | `NOT_YET_VALID` |
| Inflate the TTL | `TTL_TOO_LONG` |
| Reuse an XDR receipt for a different envelope | `BINDING_MISMATCH` / `XDR_BINDING_MISMATCH` |
| Claim a valid receipt proves payment | Impossible: `NOT_INCLUDED` |
| Present a failed transaction as successful | `EXECUTION_FAILED` |
| Present a transaction outside the window | `EXECUTION_BEFORE_WINDOW` / `EXECUTION_AFTER_WINDOW` |
| Present a different payment operation | `PAYMENT_NOT_OBSERVED` (HOLD) |
| Hide the envelope from Horizon | `ENVELOPE_NOT_OBSERVED` (HOLD) |
| Leak the Pi Platform key into a bundle | Not imported by browser code; claim guard checks for hardcoded keys |

## Residual risks

1. **Pinned-key substitution.** If the user pins an attacker key, every check
   passes. Pinning is a human trust step; the UI explains it, but cannot make
   it safe.
2. **Compromised issuer key.** A thief can issue valid receipts until the key
   is revoked. This version has no revocation list or key rotation.
3. **Verifier host compromise.** A modified verifier can lie. Users who need
   independence should run the verifier from a trusted static host or locally,
   and compare the served bundle. Subresource integrity is not configured.
4. **Horizon lies or lags.** A malicious or lagging Horizon can cause HOLD or,
   if fully compromised, a wrong PASS. Multiple independent Horizon reads are
   not implemented.
5. **Clock skew.** A wrong local clock can accept near-expiry receipts within
   the skew window, or reject valid ones.
6. **XDR opacity.** A valid XDR receipt is a commitment to bytes, not a
   statement about what those bytes pay. A merchant who relies on XDR binding
   without parsing assumes that risk.
7. **Memo collision.** Memos are not unique identifiers. The binding includes
   the payment id and amount, but a memo alone is not an order id.
8. **Pi Platform trust.** The server-only client trusts Pi's approve/complete
   API responses. A compromised app server key can act as the app.
9. **Demo store.** No auth, no tenancy, no durability guarantees. Never expose
   the demo server publicly.
10. **No audit.** The code has tests, not an external review. Treat it as an
    implementation draft until independently reviewed.

## Out of scope

- Pi Network consensus, Horizon correctness, Pi Browser wallet security.
- Custody, refunds, chargebacks, escrow, dispute resolution.
- Privacy: receipts and intents are public if shared; they contain addresses,
  amounts and memos.
- Regulatory compliance, KYC/AML, tax.
