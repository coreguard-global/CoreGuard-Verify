import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { verifyWebhookSignature, signWebhook, parseFabricSignature } from "../packages/core/src/webhooks.js";

const vectors = JSON.parse(readFileSync(new URL("../conformance/official-vectors.json", import.meta.url), "utf8"));

test("accepts the official SDK's webhook signature", () => {
  const { secret, body, timestamp, header, officialResult } = vectors.webhook;
  const result = verifyWebhookSignature(body, { "x-fabric-timestamp": timestamp, "x-fabric-signature": header }, secret, {
    now: Number(timestamp),
  });
  assert.deepEqual(result, officialResult);
});

test("our signer reproduces the official header byte for byte", () => {
  const { secret, body, timestamp, header } = vectors.webhook;
  const signed = signWebhook({ rawBody: body, secret, timestamp });
  assert.equal(signed["x-fabric-signature"], header);
});

test("rejects a tampered body, timestamp or signature", () => {
  const { secret, body, timestamp, header } = vectors.webhook;
  const headers = { "x-fabric-timestamp": timestamp, "x-fabric-signature": header };
  assert.deepEqual(verifyWebhookSignature(body + " ", headers, secret, { now: Number(timestamp) }), {
    ok: false,
    reason: "invalid_signature",
  });
  assert.deepEqual(verifyWebhookSignature(body, headers, secret + "x", { now: Number(timestamp) }), {
    ok: false,
    reason: "invalid_signature",
  });
  assert.deepEqual(verifyWebhookSignature(body, { ...headers, "x-fabric-timestamp": String(Number(timestamp) + 1) }, secret, {
    now: Number(timestamp),
  }), { ok: false, reason: "timestamp_mismatch" });
});

test("rejects a stale timestamp, a missing header and a bad timestamp", () => {
  const { secret, body, timestamp, header } = vectors.webhook;
  assert.deepEqual(
    verifyWebhookSignature(body, { "x-fabric-timestamp": timestamp, "x-fabric-signature": header }, secret, {
      now: Number(timestamp) + 301,
    }),
    { ok: false, reason: "timestamp_out_of_range" }
  );
  assert.deepEqual(verifyWebhookSignature(body, { "x-fabric-signature": header }, secret), { ok: false, reason: "missing_timestamp" });
  assert.deepEqual(verifyWebhookSignature(body, { "x-fabric-timestamp": "abc", "x-fabric-signature": header }, secret), {
    ok: false,
    reason: "invalid_timestamp",
  });
  assert.deepEqual(verifyWebhookSignature(body, { "x-fabric-timestamp": timestamp }, secret), { ok: false, reason: "missing_signature" });
});

test("a header with several v1 signatures matches any of them", () => {
  const { secret, body, timestamp, header } = vectors.webhook;
  const good = parseFabricSignature(header).signatures[0];
  const multi = `t=${timestamp},v1=${"0".repeat(64)},v1=${good}`;
  assert.equal(verifyWebhookSignature(body, { "x-fabric-timestamp": timestamp, "x-fabric-signature": multi }, secret, {
    now: Number(timestamp),
  }).ok, true);
});

test("headers are case-insensitive and Body bytes are honoured", () => {
  const { secret, body, timestamp, header } = vectors.webhook;
  const result = verifyWebhookSignature(Buffer.from(body, "utf8"), {
    "X-Fabric-Timestamp": timestamp,
    "X-Fabric-Signature": header,
  }, secret, { now: Number(timestamp) });
  assert.equal(result.ok, true);
});
