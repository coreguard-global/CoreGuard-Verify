# RZKB/1 — receipt-amount binding SNARK

This is the separate circuit project `docs/ZK-DISCLOSURE.md` used to defer. It
builds a **Groth16** proof that a guard-bound receipt amount is inside a ceiling
**without revealing the amount**, and it states its trust boundary instead of
implying one away.

```
public:   receiptDigest[32]  bindingDigest[32]  ceiling
private:  amount (stroops)   salt[15]

prove:    SHA256(receiptDigest || amount_be64 || salt) == bindingDigest
          amount <= ceiling
          both range-checked to 64 bits in-circuit
```

The guard computes `bindingDigest` over its authorized amount and the receipt's
digest, then signs `{receiptDigest, bindingDigest, window}` with its pinned
Ed25519 key (`robot/packages/core/src/robot-zk-binding.js`, `RZKB/1`). The
120-bit salt goes to the holder only, so the digest cannot be dictionary
attacked for a low-entropy amount. A verifier checks the guard signature, the
proof, and that the public signals name **its own** ceiling — a prover choosing a
higher ceiling is refused.

## What is built

| piece | file |
| --- | --- |
| circuit | `circuits/receipt_amount_binding.circom` |
| compiler | `circom` 2.2.3 via `circom2` 0.2.23, `circomlib` 2.0.5 SHA-256 |
| prover / verifier | `snarkjs` 0.7.6 Groth16 (bn128) |
| 30,549 constraints · 65 public signals | one SHA-256 block, 64-bit comparators |
| setup | phase 1: Hermez `powersOfTau28_hez_final_15` (blake2b pinned); phase 2: single-party dev zkey, `scripts/ceremony.mjs` with a hash transcript |
| committed vector | `vectors/` — a real proof, verified in CI |
| tests | `test/circuit.test.js` + `test/vector.test.js` |

## What it does not prove

- It does **not** hash the receipt's canonical JSON inside the circuit. The
  receipt digest is an input; the pinned guard attests it.
- It does **not** verify the receipt's Ed25519 signature inside the circuit.
- Therefore the guard is trusted to have bound the receipt's real amount. That
  is the same trust as `attestAmountCommitment` in `robot-zkp.js`, now carried by
  a succinct proof.
- The setup is **not trusted**. Phase 1 in the committed vector is the public
  Hermez `powersOfTau28_hez_final_15.ptau` file, verified against its official
  blake2b hash; phase 2 (the circuit-specific zkey) is a **single-party**
  contribution whose toxic waste is known to whoever ran it, so forged proofs
  are possible. The manifest says `DEV_SETUP_NOT_AUDITED`.
- No audit has been performed. A production deployment needs a multi-party
  phase-2 ceremony, a pinned verification key and an external circuit audit.

One SHA-256 block is already 30,549 constraints. The full statement is measured
in `docs/ZK-DISCLOSURE.md`: the 526-byte signed core is 271,716 constraints for
SHA-256 and 2,872,630 for Ed25519 over it, **~3.15M** in total. It is a
different project, and nothing here claims it.

## Commands

```bash
npm --prefix zk ci                 # dev-only toolchain, isolated from the product
npm --prefix zk run compile        # compile + print the exact shape
npm --prefix zk run setup -- --ptau=build/powersOfTau28_hez_final_15.ptau  # phase 2 (dev); zk/build is git-ignored
npm --prefix zk run prove -- --ceiling=500000000
npm --prefix zk run verify -- --binding=zk/vectors/binding.json --ceiling=500000000
npm --prefix zk run demo           # issue -> prove -> verify -> tamper refusals
npm --prefix zk test               # compile check + committed proof, no ceremony
```

`prove` preflights the opening: a wrong amount/salt or an amount over the
ceiling fails before a witness is attempted. `verify` exits `1` on any failure,
so it can gate a release or a deployment.

## CI

The `zk` job installs the pinned toolchain, compiles the circuit from source,
checks the constraint count and R1CS digest against `vectors/manifest.json`, and
verifies the committed proof. It does not run the ceremony, and it does not
re-generate the proof; those are reproducible locally and deliberately not
trusted.

`PASS` here means the circuit and the vector agree. `VERIFIED != SAFE`, and a
dev-setup proof is not evidence about a production deployment.
