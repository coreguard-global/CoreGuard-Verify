# Official surfaces — what is built, what needs the outside world

Every official surface this project touches, with its literal state. If a line
here and a marketing sentence disagree, this file wins.

Status legend:

- **BUILT** — implemented in this repository and covered by a test or a demo.
- **EXTERNAL** — needs hardware, a mobile app, an account or a network we do
  not have here. The code path exists; the live run does not.
- **NOT_PUBLIC** — the official surface exists but its contract is not public
  or not verifiable here, so nothing was invented to fill the gap.
- **NOT_IMPLEMENTED** — deliberately out of scope, with the reason.

`VERIFIED != SAFE`, `PASS != SAFE`, `UNKNOWN != success`.

## Pi Network

| surface | official source | state here | where |
| --- | --- | --- | --- |
| Pi SDK (browser `window.Pi`) | `https://sdk.minepi.com/pi-sdk.js` | **BUILT** — loaded on the app/merchant pages and wrapped once; `Pi.init` once; `authenticate`/`createPayment` only inside Pi Browser; CSP allows exactly the Pi origins | `public/js/pi-sdk.js`, `server/index.mjs` |
| Pi Browser | Pi mobile app | **EXTERNAL** — the app runs inside it; this environment cannot. Detection is by user agent and gates every SDK action | `public/js/pi-sdk.js` |
| Pi Wallet | inside Pi Browser | **EXTERNAL** — the Pioneer's wallet approves and signs; the server never holds a Pioneer key or seed | `public/js/pay.js` |
| Pi Authentication | `Pi.authenticate(scopes, onIncompletePaymentFound)` + `GET /v2/me` | **BUILT** — scopes `username`, `payments`, `wallet_address`; the server verifies the access token with `/v2/me` and issues its own signed session | `public/js/*`, `server/pi.mjs`, `POST /api/session` |
| Pi Payments (U2A) | `Pi.createPayment` + Platform API approve/complete/cancel | **BUILT** — approve only after an ALLOW decision, completion requires platform evidence, cancel only before settlement, interrupted payments resume instead of double-charging | `server/index.mjs`, `server/pi.mjs` |
| Incomplete payments | `onIncompletePaymentFound` + `GET /payments/incomplete_server_payments` | **BUILT** (transport) — the SDK callback resumes the payment; the server is idempotent | `server/pi.mjs`, `public/js/pay.js` |
| App-to-user payments (A2U) | `POST /payments` | **BUILT** — transport plus `POST /api/payments/a2u` behind `PI_A2U_ENABLED=1`, store-owner session only, per-payment and per-day caps, sealed receipt | `server/pi.mjs`, `server/index.mjs` |
| Horizon read-back | Pi Horizon (testnet) | **BUILT** — `PI_HORIZON_VERIFY=1` independently confirms txid, payee and amount after completion; unconfirmed payments become UNKNOWN, never ALLOW | `server/horizon.mjs`, `POST /api/payments/complete` |
| Pi Ads (rewarded) | `Pi.Ads` + Platform API ad status | **BUILT** — `POST /api/ads/verify` asks Pi's mediator whether the ad truly paid out (`rewardedAdStatus`); the client's word is never trusted; the `LIVE` path needs `PI_API_KEY` | `server/pi.mjs`, `server/index.mjs` |
| Unified execution assurance | this product (over the Pi surfaces above) | **BUILT** — `cg-assurance/1` links intent commitment, signed authorization proof, execution commitment, settlement evidence and verification result into one recomputable case, with durable nonces/idempotency and a server-side Pi adapter (allowlist + amount ceiling); `cg-proof/1` signs Merkle inclusion over evidence (not ZK) | `server/assurance.mjs`, `server/assurance-store.mjs`, `server/pi-adapter.mjs`, `server/proof-backend.mjs`, `docs/UNIFIED-ASSURANCE.md` |
| Pi Developer Portal / Web Console | developers.minepi.com | **EXTERNAL** — app registration, domain validation and API keys live there; configured through env. The listing package is prepared in `submissions/pi-app/` | `docs/SUBMISSION.md` |
| Pi Developer MCP server | announced by Pi for its Developer Web Console | **NOT_PUBLIC** — no public endpoint or tool list could be verified, so nothing was integrated or claimed | — |
| Official Pi npm package | none | **NOT_PUBLIC** — the npm name `pi-sdk` belongs to an unrelated "Pay Insights SDK", so this repo uses only Pi's official browser script and Platform API | — |

