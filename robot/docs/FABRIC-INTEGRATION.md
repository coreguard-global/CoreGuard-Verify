# FABRIC / OM1 integration — honest status

This document describes what exists today and what a real integration would
still need. Nothing here is a partnership, investment or compatibility claim.

## What the official repositories actually are

- **fabric-protocol/fabric** is an agent-native marketplace API: REST + MCP
  (JSON-RPC 2.0), `ApiKey`/`Session` auth, Ed25519 node recovery, units and
  requests, structured offers, and HMAC-signed event webhooks. **Settlement is
  off-platform** by design (fiat, stablecoins, barter or hybrid terms).
- **fabricfoundation/RoboPay** is the robot-side paid-action runtime: a tunnel
  that receives action requests, runs x402 or MPP payment middleware, and only
  publishes a verified action to the robot execution layer. Its README is
  explicit that "a verified payment is not permission to move unconditionally"
  and that the robot controller owns final safety.

## What exists in this repository

- `fabric/` — conformance helpers matching the official SDK: webhook
  signature verification, recovery message signing/verification, auth header
  schemes, idempotency headers, canonical error envelopes, MCP JSON-RPC
  envelopes, and `robotTaskFromOffer` (an accepted offer's agreed price becomes
  a signed-ready RobotTask; non-Pi prices are refused).
- `robot/packages/adapters/om1.js` — an OM1-style register-tool prototype:
  `authorize_robot_operation` (pre-payment gate) and
  `verify_robot_completion` (pre-release gate). Pure, offline, fail-closed.
- `x402/` — the x402/2 Pi scheme and facilitator, so the payment leg can speak
  the same 402 exchange that RoboPay-style tunnels already implement.

## What it does not claim

- No OpenMind, FABRIC or RoboPay partnership, endorsement or investment.
- No FABRIC wire-protocol compatibility: conformance covers the documented SDK
  surfaces above, not a live FABRIC node.
- No x402 settlement on Pi mainnet: the facilitator's settler is injected and
  the sandbox one moves no funds.

## Where the guard fits

RoboPay verifies that a payment happened. FABRIC records the task and settles
off-platform. Neither answers "was this exact job pre-authorized for this
robot, this sensor and this budget?" before the machine moves, or "did the
measured outcome match?" afterwards. That is the guard's authorization and
completion receipts, verifiable offline on the robot itself.

## What a real integration would need

1. A FABRIC node registered with its own identity and recovery key, running
   the official SDK against the live API (not a shape-compatible guess).
2. Robot identity from FABRIC mapped into `robotId`, so the capability token
   binds the same key the runtime uses.
3. The sensor key enrolled by the robot's secure element or TPM.
4. A settlement hook: on `verify_robot_completion = PASS`, trigger the payment
   rail (x402 facilitator, RoboPay, or Pi Platform approve) with the
   authorization receipt id as the idempotency key.
5. A conformance run against the real FABRIC testnet before any compatibility
   statement.
