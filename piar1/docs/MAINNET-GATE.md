# Mainnet gate

`pinet:mainnet` exists as a constant. That is not permission to use it.

This gate lists what must be true before this repository is used to authorize
payments with real value on Pi mainnet. **None of these conditions are claimed
as satisfied by version 0.1.0.** Until they are, the supported mode is testnet
and sandbox demonstrations.

## 1. Evidence

- [ ] A real Pi Testnet transaction hash, ledger number and reproducible
      Horizon read are recorded in `docs/STATUS.md`.
- [ ] At least one PAYMENT-bound and one XDR-bound testnet completion are
      demonstrated end to end.
- [ ] A real Pi Mainnet transaction is verified with the same code and its hash
      and ledger number are recorded.
- [ ] A HOLD → PASS retry is demonstrated against real Horizon lag.
- [ ] Failure cases are demonstrated on the live network: wrong amount, wrong
      destination, failed transaction, expired receipt.

## 2. Keys

- [ ] Issuer private key lives in an HSM or KMS, not a file or environment
      variable.
- [ ] `sign(bytes)` is the only exposed operation; the key never leaves the
      boundary.
- [ ] Key rotation and revocation are designed and tested.
- [ ] A compromised-key runbook exists.
- [ ] Pi Platform app server key is stored server-side only and rotated.

## 3. Verification

- [ ] Independent review of canonicalization, Ed25519 use, binding and policy.
- [ ] Cross-implementation test vectors for PIAR/1 (at least one non-JS
      verifier) agree byte-for-byte.
- [ ] XDR policy handling is either explicitly disabled on mainnet or backed
      by a reviewed XDR decoder with its own profile version.
- [ ] Browser verifier is served with a pinned, reviewed build and integrity
      metadata.
- [ ] Clock-skew and TTL policy are reviewed for the merchant use case.

## 4. Operations

- [ ] Horizon availability monitoring and a documented HOLD retry policy.
- [ ] Rate limits, timeouts and circuit breakers for Horizon and the Platform
      API.
- [ ] Structured audit logs for issuance and verification, without secrets.
- [ ] Incident response and user communication plan.
- [ ] Merchant store is authenticated, durable and multi-tenant, or explicitly
      replaced.

## 5. Product and legal

- [ ] Clear user-facing language: a receipt is an authorization, not a payment.
- [ ] Merchant terms cover refunds, disputes and failed execution.
- [ ] Pi Network app review and any required platform approvals are complete.
- [ ] Trademark and license review for every distributed asset.
- [ ] Privacy review for addresses, amounts and memos in shared links.

## 6. Claims

- [ ] `docs/STATUS.md` is updated from `NOT_EXERCISED` to `EXERCISED` with
      links to evidence.
- [ ] `npm run claims` still passes.
- [ ] No sentence in the repository claims an audit, guaranteed safety or a
      live mainnet deployment without the evidence above.

If a checklist item cannot be completed, the correct action is to keep the
mainnet surface disabled, not to soften the claim.