## OpenMind / FABRIC / RoboPay

| surface | official source | state here | where |
| --- | --- | --- | --- |
| FABRIC REST/MCP conventions | `fabric-protocol/fabric` SDK | **BUILT** — webhook HMAC, recovery Ed25519, `ApiKey`/`Session` auth, idempotency, error envelopes, MCP JSON-RPC, event polling | `fabric/` |
| FABRIC conformance | official SDK | **BUILT** — recorded official vectors plus a live cross-check that runs the official SDK and compares byte for byte | `fabric/scripts/conformance.mjs` |
| Python robot verifier | ROS2/RoboPay-side Python | **BUILT** — stdlib-only verifier with full parity for capability tokens, completions, PIAR/1 receipts, delegation chains (with revocation), offline bundles, and the RoboPay dispatch/tunnel-ack contract, checked against JS-generated vectors (21 tests, including the CG-ATTEST/1 merchant attestation) | `python/robot_verify.py` |
| FABRIC live node | FABRIC network | **EXTERNAL** — needs an identity and an account on the network | `fabric/README.md` |
| Offer → robot task | FABRIC marketplace | **BUILT** — an accepted PI-priced offer becomes a signed-ready RobotTask; provenance stays outside the signed task | `fabric/packages/core/src/offer-task.js` |
| OM1 runtime | OpenMind OM1 | **EXTERNAL** — the register-tool adapter and the MCP servers (stdio and stateless HTTP) are built and tested; no OM1 runtime or robot is available here | `robot/packages/adapters/om1.js`, `robot/packages/mcp/` |
| OM1 mode package | OpenMind OM1 docs (`new_mode.md`, MCP integration) | **BUILT** — a mode JSON5 that mounts the guard MCP server over stdio; the submission package is validated by `npm run check:submission` | `submissions/om1/` |
| RoboPay tunnel | `fabricfoundation/RoboPay` (Go) | **EXTERNAL transport, BUILT gate + ack loop + HTTP tunnel client** — the tunnel runs beside ROS2 on robot hardware; the code-side dispatch gate refuses to build a dispatch unless the guard authorization verifies PASS, and the pipeline refuses completion until the robot's signed acknowledgement of the exact dispatch verifies (digest binding, robot key, freshness). `createHttpRoboPayTunnel` is the client side of that contract (POST dispatch → signed ack; typed transport failures) | `robot/packages/adapters/robopay.js`, `robot/docs/FABRIC-INTEGRATION.md` |
| FABRIC offer → robot execution pipeline | FABRIC marketplace + OM1 tools | **BUILT** — one fail-closed run: offer→task→token→OM1 authorize→RoboPay dispatch→signed tunnel ack→completion verify, emitting HMAC-signed FABRIC events at each transition and delivering them to the configured FABRIC webhook endpoint (delivery failure surfaces as BLOCK); over-cap/non-PI inputs BLOCK with no dispatch | `robot/packages/adapters/robotics-pipeline.js`, `npm run demo:robotics` |
| Partnership / investment | OpenMind, Fabric, Pi Ventures | **NONE CLAIMED** — no partnership, endorsement or funding exists or is claimed. The proposal pack (pitch, integration proposal, one-pager, outreach templates) is prepared and validated, not sent | `submissions/openmind/`, `robot/docs/FABRIC-INTEGRATION.md` |

## x402

| surface | official source | state here | where |
| --- | --- | --- | --- |
| Pi scheme (`exact`, `upto`) | x402 v2 spec | **BUILT** — amounts in stroops, closed field sets, PIAR/1 authorization as the payload | `x402/packages/core/src/pi-scheme.js` |
| Facilitator (`verify`, `settle`) | x402 v2 spec | **BUILT** — replay reservation released on failure, injected settler | `x402/packages/core/src/facilitator.js` |
| Headers + 402 challenge | x402 v2 spec | **BUILT** — `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE` | `x402/packages/core/src/headers.js` |
| Resource-server middleware | x402 v2 spec | **BUILT** — challenge, verify, handler, settle only after success | `x402/packages/core/src/middleware.js` |
| Facilitator HTTP surface + client | x402 v2 spec | **BUILT** — `/verify`, `/settle`, local and remote | `x402/packages/core/src/middleware.js` |
| Paying client | x402 v2 spec | **BUILT** — one signed retry on 402, signer may decline | `x402/packages/core/src/client.js` |
| Server routes | this product | **BUILT** behind `PI_X402=1` — challenge priced from the book, verify, sandbox-only settle | `server/index.mjs` |
| Live Pi settlement | Pi Platform | **NOT_IMPLEMENTED** — a live server answers `501 X402_LIVE_SETTLEMENT_NOT_CONFIGURED`; no transfer path is claimed | `server/index.mjs` |
| EVM/SVM schemes | x402 ecosystem | **NOT_IMPLEMENTED** — this is the Pi scheme; other networks are not claimed | `x402/README.md` |
| `batch-settlement` scheme | x402 v2 spec | **BUILT (facilitator-level)** — `settleBatch` validates every item first (one invalid or duplicate refuses the whole batch), then settles sequentially; no on-chain batch transfer is claimed, because Pi defines none | `x402/packages/core/src/facilitator.js`, `POST /api/x402/settle-batch` |

