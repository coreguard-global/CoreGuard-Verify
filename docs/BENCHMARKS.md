# Benchmarks — Robot Payment Guard and x402 Pi facilitator

Local measurements, not a production guarantee. Reproduce with:

```bash
node robot/scripts/bench.mjs --n 300
```

Method: warm-up call excluded, fixed iteration count, `performance.now()`
around the loop only. Signing uses `node:crypto`; verification uses the
vendored pure-JS Ed25519 implementation that ships for Pi Browser
compatibility, which dominates the cost.

| operation | iterations | ms/op | ops/sec |
| --- | --- | --- | --- |
| `verifyCapabilityToken` | 300 | 23.964 | 42 |
| `authorizeOperation` | 150 | 56.831 | 18 |
| `verifyAuthorization` | 300 | 16.028 | 62 |
| `verifyCompletion` | 300 | 35.005 | 29 |
| `x402Facilitator.verify` | 300 | 14.419 | 69 |

Measured 2026-12-06 on this machine: Node `v22.23.2`, `arm64`, `linux`.

Reading the numbers honestly:

- Verification is deliberately browser-safe (pure JS), so it is slower than a
  native Ed25519 verify. On a robot or a phone that is the right trade; on a
  server it can be swapped for `node:crypto` verification without changing the
  wire format.
- `authorizeOperation` is the most expensive path because it verifies the
  token and the sensor signature before signing the receipt.
- These are single-threaded, single-process numbers. They say nothing about
  network latency, Pi Platform calls or hardware-backed keys.

## With native verification (`PI_NATIVE_VERIFY=1`)

Same machine, same method, `n=100` (authorize `n=50`), signing with
`node:crypto` and verifying through the injectable `signatureVerifier` seam in
the PIAR/1 core. Decisions and signed bytes are identical; only speed changes.

| operation | iterations | ms/op | ops/sec |
| --- | --- | --- | --- |
| `verifyCapabilityToken` (native) | 100 | 0.853 | 1172 |
| `authorizeOperation` (native) | 50 | 1.890 | 529 |
| `verifyAuthorization` (native) | 100 | 0.887 | 1127 |
| `verifyCompletion` (native) | 100 | 0.603 | 1657 |
| `x402Facilitator.verify` (native) | 100 | 0.907 | 1102 |

Reproduce: `PI_NATIVE_VERIFY=1 node robot/scripts/bench.mjs --n 100`.
