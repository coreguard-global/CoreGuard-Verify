---
name: coreguard-guard
description: Fail-closed payment authorization for robot and agent actions. Use before paying for or dispatching any robot task, and to verify the robot's acknowledgement and completion evidence afterwards.
---

# CoreGuard Guard

A payment-authorization guard for agents that can spend money or move
machines. The agent asks the guard; the guard answers ALLOW or BLOCK with a
signed receipt. The agent never holds the wallet key.

## When to use this skill

- Before paying an x402 challenge to trigger a robot, drone, or simulator.
- Before dispatching a paid task on a robot network (FABRIC, RoboPay-style
  tunnels).
- Before releasing payment after a task, to verify the completion evidence.
- When auditing what an agent was allowed to do and what it actually did.

## Core rule

Authorization proves permission, never execution. An authorization receipt
says "this spend was permitted"; it says nothing about whether the robot
moved. Completion is separate evidence: the robot's signed acknowledgement of
the exact dispatch, then the measured outcome.

`VERIFIED != SAFE`, `UNKNOWN != success`, `PASS != executed`.

## Tools

Exposed by the CoreGuard MCP server (stdio or HTTP):

- `authorize_robot_operation` - check caps, destination, operation, and
  robot/sensor signature; returns a signed authorization or BLOCK.
- `verify_robot_ack` - verify the robot's signed acknowledgement of the exact
  dispatched task.
- `verify_robot_completion` - verify the measured outcome before payment
  release.
- `verify_capability_token` - check a capability token and its delegation
  chain offline.
- `audit_chain` - replay the receipt chain offline.

See [references/mcp-tools.md](references/mcp-tools.md).

## How to behave on a refusal

Every tool is fail-closed. A refusal looks like:

```json
{ "allowed": false, "decision": "BLOCK", "code": "AMOUNT_EXCEEDS_POLICY" }
```

Never retry with a different payload to work around a BLOCK, never treat a
missing field, a timeout, or an unpinned key as permission, and never pay
first and ask the guard afterwards. Report the code, stop, and ask the
operator.

`HOLD`/`UNKNOWN` means the evidence is not available yet: wait or ask, do not
proceed.

## References

- [references/mcp-tools.md](references/mcp-tools.md) - tool contracts.
- [references/authorization-model.md](references/authorization-model.md) -
  capability tokens, delegation, receipts, fail-closed codes.
- [references/x402.md](references/x402.md) - the 402 payment loop and where
  the guard sits in it.

## Boundaries

Testnet/sandbox only. The guard never moves funds and never signs the
payment. It is not a wallet, an executor, or a safety controller: the robot
controller owns physical safety. No live robot hardware is required to use
the tools, but the tools prove evidence, not motion.

Pi, Pi Network and the Pi logo are trademarks of the Pi Community Company.
