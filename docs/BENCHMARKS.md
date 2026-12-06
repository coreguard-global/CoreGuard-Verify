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
