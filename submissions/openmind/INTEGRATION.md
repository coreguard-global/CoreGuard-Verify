# Technical integration proposal

Three integration points, each with what we bring and what we need.

## 1. OM1 (robot runtime)

**What we bring**

- `robot/packages/mcp/server.mjs` — an MCP stdio server with
  `authorize_robot_operation`, `verify_robot_completion`,
  `verify_capability_token`, `audit_chain`.
- `submissions/om1/coreguard_guard_modes.json5` — a mode using OM1's
  `mcp_servers` schema (`transport: stdio`, `command`, `args`, `env`).

**What we need**

- A review of the mode schema against the current OM1 release.
- A recommended MCP skill slot (or a docs page) so operators can find it.
- A test robot or simulator run to confirm the tool-call shape end to end.

## 2. FABRIC (marketplace, identity, settlement terms)

**What we bring**

- `fabric/` — conformance helpers matching the official SDK: webhook HMAC
  verification, Ed25519 node recovery, `ApiKey`/`Session` auth, idempotency
  headers, canonical error envelopes, MCP JSON-RPC envelopes.
- `robotTaskFromOffer` — an accepted offer's agreed PI price becomes a
  signed-ready RobotTask, with provenance kept outside the signed task.

**What we need**

- Confirmation of the offer/unit fields a seller sees at acceptance, so the
  mapping uses your real objects instead of our normalized inputs.
- A testnet node identity to run a live acceptance flow.
- Agreement on where the guard's receipts should be linked (offer metadata,
  event payload or a separate record).

## 3. RoboPay (paid-action runtime)

**What we bring**

- `x402/` — the x402/2 Pi scheme (`exact`, `upto`), a facilitator with
  `/verify` and `/settle`, resource-server middleware and paying clients, all
  tested offline.
- The guard's authorization receipt can be the idempotency key of the paid
  action: one authorization, one action, one settlement.

**What we need**

- The tunnel's action request/response shape (the Go side) to align the
  middleware.
- A decision on whether the guard runs inside the tunnel or beside it before
  the robot controller sees the action. Our view: before, because the
  controller must never receive an unverified payment as permission to move.
- A testnet payee and a simulator run.

## Security boundaries we keep

- The robot's sensor key never leaves the robot; the guard server never holds a
  Pioneer key.
- A verified payment is never permission to move: the robot controller keeps
  final safety.
- Every refusal is explicit (`BLOCK` with a reason); there is no "maybe".

## Open questions

1. Which Pi network should the pilot settle on: testnet only, or mainnet after
   approval?
2. Who owns the operator identity in the pilot: FABRIC node, OM1 device or the
   guard's capability token issuer?
3. What is the evidence retention requirement for partners: append-only
   forever, or a signed archive window?

`VERIFIED != SAFE`.
