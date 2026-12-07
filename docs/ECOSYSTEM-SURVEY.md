# Ecosystem survey: fabricfoundation + pi-apps

Status: survey complete. This records what each organisation actually contains,
where CoreGuard has something to offer, and what CoreGuard can adopt. It is a
working document, not a marketing page.

Method: GitHub API inventory of both organisations (all repositories, issues /
discussions flags, archive state), then README-level review of the repositories
that intersect our domain (payments, robotics, Pi SDKs). Re-check before acting;
the inventory changes.

## Where we already have a voice

| Repository | Post | State |
| --- | --- | --- |
| pi-apps/PiOS | PR #374 (PiOS App List) | open, awaiting Pi Core Team |
| pi-apps/pi-platform-docs | Issue #651 (verify before complete) | open |
| fabricfoundation/RoboPay | Issue #133 (signed dispatch/ack) | open |
| fabricfoundation/skills | Issue #2 (authorize before paying) | open |
| Fabric-Protocol/fabric | Issue #5 (execution attestations) | open |
| OpenMind/OM1 | none possible | archived since Nov 2026 |

Discussions are disabled in every target except `pi-apps/pailot-for-pi`
(unrelated) and the archived `OpenMind/OM1`. Issues are the only surface.

## fabricfoundation (4 repositories)

| Repository | What it is | Our move |
| --- | --- | --- |
| RoboPay | Robot/simulator/camera tunnel client for the Fabric network | Issue #133: signed `TASK_DISPATCH` / `TASK_ACK` contract |
| skills | Agent Skill that teaches an agent to pay an x402 challenge and trigger a robot | Issue #2: bounded authorization before payment |
| XRPL-robot-communication | XRPL x402 robot gateway; fail-closed payment → action envelope | Read-only reference; their safety framing matches ours |
| Aeon-robot-communication | AEON/BNB x402 robot gateway, same shape | Read-only reference |

What is genuinely valuable there: both robot gateways state the same safety
property we do ("missing, failed, expired, mismatched or replayed payment → no
action"). Their `skills` package also defines the Agent Skill format
(`SKILL.md` + `references/`) that agents load on demand.

## pi-apps (about 50 repositories)

Grouped by what matters to us:

| Group | Repositories | Relevance |
| --- | --- | --- |
| Platform docs | pi-platform-docs | Issue #651 already open |
| Listing | PiOS | PR #374 already open |
| Backend SDKs | pi-nodejs, pi-python, pi-ruby, pi-php, pi-rust, pi-csharp, pi-go, pi-blazor | Reference for our Pi Platform client; parity targets for our independent verifiers |
| Frontend SDKs | pi-sdk-js, pi-sdk-nextjs, pi-sdk-express, pi-sdk-react, pi-sdk-rails, pi-sdk-django, pi-sdk-lite | Browser-side wallet-guard integration points |
| Guide | pi-sdk-integration-guide | The A2U building-block checklist our client should be audited against |
| Demo | demo | Canonical auth + payment flows; compare with our `demo.html` judge flow |
| Explorers | pi-explorer, ExplorePi, door | Independent cross-check for Horizon read-back |
| Commerce/apps | map-of-pi, SilkRoad, shop-online, tokenization-on-pi, LatinChain and others | Potential integrators once #651 lands |

No new issue is warranted in the SDK repos yet. We already have an open docs
issue in the same organisation, and an unrequested issue per repository would
be noise, not signal. The next step there is a real contribution: a
"verify before complete" example checked against `pi-sdk-integration-guide`.

## Licensing constraint

`PiNetwork/PiRC` is published under the PiOS License, and `PiOS` itself is
PiOS-licensed. Code from those repositories cannot be copied into this MIT
repository. Adopt *ideas and conventions* only, or check each repository's
license before reusing any code.

## What CoreGuard can adopt

Priority order, all local to this repository:

1. **Agent Skill packaging.** Mirror `fabricfoundation/skills` and ship our
   guard as `SKILL.md` + `references/` beside the MCP servers, so agents can
   load it in the same way. The MCP tools already exist; this is packaging.
2. **x402 header vocabulary.** Align our x402 module with the documented
   `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` loop so our facilitator drops into
   Fabric's robot payment flow without translation.
3. **Platform client audit.** Walk `pi-sdk-integration-guide` step by step
   against `packages/pi` and record every divergence in `docs/STATUS.md`.
4. **Demo flow parity.** Diff our `demo.html` intent → authorize → complete →
   replay → anchor flow against `pi-apps/demo`'s FLOWS.md.
5. **Explorer cross-check.** Use `pi-explorer` / `door` as an independent
   second source for a handful of Horizon reads.
6. **Verifier parity.** Our Python verifier is already independent; the
   `pi-python` / `pi-ruby` packages are reference consumers to test it against.

## What we will not do

- No mass-opening of issues across the organisations.
- No pull request without an invited change or a maintainer request.
- No claim of partnership, endorsement, funding or inclusion in any of these
  projects. Being listed or merged is a decision those maintainers make.

Pi, Pi Network and the Pi logo are trademarks of the Pi Community Company.
