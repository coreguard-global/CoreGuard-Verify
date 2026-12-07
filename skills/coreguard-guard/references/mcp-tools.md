# MCP tool contracts

Transport: MCP over stdio (`robot/packages/mcp/server.mjs`) or HTTP
(`robot/packages/mcp/http-server.mjs`, sessions + SSE + optional Bearer auth).

All tools return JSON. Decision fields are stable:

| Field | Meaning |
| --- | --- |
| `allowed` | `true` only on ALLOW. Anything else is a refusal. |
| `decision` | `ALLOW`, `BLOCK`, `HOLD`, or `UNKNOWN`. |
| `code` | Machine-readable reason on refusal. |
| `receipt` | Signed evidence, when one was issued. |

## authorize_robot_operation

Checks a proposed paid operation against the capability token, policy caps
(per operation and per day), destination, operation type, and the robot or
sensor signature. Returns a signed PIAR/1 authorization receipt on ALLOW.

The authorization carries `executionProof: "NOT_INCLUDED"` by design.

## verify_robot_ack

Verifies the robot's signed acknowledgement (`TASK_ACK`) against the exact
`TASK_DISPATCH`: pinned robot key, signature over the canonical core, digest
binding, robot id, and freshness window. A forged, stale, mismatched, or
malformed ack is a BLOCK.

## verify_robot_completion

Verifies the measured outcome of a task before payment release. Completion is
bound to the authorization; an authorization alone can never satisfy this
tool.

## verify_capability_token

Verifies a capability token offline: issuer pinning, expiry, scope, and the
delegation chain from operator to fleet to robot with attenuation at each
step. A revoked or over-attenuated chain is a BLOCK.

## audit_chain

Replays a receipt chain offline and reports each link: authorization,
dispatch, ack, completion. Read-only; issues no new evidence.

## Failure policy

Malformed input, wrong field sets, bad signatures, expired or unpinned keys,
unavailable dependencies, empty evidence, and unconfigured tunnels are
refusals (BLOCK), never passes. The tools never fall back to a permissive
default.
