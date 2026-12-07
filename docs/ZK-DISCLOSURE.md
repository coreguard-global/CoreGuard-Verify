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

**Trust boundary.** The circuit does not hash the receipt's canonical core and
does not verify the receipt's Ed25519 signature. That gap is sized, not waved
at: the signed core is 526 bytes (9 SHA-256 blocks, **271,716** constraints),
and Ed25519 verification over that core is **2,872,630** constraints, so the
full statement is **~3.15M** constraints — see "Full receipt-SNARK: measured
cost" below. The pinned guard is therefore trusted to have bound the receipt's
*real* amount — the same trust as `attestAmountCommitment`, now carried by a
succinct proof instead of a per-verifier re-check. Removing that trust is the
separate project sized below; none of it is claimed.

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

## Full receipt-SNARK: measured cost and the alternatives

The missing link is exact: verify the receipt's Ed25519 signature and hash the
bytes it covers inside the circuit, so the proof does not need the pinned guard
to assert what the receipt says. That statement is implementable; it is sized
here rather than estimated.

### What the receipt actually signs

`piar1/packages/core/src/receipt.js` sets

```
digest    = SHA256(canonicalJson(core))
signature = Ed25519(coreBytes, issuerKey)
receipt   = { ...core, digest, signature }
```

so the signed and hashed bytes are the **canonical core**, not the 745-byte
envelope. A real PIAR/1 authorization from the robot fixtures has a 526-byte
core and a 745-byte receipt; the extra 219 bytes are the hex `digest` and
`signature` fields. A circuit that verifies the signature and recomputes the
digest authenticates the whole envelope; it does not hash the 745 bytes as one
message.

### Measured size

Measured 2026-12-07 with circom 2.2.3 + circomlib 2.0.5, `--O2`, on that real
526-byte core. The Ed25519 row is upstream's published benchmark: a local
recompile of that 2.56M circuit was OOM-killed in this VM, so it is not
re-measured here. Every other number was compiled for this document. If
upstream's benchmark used a message length other than the test main's 16 bits,
the total moves by at most ~75k constraints — still ~3.1M.

| piece | constraints | source |
| --- | ---: | --- |
| SHA-256 of the 526-byte core (9 blocks) | **271,716** | compiled here (`Sha256(4208)`) |
| Ed25519 verify, 16-bit message (baseline) | **2,564,061** | Electron Labs `ed25519-circom`; unaudited research; test main `Ed25519Verifier(16)` |
| SHA-512 of R‖A‖msg for the 526-byte core (10 blocks) | **383,774** | compiled here (`Sha512(4720)`); the baseline's 2 blocks are 75,205 |
| Ed25519 verify over the core | **2,872,630** | 2,564,061 − 75,205 + 383,774 |
| amount range + public-signal overhead | ~1,000 | the shipped 30,549 circuit is one block + 64-bit compare + 65 publics |
| **full statement** | **~3.15M** | sum |

Consequences, not estimates:

- next ptau power: **2^22 = 4,194,304**;
- proving key: **~2.0 GB** (upstream is 1.6 GB at 2.56M; linear scaling);
- phase 2: upstream reports **841 s key generation + 1,040 s contribution** on
  16 cores / 32 GB with rapidsnark at 2.56M; about 1.2× at 3.15M (~38 min).
  Pure-JS `snarkjs`, which this repo uses, was not run at this size and is slower
  and memory-heavier; CI cannot run it;
- both Ed25519 gadgets in reach are **unaudited** (upstream says "research, not
  ready for production"), and a non-native 255-bit field gadget is exactly the
  kind of code that needs an audit.

So the honest answer to "finish it now" is no: it is a ~3.15M-constraint
circuit, a 2^22 multi-party phase-2 ceremony, a ~2 GB proving key, a native
prover and an audited Ed25519 gadget. The repo's single-party
`DEV_SETUP_NOT_AUDITED` setup could not carry it.

### Alternatives with real cost

| option | circuit | removes | status |
| --- | ---: | --- | --- |
| Circuit-native countersignature (recommended next) | **~277k** | trust in the guard's off-circuit binding arithmetic; the guard remains the issuer | not built; needs a v2 envelope and new keys |
| Reveal the receipt to the verifier | 0 | nothing — the verifier sees the receipt and checks Ed25519 off-circuit | already possible |
| Pinned guard attestation (shipped) | **30,549** | nothing beyond trusting the pinned guard | shipped, dev setup |
| Full Ed25519 + core hash in-circuit | **~3.15M** | the guard's assertion about the receipt | separate audited project |

**Circuit-native countersignature.** The guard signs a v2 ZK envelope
`Poseidon(receiptDigest, amountCommitment, ceiling, nonce)` with **Baby Jubjub
EdDSA**; circomlib verifies that in **4,217 constraints** (measured). The
circuit adds the core hash (271,716), the Pedersen opening and the range check
(~1k), for **~277k** constraints, ptau **2^19** and a zkey of roughly
**150–180 MB** (scaled from the 1.6 GB at 2.56M). It fits a CI job with a cached
ptau 19, but still needs a dev ceremony and an audit.

It does **not** verify the receipt's Ed25519 signature: it replaces that link
for the ZK path with a guard countersignature on a circuit-friendly curve. That
is a protocol addition (v2 envelope, new keys, migration, audit), not a
drop-in. Trust in the guard as the issuer is inherent; what disappears is trust
in the guard's *arithmetic*, not its choice of amount.

**Reveal-to-verifier.** A payer or payee who is shown the receipt verifies the
Ed25519 signature with the existing code
(`piar1/packages/core/src/receipt.js`); no SNARK, no privacy from that verifier.
This is the right option when the verifier is a party to the payment.

**Full Ed25519 in-circuit.** Only this verifies the *existing* signature and the
bytes it covers while keeping them hidden. It is the ~3.15M project above.

### What would change the answer

A smaller audited Ed25519 gadget (the 2.56M is non-native field arithmetic, not
hashing), a proving system native to Curve25519, or a designated-verifier
scheme. Batching reduces amortized cost, not the per-receipt circuit or the
setup. Until one of those lands and is audited, the shipped SNARK proves the
amount range over the guard's binding, not the receipt's signature.
