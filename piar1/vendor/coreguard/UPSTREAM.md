CoreGuard — upstream reuse map
==============================

Upstream: https://github.com/coreguard-global/CoreGuard
Commit:   e3046b828264a5cbdf14c892251f493e3501fafa (2026-12-04)
License:  MIT

This repository does not copy CoreGuard packages wholesale. The deterministic
parts were ported into `packages/core` with Pi-specific types, then covered by
new tests. The mapping below is the audit trail.

Ported (adapted)
----------------

packages/canonical/index.js + packages/canonical/uint.js
  -> packages/core/src/canonical.js, packages/core/src/uint.js
  Kept: sorted-key canonical JSON, safe-integer failure rules, uint256
  canonical decimal strings, securityUint.
  Changed: addresses are Stellar StrKey strings, never lowercased hex; added
  a NUL separator to domain hashing (`domain || 0x00 || canonicalJson`).

packages/policy/index.js
  -> packages/core/src/policy.js
  Kept: closed rule set, fail-closed unknown rules, string amounts.
  Changed: reduced to the rules observable on a Pi payment (asset, amount cap,
  destination). EVM rules (selector, gas, slippage, oracle) are not carried.

packages/stellar/presign.mjs (PSAR/1)
  -> packages/core/src/receipt.js, packages/core/src/binding.js
  Kept: exact-byte XDR fingerprint, digest -> signature order, issuer pinning,
  fail-closed reason codes, "execution proof NOT_INCLUDED" in every result.
  Changed: PIAR/1 schema, Pi networks, Ed25519-only issuer, added the PAYMENT
  binding (intent hash) and policy enforcement.

packages/stellar/index.mjs (Horizon adapter)
  -> packages/pi/src/horizon.js
  Kept: read-only Horizon access pattern.
  Removed: submit, mainnet executor, transaction builder, agent surfaces.

docs/verify-receipt.mjs + docs/verify-page.mjs
  -> packages/verify + apps/verify
  Kept: browser-side verification and share-link UX.
  Changed: PIAR/1 bundle, pinned-key UX, no trust-on-first-use by default.

Not carried
-----------

packages/pi-network        (DRY_RUN / PLAN_ONLY stub)
packages/pi-killer         (thin wrapper)
packages/coreguard-trinity (DRY_RUN facade)
packages/agent-commerce    (separate product, 16k+ LOC)
packages/x402, zk-privacy, saas-gateway, peoples-court, escrow, recovery,
webhook, EVM/Soroban/Stellar-agent surfaces: out of scope for Pi payments.

Why not reuse packages/crypto
-----------------------------
CoreGuard's crypto package signs with P-256. Pi is Ed25519. The issuer here
uses Node's Ed25519, and the verifier uses the vendored pure-JS Ed25519
implementation. Reusing P-256 code would have produced a valid-looking but
wrong signature scheme.
