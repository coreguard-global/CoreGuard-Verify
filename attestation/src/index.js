/**
 * CoreGuard Attestation Service (core) — B2B execution attestations.
 *
 * One rung of the Pi killer ladder: merchants, wallet operators and
 * DApp publishers prove a track record without handing over raw
 * receipts. This module issues a signed attestation envelope over a
 * *set* of PIAR/1 receipts that were each verified PASS at issuance,
 * and verifies that envelope offline forever after:
 *
 *   issue:  every { receipt, intent } entry must verifyPiTransaction
 *           PASS with the pinned receipt-issuer keys at issuance time
 *           (the intent is required: PIAR verification binds the receipt
 *           to its intent and evaluates policy against it) — one bad, expired,
 *           unpinned or tampered receipt refuses the whole attestation.
 *           An empty set refuses too: there is no attesting to nothing.
 *   verify: recompute the core digest, check the issuer signature
 *           against pinned keys, check the validity window, and check
 *           the receipt-set digest. Deterministic: the same attestation
 *           verifies identically on replay, on any machine.
 *
 * Honest boundaries:
 *   - The attestation binds the receipt *references* (id + digest) that
 *     were verified at issuance. Offline verification checks signature,
 *     window and set-digest; re-verifying each underlying receipt
 *     against its own issuer keys remains the SDK's job
 *     (verifyPiTransaction) and can be spot-checked any time.
 *   - This is the service core (library + demo). Hosting it (HTTP
 *     endpoints, multi-tenant accounts, billing) is deployment work
 *     for the operator who runs it — the ladder doc says exactly that.
 *   - `VERIFIED != SAFE`: a valid attestation proves the listed
 *     receipts were authentic authorizations at issuance. It does not
 *     prove execution (receipts carry executionProof NOT_INCLUDED) or
 *     that the subject is trustworthy beyond those receipts.
 */

import { createPublicKey, verify as cryptoVerify } from "node:crypto";

import { canonicalJson } from "../../piar1/packages/core/src/canonical.js";
import { sha256Hex } from "../../piar1/packages/core/src/sha256.js";
import { receiptId } from "../../piar1/packages/core/src/receipt.js";
import { verifyPiTransaction } from "../../sdk/src/index.js";

export const ATTESTATION_VERSION = "CG-ATTEST/1";
export const ATTESTATION_KIND = "MERCHANT_ATTESTATION";
export const ATTESTATION_KINDS = Object.freeze(["merchant", "wallet", "publisher"]);

export const ATTESTATION_FIELDS = Object.freeze([
  "v",
  "kind",
  "subject",
  "receiptRefs",
  "receiptCount",
  "receiptsDigest",
  "anchorRoot",
  "issuedAt",
  "expiresAt",
  "digest",
  "signature",
]);

const SPKI_ED25519_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const HEX64 = /^[0-9a-f]{64}$/;

function ed25519VerifyHex(publicKeyHex, messageBytes, signatureHex) {
  try {
    const key = createPublicKey({
      key: Buffer.concat([SPKI_ED25519_PREFIX, Buffer.from(publicKeyHex, "hex")]),
      format: "der",
      type: "spki",
    });
    return cryptoVerify(null, Buffer.from(messageBytes), key, Buffer.from(signatureHex, "hex"));
  } catch {
    return false;
  }
}

function attestationCore(input) {
  return {
    v: ATTESTATION_VERSION,
    kind: ATTESTATION_KIND,
    subject: input.subject,
    receiptRefs: input.receiptRefs,
    receiptCount: input.receiptCount,
    receiptsDigest: input.receiptsDigest,
    anchorRoot: input.anchorRoot,
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
  };
}

function validateSubject(subject) {
  if (!subject || typeof subject !== "object" || Array.isArray(subject)) return "subject { kind, id } is required";
  if (!ATTESTATION_KINDS.includes(subject.kind)) return `subject.kind must be one of: ${ATTESTATION_KINDS.join(", ")}`;
  if (typeof subject.id !== "string" || !subject.id || subject.id.length > 128) return "subject.id must be a non-empty string of at most 128 chars";
  if (subject.destination !== undefined && (typeof subject.destination !== "string" || !/^G[A-Z2-7]{55}$/.test(subject.destination))) {
    return "subject.destination must be a Pi address (G...) when supplied";
  }
  const keys = Object.keys(subject).sort();
  const allowed = ["destination", "id", "kind"];
  if (keys.some((k) => !allowed.includes(k))) return `unknown subject fields: ${keys.filter((k) => !allowed.includes(k)).join(", ")}`;
  return null;
}

