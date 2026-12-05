# Reuse map

Upstream: [coreguard-global/CoreGuard](https://github.com/coreguard-global/CoreGuard)
Pinned commit: `e3046b828264a5cbdf14c892251f493e3501fafa`
License: MIT. The full audit trail is in
[vendor/coreguard/UPSTREAM.md](../vendor/coreguard/UPSTREAM.md).

| Upstream area | Here | What changed |
| --- | --- | --- |
| `packages/canonical` | `packages/core/src/canonical.js`, `uint.js` | sorted-key canonical JSON, safe-integer rules, uint256 strings, NUL-separated domain hashing |
| `packages/policy` | `packages/core/src/policy.js` | reduced to ASSET / AMOUNT_MAX / DESTINATION; Pi amount rules; fail-closed schema |
| `packages/stellar/presign.mjs` (PSAR/1) | `packages/core/src/receipt.js`, `binding.js` | PIAR/1 schema, Pi networks, Ed25519-only issuer, PAYMENT binding, policy enforcement, exact-XDR fingerprint |
| `packages/stellar/index.mjs` | `packages/pi/src/horizon.js` | read-only reads only; submit, executor and transaction builder removed |
| `docs/verify-receipt.mjs`, `docs/verify-page.mjs` | `packages/verify`, `apps/verify` | `#v1.` bundle, pinned-key UX, no trust-on-first-use by default |
| `packages/crypto` | not reused | upstream P-256 does not match Pi's Ed25519; Node Ed25519 + vendored verify-only Ed25519 used instead |

## Deliberately not carried

`packages/pi-network` (stub), `packages/pi-killer` (wrapper),
`packages/coreguard-trinity` (dry-run facade), `packages/agent-commerce`,
`packages/x402`, zk-privacy, SaaS gateway, people's court, escrow, recovery,
webhook, EVM/Soroban surfaces and all marketing pages.

## Vendored PiProof

`vendor/piproof/web-ed25519.js` is a verify-only pure-JS Ed25519 + SHA-512
implementation from [EslaM-X/piproof](https://github.com/EslaM-X/piproof). It
remains under the PiOS License. PIAR/1 does not import PiProof's canonical
encoder, registry, nonces, passports, escrow, court or policy modules. The
repository owner confirmed ownership and permission to include this file.
