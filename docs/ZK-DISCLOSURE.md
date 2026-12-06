# Zero-knowledge disclosure

Two disclosure layers exist, and they are deliberately different:

| layer | mechanism | what a verifier learns | module |
| --- | --- | --- | --- |
| attested / Merkle disclosure | holder-signed manifest, salted commitments, inclusion proofs | which fields were shared, and that the rest are unchanged under a signed root | `robot-disclosure.js` |
| **ZK range proof** | Pedersen commitment + per-bit Chaum-Pedersen OR-proofs + Fiat-Shamir | **only** that the committed amount is in `[0, ceiling]` — not the amount, not one bit of it | `robot-zkp.js` |

## What the ZK proof says, exactly

```
public:   ceiling (stroops), context (e.g. the authorization envelope digest)
proves:   ∃ amount, blinding:
            C    = amount·G + blinding·H
            C'   = (ceiling − amount)·G − blinding·H
            amount ∈ [0, 2^bits)      (bit decomposition of C)
            ceiling − amount ∈ [0, 2^bits)
⇒          amount ∈ [0, ceiling]
```

- `G` is the ed25519 base point; `H` is a nothing-up-my-sleeve generator derived
  by hashing to the curve and clearing the cofactor, so its discrete log
  relative to `G` is unknown. That is what makes the commitment binding.
- Each bit is committed as `b·G + r·H` and proven to be 0 or 1 with a
  Chaum-Pedersen OR-proof. A weighted sum check ties the bits to `C`.
- Fiat-Shamir makes it non-interactive; the transcript hashes the commitment,
  the branch announcements and the bit index.

## What it does not say

- It does not prove the commitment was made to the receipt's amount. The
  holder signs the context (the envelope digest) over `C`, so the binding of
  `C` to the receipt is *attested*, not proven inside the proof.
- It is not a general ZK selective disclosure of arbitrary fields. Proving a
  statement about a field *inside* an Ed25519-signed receipt requires a circuit
  over Ed25519 verification and SHA-256.

## Issuer-attested range proof (no SNARK, closes the holder gap)

The guard is the issuer: it knows the authorized amount. So it can verify the
Pedersen opening itself and sign an attestation over the commitment and the
receipt digest:

```js
const attested = attestAmountCommitment({
  authorization,          // the guard envelope
  commitment, blinding,   // the holder's opening
  issuer, nowSeconds,
});                       // fails with OPENING_MISMATCH if it does not open to the amount

const proved = proveAmountWithinCeiling({ amount, ceiling, context, blindingHex: blinding });
const result = verifyAmountAttestation({
  attestation: attested.attestation,
  rangeProof: proved.proof,
  issuerPublicKeys: [guardKey],
  nowSeconds,
});
```

A verifier now checks: the **issuer** signed `{receiptDigest, commitment,
window}`, the range proof is about that same commitment, and the commitment is
in `[0, ceiling]`. The holder no longer attests which amount was committed —
the guard does, and the amount is still never revealed. What remains outside
the proof is only the receipt digest link (the attestation names it; proving
in-circuit that the signed receipt hashes to it is the SNARK below).

## The full-ZK path (a SNARK), and why it is a separate project

To prove, in zero knowledge, "this receipt was signed by a pinned key AND its
amount ≤ ceiling" the circuit must verify Ed25519 (≈ 2^18 constraints) and
SHA-256 (≈ 2^15 per block), so:

1. choose a proving system (Groth16, PLONK or Halo2) and a library (`snarkjs`
   + `circom`, or `halo2` in Rust);
2. write the circuit: canonical JSON in-circuit, SHA-256, Ed25519 verify, range
   check on the amount;
3. run a trusted setup (or use a universal setup) and publish the verifying key;
4. ship the proving key (tens of MB) and a browser/WASM prover;
5. audit the circuit — a wrong constraint is a silent soundness hole.

None of that can be installed or trusted in this repository today without the
compiler, the setup and an audit. The honest state is: a real ZK range proof is
built and tested; the full receipt-SNARK is specified above and not claimed.

## Usage```js
import { proveAmountWithinCeiling, verifyAmountWithinCeiling } from './robot/packages/core/src/robot-zkp.js';

const proved = proveAmountWithinCeiling({
  amount: '15000000',   // 1.5 PI in stroops (stays secret)
  ceiling: '500000000', // 50 PI (public)
  bits: 32,
  context: authorization.receipt.digest,
});
const result = verifyAmountWithinCeiling({ proof: proved.proof });
// result.decision === 'PASS' and the amount is never in proved.proof
```

## Tests

`robot/test/robot-zkp.test.js` (12 cases): a valid proof passes and leaks no
amount digits, the boundary and zero are provable, an over-ceiling amount has
no proof, tampering with a bit commitment, a challenge, a response or the
residual BLOCKs, a swapped commitment breaks the complement link, raising the
ceiling BLOCKs, a missing context BLOCKs, malformed input never throws, and
commitments are hiding/binding in practice, and the issuer-attested proof PASSes while an opening mismatch, a proof about another commitment, an expired attestation and a forged issuer signature all BLOCK.