/**
 * Issue a signed attestation over a set of verified receipts.
 *
 * @param {object} args
 * @param {{publicKeyHex:string, sign:(bytes:Uint8Array)=>string}} args.issuer attestation signer
 * @param {{kind:string, id:string, destination?:string}} args.subject merchant/wallet/publisher
 * @param {Array<{receipt:object, intent:object}>} args.entries receipt+intent pairs (each must verify PASS)
 * @param {string[]|string} args.receiptIssuerPublicKeys pinned keys for receipt verification
 * @param {string} [args.anchorRoot] optional daily-anchor root hex binding
 * @param {number} args.nowSeconds issuance time (receipts verified as of this time)
 * @param {number} [args.ttlSeconds=86400]
 * @returns {{ok:boolean, code:string|null, error:string|null, attestation:object|null}}
 */
export function issueAttestation({ issuer, subject, entries, receiptIssuerPublicKeys, anchorRoot = null, nowSeconds, ttlSeconds = 86400 } = {}) {
  const failResult = (code, error) => ({ ok: false, code, error, attestation: null });

  const subjectError = validateSubject(subject);
  if (subjectError) return failResult("MALFORMED_INPUT", subjectError);
  if (!issuer || typeof issuer.sign !== "function" || typeof issuer.publicKeyHex !== "string" || !HEX64.test(issuer.publicKeyHex)) {
    return failResult("MALFORMED_INPUT", "issuer must be { publicKeyHex, sign(bytes) }");
  }
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0 || !Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0) {
    return failResult("MALFORMED_INPUT", "nowSeconds/ttlSeconds are invalid");
  }
  if (anchorRoot !== null && (typeof anchorRoot !== "string" || !HEX64.test(anchorRoot))) {
    return failResult("MALFORMED_INPUT", "anchorRoot must be 64 lowercase hex chars when supplied");
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    return failResult("INSUFFICIENT_EVIDENCE", "an attestation over zero receipts proves nothing; refusing to issue");
  }
  const receiptKeys = (Array.isArray(receiptIssuerPublicKeys) ? receiptIssuerPublicKeys : receiptIssuerPublicKeys ? [receiptIssuerPublicKeys] : [])
    .filter((k) => typeof k === "string" && HEX64.test(k.toLowerCase()));
  if (!receiptKeys.length) return failResult("MALFORMED_INPUT", "pinned receipt issuer keys are required");

  const receiptRefs = [];
  const seen = new Set();
  for (const entry of entries) {
    const receipt = entry?.receipt;
    const intent = entry?.intent;
    if (!receipt || !intent) {
      return failResult("MALFORMED_INPUT", "each entry must be { receipt, intent }");
    }
    if (subject.destination !== undefined && intent.destination !== subject.destination) {
      return failResult("SUBJECT_MISMATCH", "an entry intent destination does not match the attested subject destination");
    }
    const checked = verifyPiTransaction({
      receipt,
      context: { network: receipt.network, intent },
      issuerPublicKeys: receiptKeys,
      nowSeconds,
    });
    if (checked.decision !== "PASS") {
      return failResult("RECEIPT_NOT_VERIFIED", `a receipt in the set did not verify: ${checked.code ?? "BLOCK"} — refusing to attest`);
    }
    let ref;
    try {
      ref = { receiptId: receiptId(receipt), digest: receipt.digest };
    } catch {
      return failResult("MALFORMED_INPUT", "a receipt could not be referenced");
    }
    if (typeof ref.digest !== "string" || !HEX64.test(ref.digest)) {
      return failResult("MALFORMED_INPUT", "a receipt carries no valid digest");
    }
    if (seen.has(ref.receiptId)) return failResult("DUPLICATE_RECEIPT", `receipt ${ref.receiptId} appears twice in the set`);
    seen.add(ref.receiptId);
    receiptRefs.push(ref);
  }
  receiptRefs.sort((a, b) => (a.receiptId < b.receiptId ? -1 : a.receiptId > b.receiptId ? 1 : 0));

  const core = attestationCore({
    subject,
    receiptRefs,
    receiptCount: receiptRefs.length,
    receiptsDigest: sha256Hex(canonicalJson(receiptRefs)),
    anchorRoot,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + ttlSeconds,
  });
  let signature;
  try {
    signature = issuer.sign(Buffer.from(canonicalJson(core), "utf8"));
  } catch (e) {
    return failResult("SIGN_FAILED", e.message);
  }
  const signatureHex = Buffer.isBuffer(signature) || signature instanceof Uint8Array
    ? Buffer.from(signature).toString("hex")
    : signature;
  if (typeof signatureHex !== "string" || !/^[0-9a-f]{128}$/.test(signatureHex)) {
    return failResult("SIGN_FAILED", "issuer.sign must return 64 bytes of lowercase hex");
  }
  return { ok: true, code: null, error: null, attestation: { ...core, digest: sha256Hex(canonicalJson(core)), signature: signatureHex } };
}

