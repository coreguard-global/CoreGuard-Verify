# Outreach templates

Send these through each organization's official website or contact form.
This repository does not invent email addresses: use the contact/partnership
routes published on `openmind.com`, `fabric.foundation`, `minepi.com/ventures`
and `developers.minepi.com`.

Attach `PITCH.md` (or paste `ONE-PAGER.txt`) and link the repository. Do not
attach secrets, API keys or wallet material.

## 1. OpenMind / FABRIC / RoboPay — technical pilot

Subject: Pilot proposal: pre-authorized robot spending for OM1 modes

Hello,

CoreGuard Verify is an open-source authorization layer for robot payments. An
operator signs a robot's budget (per-operation and daily ceilings, allowed
destination, expiry, sensor binding); every job gets a signed PIAR/1
authorization before payment and a signed completion proof after the work.
Payment is released only when both verify offline.

We already ship the integration surfaces: an MCP stdio server
(`robot/packages/mcp/server.mjs`), an OM1 mode JSON5 mounting it, FABRIC
conformance helpers matching your SDK (webhook HMAC, Ed25519 recovery, auth and
idempotency conventions), and an x402/2 Pi facilitator.

Proposal: a 2-4 week pilot on one OM1 mode and one paid action on Pi testnet.
Deliverable: a joint demo and a conformance report. Details and evidence:
https://github.com/coreguard-global/CoreGuard-Verify/blob/main/submissions/openmind/PITCH.md

Would you be open to a 30-minute technical call?

## 2. Pi Network Ventures / Pi developer programs — investment and listing

Subject: CoreGuard Verify — verifiable Pi payments for robots and agents

Hello,

CoreGuard Verify is a Pi testnet app that pre-authorizes robot and agent
spending with signed PIAR/1 receipts and proves completion offline. It includes
the merchant hub, evidence receipts, an x402/2 Pi payment scheme and a Robot
Payment Guard with an OM1 MCP integration. Ten tagged releases, CI green, full
test evidence in the repository.

We would like to (1) list the app in the Pi ecosystem and (2) discuss a pilot
or investment fit for the authorization layer. Our submission package and
runbook are in `submissions/pi-app/` and `docs/SUBMISSION.md`.

Could you point us to the right program or reviewer?

## 3. Incubators and ecosystem partners — short intro

Subject: Pre-authorized robot spending on Pi (pilot-ready)

CoreGuard Verify gives robots a signed spending budget and proves each job
before and after it runs. OM1 runs the robot, FABRIC records the deal, RoboPay
verifies the payment; we verify that the job was allowed and done. Open source,
tested, and pilot-ready on Pi testnet. One-pager:
https://github.com/coreguard-global/CoreGuard-Verify/blob/main/submissions/openmind/ONE-PAGER.txt

## Follow-up rules

- Send one clear ask per message: pilot, integration, funding or listing.
- Link evidence (release + evidence JSON), not adjectives.
- Never promise revenue, approval, a listing position or a partnership.
- Keep `VERIFIED != SAFE` in the thread if anyone overstates what a receipt
  proves. Credibility is the asset.
