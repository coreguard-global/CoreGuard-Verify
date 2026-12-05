# FABRIC / OM1 integration — honest status

This document describes what exists today and what a real integration would
still need. Nothing here is a partnership, investment or compatibility claim.

## What exists in this repository

- `packages/adapters/om1.js` — an OM1-style register-tool prototype:
  `authorize_robot_operation` (pre-payment gate) and
  `verify_robot_completion` (pre-release gate). Both are pure, offline and
  fail-closed.
- The guard core (`packages/core/`) is independent of OM1: it needs only a
  capability token, pinned issuer keys and a sensor signature.

## What it does not claim

- No OpenMind, FABRIC or RoboPay partnership, endorsement or investment.
- No compatibility with FABRIC's wire protocol: the FABRIC SDK/spec was not
  available to test against, so this adapter targets the *tool-call shape*
  only, not their protocol bytes.
- No x402 facilitator: settlement still goes through the existing Pi flow. The
  guard can sit in front of any facilitator, but it is not one.

## What a real integration would need

1. The published FABRIC protocol spec and SDK, tested against a live or test
   network — not a shape-compatible guess.
2. Robot identity from FABRIC (DID or equivalent) mapped into `robotId`, so the
   capability token binds to the same key the runtime uses.
3. The sensor key enrolled by the robot's secure element or TPM, so signing
   cannot be copied to another device.
4. A settlement hook: on `verify_robot_completion = PASS`, trigger the payment
   rail (x402 facilitator, RoboPay, or Pi Platform approve) with the
   authorization receipt id as the idempotency key.
5. A conformance suite run against the real FABRIC testnet before any
   compatibility statement.

## Why the guard fits between OM1 and a payment rail

OM1 gives a robot skills and coordination. A payment rail settles value. Neither
answers "was this exact job pre-authorized for this robot, this sensor and this
budget?" — that is the guard's authorization receipt, verifiable offline on the
robot itself, with no server in the loop.