/**
 * Verify an attestation envelope offline. Fail-closed structured result;
 * never throws on malformed input. Checks: exact field set, core digest,
 * pinned issuer signature, validity window, receipt-set digest binding,
 * and count consistency.
 *
 * @param {object} args
 * @param {object} args.attestation
 * @param {string[]|string} args.issuerPublicKeys pinned attestation issuer keys
 * @param {number} args.nowSeconds
 */
export function verifyAttestation({ attestation, issuerPublicKeys, nowSeconds } = {}) {
  const reasons = [];
  const checks = [];
  const add = (id, valid, detail = "") => {
    checks.push({ id, ok: Boolean(valid), detail });
    if (!valid) reasons.push({ code: id, message: detail || id });
  };
  const finish = () => ({ decision: reasons.length ? "BLOCK" : "PASS", code: reasons.length ? reasons[0].code : null, reasons, checks });

  if (!attestation || typeof attestation !== "object" || Array.isArray(attestation)) {
    add("MALFORMED_INPUT", false, "attestation is required");
    return finish();
  }
  const keys = Object.keys(attestation).sort();
  const expected = [...ATTESTATION_FIELDS].sort();
  if (keys.length !== expected.length || expected.some((f) => !keys.includes(f))) {
    add("MALFORMED_INPUT", false, `attestation must contain exactly: ${ATTESTATION_FIELDS.join(", ")}`);
    return finish();
  }
  if (attestation.v !== ATTESTATION_VERSION || attestation.kind !== ATTESTATION_KIND) {
    add("MALFORMED_INPUT", false, "wrong attestation version or kind");
    return finish();
  }
  if (validateSubject(attestation.subject)) {
    add("MALFORMED_INPUT", false, "attestation subject is malformed");
    return finish();
  }
  const core = attestationCore(attestation);
  add("DIGEST_MATCH", sha256Hex(canonicalJson(core)) === attestation.digest, "attestation core digest");

  const pinned = (Array.isArray(issuerPublicKeys) ? issuerPublicKeys : issuerPublicKeys ? [issuerPublicKeys] : [])
    .map((entry) => (typeof entry === "string" ? entry : entry?.publicKeyHex))
    .filter((key) => typeof key === "string" && HEX64.test(key.toLowerCase()))
    .map((key) => key.toLowerCase());
  add("ISSUER_KEY_PINNED", pinned.length > 0, "at least one pinned issuer key was supplied");
  const signatureOk = pinned.length > 0
    && typeof attestation.signature === "string"
    && /^[0-9a-f]{128}$/.test(attestation.signature)
    && pinned.some((key) => ed25519VerifyHex(key, Buffer.from(canonicalJson(core), "utf8"), attestation.signature));
  add("SIGNATURE_VALID", signatureOk, "attestation signed by a pinned issuer key");

  add(
    "NOT_EXPIRED",
    Number.isSafeInteger(nowSeconds) && nowSeconds >= attestation.issuedAt && nowSeconds <= attestation.expiresAt,
    "attestation validity window",
  );

  const refsOk = Array.isArray(attestation.receiptRefs)
    && attestation.receiptRefs.length > 0
    && attestation.receiptRefs.length === attestation.receiptCount
    && attestation.receiptRefs.every((r) => r && typeof r.receiptId === "string" && HEX64.test(r.receiptId) && typeof r.digest === "string" && HEX64.test(r.digest));
  add("RECEIPT_SET_SHAPE", refsOk, "receipt references are well-formed and counted");
  if (refsOk) {
    add("RECEIPT_SET_DIGEST", sha256Hex(canonicalJson(attestation.receiptRefs)) === attestation.receiptsDigest, "receipt-set digest binding");
  }
  add("ANCHOR_SHAPE", attestation.anchorRoot === null || (typeof attestation.anchorRoot === "string" && HEX64.test(attestation.anchorRoot)), "anchor root shape");

  return finish();
}

/**
 * Deterministic replay of attestation verification: same envelope, same
 * pinned keys, same time → identical decision and digest. Different
 * attestations of the same set at the same time are byte-identical
 * (Ed25519 signing is deterministic), so replay needs no server state.
 */
export function replayAttestationVerification(args = {}) {
  const summarize = (r) => canonicalJson({
    decision: r.decision,
    code: r.code,
    checks: (r.checks ?? []).map((c) => [c.id, Boolean(c.ok)]),
  });
  const first = verifyAttestation(args);
  const second = verifyAttestation(args);
  const digestOf = (r) => sha256Hex(summarize(r));
  return {
    decision: first.decision,
    deterministic: digestOf(first) === digestOf(second) && first.decision === second.decision,
    replayDigestHex: digestOf(first),
  };
}
