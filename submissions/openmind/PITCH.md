# CoreGuard Verify × OpenMind / FABRIC / RoboPay

A partnership, integration and funding proposal. Written to be read in one
sitting by an OpenMind engineer or an investor.

## The one sentence

Robots are getting wallets and skills faster than they are getting
**spending authority with proofs**. CoreGuard Verify is that layer: a robot's
budget is signed before it acts, and its measured outcome is sealed before
money is released.

## The problem

The machine economy already has three of the four pieces:

| piece | who has it today |
| --- | --- |
| coordination and skills | OM1 |
| marketplace, identity, settlement terms | FABRIC |
| paid-action runtime and payment verification | RoboPay (x402 / MPP) |
| **pre-authorized spending with an offline proof** | **nobody, as far as this repo can verify** |

A payment rail proves that a payment happened. A task system records that a
task exists. Neither answers, before the robot moves:

- was this exact job authorized for this robot, this sensor and this budget?
- does the measured outcome match the thing that was authorized?
- can the answer be checked **on the robot**, with no server in the loop?

## The product

**Robot Payment Guard** (`robot/` in the repository):

1. **Capability token** — the operator signs a task: robot id, operation,
   allowed destination, per-operation and daily ceilings, expiry, and the
   sensor key that must sign measurements.
2. **Authorization receipt** — before payment, a PIAR/1 receipt binds the
   exact payment intent (network, amount, destination, memo) after checking
   both ceilings and the sensor-signed measurement.
3. **Completion receipt** — after the work, the sensor signs the measured
   outcome and the guard countersigns it, linked to the authorization digest
   and inside its window.
4. **Release rule** — payment only when both receipts verify. Offline.

Everything is a closed, canonical object: an unknown field, a tampered value,
an expired window or an over-limit amount is a `BLOCK`, never a pass.

## Why it is complementary, not competitive

We do not build a robot OS, a marketplace or a payment rail.

- OM1 runs the robot → we give its actions a bounded, signed budget.
- FABRIC negotiates the deal and settles off-platform → we authorize the
  robot's side of that settlement and keep the evidence.
- RoboPay verifies the payment → we verify that the payment was *allowed* and
  that the work it paid for was *done*.

The integration surface is small and already demonstrated in this repository:
MCP servers over stdio and HTTP (`robot/packages/mcp/`) and an OM1 mode JSON5
(`submissions/om1/coreguard_guard_modes.json5`).

## What exists today (v0.9.0)

All of it is public, tested and released:

| evidence | result |
| --- | --- |
| end-to-end product checks | 269 passed, 0 failed |
| Robot Payment Guard tests | 106 passed, 0 failed |
| x402 Pi scheme + facilitator + middleware + clients + batch | 32 passed, 0 failed |
| FABRIC conformance (official SDK cross-check) | 25 passed, 0 failed; vectors byte-identical with the official SDK |
| Python robot verifier (stdlib only) | 16 passed, 0 failed against JS-generated vectors |
| PIAR/1 authorization layer | 74 passed, 0 failed |
| storage backends | JSON, SQLite lease and Postgres/Supabase RLS covered in CI |
| submission package validator | 29 checks, 0 failed |

Ten releases (`v0.1.0` → `v0.9.0`, including `v0.4.1`), each with CI green and a machine-readable
evidence JSON. No custody, no mainnet claim, no partnership claimed.

## The ask

Three options, smallest first:

1. **Technical pilot (2–4 weeks)**: one OM1 mode and one RoboPay-style paid
   action on Pi testnet, where the guard authorizes before payment and
   verifies completion before release. Deliverable: a joint demo plus a
   conformance report.
2. **Integration**: guard listed as a recommended OM1 MCP skill and an
   optional RoboPay pre-authorization step. We maintain it; you review it.
3. **Funding / incubation**: to grow the team, run a security review and
   bring the Pi settlement path to production. We are open to a FABRIC
   ecosystem grant, an incubation slot or an equity investment.

## Business model (how it earns)

- Per-verified-action fees for the hosted guard service.
- SaaS for the merchant/operator dashboard (Supabase + Lovable frontend).
- OEM licensing of the offline verifier to robot manufacturers.
- Audit and attestation reports.

No revenue is claimed today. The model is stated so the ask is concrete.

## Why now

Pi Network Ventures invested in OpenMind; RoboPay already ships x402 paid
actions; FABRIC already has robot identity and settlement terms. The missing
piece is the authorization proof between the robot and the wallet. The window
to own that layer is now.

## Contact

Repository: https://github.com/coreguard-global/CoreGuard-Verify

`VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != success`. We say the same thing
to a partner as we say in the code.