## Post-quantum / quantum

| surface | official source | state here | where |
| --- | --- | --- | --- |
| XMSS-SHA2 signatures (hash-based, stateful) | RFC 8391 / NIST SP 800-208 | **BUILT** — WOTS+ + Merkle tree over SHA-256, persist-before-release state file, exhaustion refuses | `pq/src/xmss.js`, `docs/POST-QUANTUM.md` |
| Hybrid Ed25519+XMSS signing | this product (AND combiner) | **BUILT** — both signatures must validate over a key-bound preimage; robot authorizations carry it as a sidecar | `pq/src/hybrid.js`, `robot/packages/core/src/robot-pq.js` |
| ML-KEM (FIPS 203) | NIST FIPS 203 | **BUILT** — pure-JS ML-KEM-512/768/1024 validated byte-for-byte against NIST ACVP vectors; hybrid seal AND-combines it with X25519 + AES-256-GCM for PQ confidentiality | `pq/src/mlkem.js`, `pq/src/seal.js` |
| ML-DSA (FIPS 204) | NIST FIPS 204 | **BUILT** — pure-JS ML-DSA-44/65/87 validated byte-for-byte against NIST ACVP vectors; Ed25519+ML-DSA hybrid signer available; native runtime support still probed honestly | `pq/src/mldsa.js`, `pq/src/hybrid.js`, `pq/src/runtime.js` |
| SLH-DSA (FIPS 205) | NIST FIPS 205 | **BUILT** — pure-JS SLH-DSA (SHA2 + SHAKE, all 12 sets): ACVP-validated keygen for every set, deterministic sign/verify for 128s; Ed25519+SLH-DSA hybrid available. -s signing takes seconds in pure JS | `pq/src/slhdsa.js`, `pq/src/hybrid.js` |
| XMSS^MT hypertree | RFC 8391 section 4.2 | **BUILT** — d layers of h/d trees, all eight SHA2-256 sets (20/2 through 60/12) with their real OIDs, index up to 2^60, burn-before-sign and state-file persist-before-release | `pq/src/xmssmt.js`, `docs/POST-QUANTUM.md` |
| BNPL plan seal (Ed25519 + ML-DSA-65) | FIPS 204 / this product | **BUILT** — every quote's canonical plan JSON carries both signatures; `POST /api/bnpl/pq/verify` returns PASS only when both and the plan digest hold; one changed byte is BLOCK | `server/pq-plan.mjs`, `web/src/pages/BnplPage.tsx` |
| QKD ("quantum encryption" hardware) | quantum-optical systems | **NOT_CLAIMED** — physical photon channels/detectors; software cannot provide them. A fail-closed adapter contract refuses to run without hardware | `pq/src/qkd.js`, `pq/src/runtime.js` |
| Post-quantum TLS in transit | hybrid TLS group (X25519MLKEM768) | **EXTERNAL** — TLS ends at the hosting proxy, so this application cannot choose its key-exchange group, and Node 22 / OpenSSL 3.0 here has no ML-KEM. Application payloads can already be sealed with the PQ hybrid (`pq/src/seal.js`) before they leave the process | `docs/POST-QUANTUM.md` |

## What "everything official" would still require

1. A Pi Browser session with a real Pioneer account and wallet, for the
   browser SDK paths.
2. A registered Pi app with a Server API Key and mainnet approval, for live
   settlement and A2U.
3. A FABRIC identity on the network, for a live node instead of conformance.
4. Robot hardware with ROS2/Isaac Sim, for RoboPay and OM1 execution.
5. Public documentation of Pi's Developer MCP tools, if they are meant to be
   integrated.

None of those are software gaps in this repository. They are accounts,
hardware and permissions that only their owners can grant.
