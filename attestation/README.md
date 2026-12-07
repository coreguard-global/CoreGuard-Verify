# coreguard-attestation — B2B attestation service core

Signed, replayable, fail-closed attestations for Pi merchants, wallet
operators and DApp publishers, over sets of verified PIAR/1 receipts.

## Five lines

```js
import { issueAttestation, verifyAttestation } from "coreguard-attestation";

const issued = issueAttestation({
  issuer,                 // your attestation signing key { publicKeyHex, sign }
  subject: { kind: "merchant", id: "store-42", destination },
  receipts,               // PIAR/1 receipts — each must verify PASS now
  receiptIssuerPublicKeys: [RECEIPT_ISSUER_KEY],
  anchorRoot,             // optional daily-anchor root binding
  nowSeconds,
});
if (!issued.ok) return refuse(issued); // unverified/empty/duplicated sets refuse

const checked = verifyAttestation({
  attestation: issued.attestation,
  issuerPublicKeys: [ATTESTATION_ISSUER_KEY],
  nowSeconds,
});
// checked.decision === "PASS" only if signature, window and set-digest hold.
```

## Rules baked in

- Every receipt in the set must verify PASS at issuance — one bad,
  expired, unpinned or tampered receipt refuses the whole attestation.
- Empty sets refuse (`INSUFFICIENT_EVIDENCE`): there is no attesting
  to nothing. Duplicates refuse too.
- Verification is offline and deterministic: same envelope + same
  pinned keys + same time → identical decision (`replayAttestationVerification`).
- The attestation binds receipt references (id + digest) verified at
  issuance; spot-re-verify underlying receipts any time with the SDK.
- `VERIFIED != SAFE`: a valid attestation proves those receipts were
  authentic authorizations — execution proof stays with completion
  evidence, exactly as in PIAR/1.

## Try it

```sh
npm --prefix attestation test    # 4 tests
npm --prefix attestation run demo
```
