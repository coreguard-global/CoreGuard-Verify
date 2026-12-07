# Zero-knowledge disclosure

Three disclosure layers exist, and they are deliberately different:

| layer | mechanism | what a verifier learns | module |
| --- | --- | --- | --- |
| attested / Merkle disclosure | holder-signed manifest, salted commitments, inclusion proofs | which fields were shared, and that the rest are unchanged under a signed root | `robot-disclosure.js` |
| **ZK range proof** | Pedersen commitment + per-bit Chaum-Pedersen OR-proofs + Fiat-Shamir | **only** that the committed amount is in `[0, ceiling]` — not the amount, not one bit of it | `robot-zkp.js` |
| **receipt-amount SNARK** | Groth16 over one SHA-256 block + an in-circuit 64-bit range check | **only** that the guard-bound amount is in `[0, ceiling]`, bound to the receipt digest — not the amount, not the salt | `zk/` |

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

That last link is what the `zk/` SNARK below addresses: it proves the amount the
guard bound to the receipt digest is in range. It still relies on the pinned
guard for the receipt-hash and signature link, and the trust boundary is stated
explicitly there.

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

## The receipt-amount SNARK (`zk/`)

The circuit that used to be "specified, not claimed" is now built as a separate
project, with its trust boundary stated rather than assumed:

| | |
| --- | --- |
| proving system | Groth16 (bn128), `snarkjs` 0.7.6 + `circom` 2.2.3 (`circom2`), `circomlib` 2.0.5 |
| circuit | `zk/circuits/receipt_amount_binding.circom` |
| size | **30,549 constraints**, 65 public signals, one SHA-256 block |
| public | `receiptDigest[32]`, `bindingDigest[32]`, `ceiling` |
| private | `amount` (stroops), `salt[15]` |

At authorization the guard binds its real amount to the receipt digest and a
fresh 120-bit salt:

```
bindingDigest = SHA256( receiptDigest[32] || amount_be64[8] || salt[15] )
```

and signs `{receiptDigest, bindingDigest, window}` (`robot-zk-binding.js`,
`RZKB/1`). The salt goes to the holder only, so the digest is not a dictionary
over a low-entropy amount. The holder then proves, in zero knowledge:

```
∃ amount, salt:
   SHA256(receiptDigest || amount || salt) = bindingDigest
   amount <= ceiling        (both operands range-checked to 64 bits in-circuit)
```

A verifier checks the pinned guard signature over the binding, then the proof,
and that the public signals name that binding **and the verifier's own ceiling**
(`zk/scripts/verify.mjs`). The amount and the salt never appear in the proof,
the public signals or the manifest.

**Trust boundary.** The circuit does not hash the receipt's canonical JSON and
does not verify the receipt's Ed25519 signature. One SHA-256 block is already
30,549 constraints; a ~1 KB receipt is about 16 blocks (~500k constraints)
before Ed25519 is added. So the pinned guard is trusted to have bound the
receipt's *real* amount — the same trust as `attestAmountCommitment`, now
carried by a succinct proof instead of a per-verifier re-check. Removing that
trust needs Ed25519 verification in-circuit, a multi-block SHA-256 circuit and an
audit; none of those is claimed.

**The setup is not trusted.** Phase 1 in the committed vector is the public
Hermez `powersOfTau28_hez_final_15.ptau` file, verified against its official
blake2b hash (`982372c8…`) and recorded in the manifest. Phase 2 — the
circuit-specific zkey — is a **single-party** contribution from
`zk/scripts/ceremony.mjs`: its toxic waste is known to whoever ran it, so forged
proofs are possible. The manifest says `DEV_SETUP_NOT_AUDITED`. A production
deployment needs a multi-party phase-2 ceremony, a pinned verification key and
an external circuit audit.

```bash
npm --prefix zk ci
npm run zk:compile      # 30,549 constraints, 65 public signals
npm run zk:setup        # dev ceremony, slow; writes zk/build (git-ignored)
npm run zk:prove -- --ceiling=500000000
npm run zk:verify -- --binding=zk/vectors/binding.json --ceiling=500000000
npm run test:zk         # compile check + committed proof, no ceremony
```

The tests do not only check the happy path: the circuit itself refuses an
over-ceiling amount, a different amount and a different receipt digest, so the
range check is enforced by constraints and not just by the prover's preflight;
the vector test refuses a raised ceiling, a swapped receipt digest and a
tampered proof.

## Usage

```js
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

`robot/test/robot-zk-binding.test.js` (6 cases) covers the guard-signed binding:
the preimage layout (55 bytes, one block), issuance and pin verification, two
issuances of the same amount differ, the amount comes from the authorization,
and tampering, another key, an expired window and an extra field all BLOCK.

`zk/test/` (13 cases) covers the circuit and the committed vector: the circuit
compiles and matches its committed constraint count and R1CS digest; the
circuit's own constraints reject an over-ceiling amount, a different amount and
a different receipt digest; the committed Groth16 proof verifies; and a raised
ceiling, a swapped receipt digest, a tampered proof, a leaked opening or a
tampered artifact hash is rejected.
