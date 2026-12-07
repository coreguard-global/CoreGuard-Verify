# Authorization model

## Two kinds of evidence

1. **Authorization** - signed permission: this operation, this amount, this
   destination, this robot, inside this window and these caps. Proves
   permission only; `executionProof: NOT_INCLUDED`.
2. **Completion** - signed evidence of what actually happened: the robot's
   acknowledgement of the exact dispatch, then the measured outcome.
   Payment release depends on this, not on the authorization.

Keeping them apart is the point. An approval is not a payment, and a payment
is not a completed task.

## Capability tokens and delegation

- A capability token grants a scope: operations, amount caps, destination
  allowlist, validity window.
- Delegation goes operator -> fleet -> robot and may only **attenuate**: a
  delegate can never gain more scope than its parent.
- Revocation is signed and checked offline.
- Offline bundles carry the evidence; sync is idempotent.

## Fail-closed decisions

| Decision | Meaning | Agent action |
| --- | --- | --- |
| `ALLOW` | Evidence satisfied every check. | Proceed with exactly the authorized operation. |
| `BLOCK` | A check failed or input was malformed. | Stop. Report the code. Do not retry with a workaround. |
| `HOLD` | Evidence is temporarily unavailable (for example ledger lag). | Wait and retry the same request; never treat as success. |
| `UNKNOWN` | The answer could not be established. | Stop and ask the operator. |

## Replay and binding

Each receipt is digest-chained and bound to the exact intent. A receipt for
one payment id, amount, destination, or robot cannot authorize another. The
x402 payment id is bound into the authorization so a swapped or replayed
payment cannot authorize a different action.

## What the guard does not do

- It does not hold, move, or custody funds.
- It does not sign the payment transaction.
- It does not control motors or certify physical safety.
- It does not claim mainnet execution.
