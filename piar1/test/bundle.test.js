import test from "node:test";
import assert from "node:assert/strict";

import {
  buildBundle,
  encodeBundle,
  decodeBundle,
  bundleIssuerKeys,
  verifyBundle,
  BUNDLE_VERSION,
  BUNDLE_PREFIX,
  MAX_BUNDLE_BYTES,
} from "../packages/verify/src/bundle.js";
import { bytesToBase64Url, utf8Bytes } from "../packages/core/src/canonical.js";
import { makeFixture, NOW } from "./fixtures.js";

function fixtureBundle() {
  const fx = makeFixture();
  const bundle = buildBundle({
    receipt: fx.receipt,
    context: fx.context,
    issuerPublicKey: fx.issuer.publicKeyHex,
  });
  return { fx, bundle, encoded: encodeBundle(bundle) };
}

test("bundles round trip through the v1 encoding", () => {
  const { fx, bundle, encoded } = fixtureBundle();
  assert.equal(bundle.v, BUNDLE_VERSION);
  assert.equal(bundle.receipt, fx.receipt);
  assert.equal(bundle.issuerPublicKey, fx.issuer.publicKeyHex);
  assert.ok(encoded.startsWith(BUNDLE_PREFIX));
  assert.deepEqual(decodeBundle(encoded), bundle);

  const fragment = `https://verify.example/#${encoded}`;
  assert.deepEqual(decodeBundle(fragment), bundle);
  assert.deepEqual(decodeBundle(`  ${encoded}  `), bundle);
  assert.deepEqual(bundleIssuerKeys(bundle), [fx.issuer.publicKeyHex]);
  assert.deepEqual(bundleIssuerKeys({}), []);
  assert.deepEqual(bundleIssuerKeys({ issuerPublicKey: "not-hex" }), []);
});

test("bundle encoding rejects malformed shapes and oversized payloads", () => {
  assert.throws(() => buildBundle(), /receipt/);
  assert.throws(() => buildBundle({ receipt: {}, context: null }), /context/);
  assert.throws(
    () => buildBundle({ receipt: {}, context: {}, issuerPublicKey: "ABC" }),
    /issuerPublicKey/
  );
  assert.throws(() => encodeBundle(null), /plain object/);
  assert.throws(() => encodeBundle({ v: BUNDLE_VERSION, context: {}, receipt: {}, blob: "A".repeat(MAX_BUNDLE_BYTES) }), /maximum/);

  assert.throws(() => decodeBundle(""), /empty bundle/);
  assert.throws(() => decodeBundle("!!!!"), /invalid bundle encoding/);
  assert.throws(() => decodeBundle("#"), /empty bundle/);

  const wrongVersion = bytesToBase64Url(utf8Bytes(JSON.stringify({ v: "OTHER", receipt: {}, context: {} })));
  assert.throws(() => decodeBundle(wrongVersion), /unsupported bundle version/);

  const notObject = bytesToBase64Url(utf8Bytes(JSON.stringify([1, 2, 3])));
  assert.throws(() => decodeBundle(notObject), /JSON object/);

  const missing = bytesToBase64Url(utf8Bytes(JSON.stringify({ v: BUNDLE_VERSION, receipt: {} })));
  assert.throws(() => decodeBundle(missing), /receipt and context/);

  const badKey = bytesToBase64Url(
    utf8Bytes(JSON.stringify({ v: BUNDLE_VERSION, receipt: {}, context: {}, issuerPublicKey: "zz" }))
  );
  assert.throws(() => decodeBundle(badKey), /issuerPublicKey/);

  const notJson = bytesToBase64Url(utf8Bytes("not json"));
  assert.throws(() => decodeBundle(notJson), /valid JSON/);
});

test("a bundle cannot bootstrap trust in its own issuer key", () => {
  const { fx, bundle } = fixtureBundle();
  const unpinned = verifyBundle({ bundle, trustedIssuerKeys: [], nowSeconds: NOW + 10 });
  assert.equal(unpinned.decision, "BLOCK");
  assert.equal(unpinned.code, "ISSUER_KEY_NOT_PINNED");

  const pinned = verifyBundle({ bundle, trustedIssuerKeys: [fx.issuer.publicKeyHex], nowSeconds: NOW + 10 });
  assert.equal(pinned.decision, "PASS");
  assert.equal(pinned.executionProof, "NOT_INCLUDED");

  // A bundle that carries a key it was not signed by still fails.
  const otherKey = "b".repeat(64);
  const forged = { ...bundle, issuerPublicKey: otherKey };
  const v = verifyBundle({ bundle: forged, trustedIssuerKeys: [otherKey], nowSeconds: NOW + 10 });
  assert.equal(v.decision, "BLOCK");
  assert.equal(v.code, "ISSUER_MISMATCH");
});

test("verifyBundle is fail-closed on non-object input", () => {
  for (const bundle of [null, "x", 42, []]) {
    const verdict = verifyBundle({ bundle, trustedIssuerKeys: ["a".repeat(64)], nowSeconds: NOW });
    assert.equal(verdict.decision, "BLOCK");
    assert.equal(verdict.code, "MALFORMED_INPUT");
    assert.equal(verdict.executionProof, "NOT_INCLUDED");
  }
});

test("a bundle with a changed context BLOCKs with a binding mismatch", () => {
  const { fx, bundle } = fixtureBundle();
  const changed = {
    ...bundle,
    context: { network: "testnet", intent: { ...fx.intent, amount: "1.6" } },
  };
  const verdict = verifyBundle({ bundle: changed, trustedIssuerKeys: [fx.issuer.publicKeyHex], nowSeconds: NOW + 10 });
  assert.equal(verdict.code, "BINDING_MISMATCH");
});
