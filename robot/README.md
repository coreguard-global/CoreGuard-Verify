# Robot Payment Guard — RPG/1

Robots don't pay for _promises_. They pay for **executed, proven work.**

Robot Payment Guard makes that literal: every robot task ships with a signed
authorization *before* money moves, and a signed completion proof *after* the
work is done — both chained, both verifiable offline, both bound to the robot's
identity and its sensors.

```
RobotTask (capability: what, where, how much, how long)
  └─► AuthorizationReceipt  — signed PIAR/1 (operation + sensorBinding), before payment
        └─► the robot does the work
              └─► CompletionReceipt — signed proof of the exact output,
                                       linked to the authorization digest
                    └─► payment is released only when both receipts verify
```

If any link breaks — tampered task, over-limit amount, replayed estimate,
expired window, invalid sensor signature, a completion that does not match its
authorization — the guard refuses. Fail closed, always. A verifier exception is
a refusal, not a pass. `VERIFIED != SAFE`.

## Why this layer exists

| layer | proves | does not prove |
| --- | --- | --- |
| x402 / RoboPay-style rails | a payment payload was presented and settled | that the task was authorized in advance, or within a budget |
| FABRIC-style task verification | a task record exists | that a human-authorized spending cap was respected |
| **Robot Payment Guard** | the task was pre-authorized for exactly this robot, sensor, operation and amount, and the measured outcome matches | that the physical work was correct (a sensor can be fooled) |

Payment rails settle money. Task systems record work. The Guard proves
**permission** — the missing link between a robot and a wallet.

## The three receipts

### 1. Capability token

The operator signs a `RobotTask`:

| field | meaning |
| --- | --- |
| `robotId`, `operation` | the exact robot and work it may be paid for |
| `destination` | the only Pi address it may spend to (`*` = any) |
| `amountMaxPerOperation` | hard ceiling per job (decimal string) |
| `amountMaxPerDay` | hard ceiling per day |
| `maxTtlSeconds`, `issuedAt`, `expiresAt` | a fixed validity window (≤ 30 days) |
| `sensorPublicKeyHex` | the sensor key that must sign measurements and outcomes |

### 2. Authorization

`authorizeOperation()` checks the token, the operation, both ceilings, the
destination and the sensor-signed measurement, then issues a PIAR/1 receipt over
the exact payment intent. The envelope stores the task, the intent and the
receipt, so `verifyAuthorization()` can rebuild the intent and re-verify the
receipt offline against pinned keys.

### 3. Completion

`issueCompletion()` has the robot's sensor sign the measured outcome; the guard
countersigns. The completion is linked to the authorization digest and receipt
id, and its window must sit inside the authorization window.
`verifyCompletion()` re-checks the outcome digest, both signatures, the link and
the window. Payment is released only on PASS.

`auditChain()` verifies a whole day of authorizations and totals them against
the daily ceiling, so an operator can prove a fleet stayed in budget.
`createRedactedAuthorization()` shares a redacted copy (holder-signed
manifest, salted commitments for hidden fields, full reveal for auditors) —
attested redaction for sharing, not zero-knowledge privacy.

## Quick start

```bash
npm --prefix robot test     # 117 tests (task, guard, replay, completion, delegation, device-key-bound mandate execution, sync, anchor, disclosure, ZK range + issuer-attested + guard-signed ZK binding + PQ hybrid signatures + PQ seal, OM1 adapter, MCP stdio + HTTP/SSE, pilot, fuzz)
npm --prefix robot run demo # one task: authorize -> complete -> audit, offline
```

## MCP server (stdio and HTTP)

OM1 can mount the guard either way:

```bash
npm --prefix robot run mcp       # stdio
npm --prefix robot run mcp:http  # HTTP MCP: sessions + SSE stream on /mcp
```

The HTTP transport takes `PI_MCP_HTTP_PORT`, `PI_MCP_HTTP_HOST` and an optional
`PI_MCP_HTTP_KEY` (then every request needs `Authorization: Bearer <key>`).
Both transports share the same fail-closed tools; an OM1 mode using
`transport: "http"` is in `submissions/om1/coreguard_guard_modes.json5`.

## CLI

```bash
node robot/scripts/guard.mjs issue-token \
  --key operator.seed --params task.json --out token.json

node robot/scripts/guard.mjs authorize \
  --token token.json --request request.json \
  --issuer guard.seed --operator-pub operator.pub --out authorization.json

node robot/scripts/guard.mjs verify --file authorization.json --guard-pub guard.pub

node robot/scripts/guard.mjs complete \
  --authorization authorization.json --outcome outcome.json \
  --sensor sensor.seed --issuer guard.seed --out completion.json

node robot/scripts/guard.mjs audit --file chain.json --guard-pub guard.pub
```

Keys are read from files, never from argv.

## OM1 adapter (prototype)

`packages/adapters/om1.js` exposes the guard as OM1-style register tools
(`authorize_robot_operation`, `verify_robot_completion`). It is a prototype
bridge, **not** an OpenMind integration or partnership claim. See
`docs/FABRIC-INTEGRATION.md` for what a real integration would still need.

## Scope

Testnet/sandbox only. No custody, no mainnet claim. Authorization proves
permission, never execution of a payment (`executionProof: NOT_INCLUDED`).
A completion proves who measured what and when — not that the physical work was
correct. `VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != success`.
