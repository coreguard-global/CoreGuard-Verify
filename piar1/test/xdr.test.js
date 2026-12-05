import test from "node:test";
import assert from "node:assert/strict";

import { inspectEnvelopeXdr, assertEnvelopeXdr } from "../packages/pi/src/xdr.js";

function envelope(type) {
  const bytes = Buffer.alloc(160);
  bytes.writeUInt32BE(type, 0);
  return bytes.toString("base64");
}

test("inspectEnvelopeXdr accepts transaction and fee-bump envelopes", () => {
  for (const type of [2, 5]) {
    const info = inspectEnvelopeXdr(envelope(type));
    assert.equal(info.valid, true);
    assert.equal(info.reason, null);
    assert.equal(info.size, 160);
    assert.equal(info.envelopeType, type);
  }
});

test("inspectEnvelopeXdr rejects things that are not envelopes", () => {
  assert.equal(inspectEnvelopeXdr("").valid, false);
  assert.equal(inspectEnvelopeXdr(null).valid, false);
  assert.equal(inspectEnvelopeXdr(42).valid, false);

  const notBase64 = inspectEnvelopeXdr("!!!!");
  assert.equal(notBase64.valid, false);
  assert.match(notBase64.reason, /base64/);

  const unpadded = inspectEnvelopeXdr("AAAAAg");
  assert.equal(unpadded.valid, false);
  assert.match(unpadded.reason, /padding/);

  const short = inspectEnvelopeXdr("AAAA");
  assert.equal(short.valid, false);
  assert.match(short.reason, /too short/);

  const wrongType = inspectEnvelopeXdr(envelope(7));
  assert.equal(wrongType.valid, false);
  assert.match(wrongType.reason, /unexpected envelope type 7/);

  const huge = inspectEnvelopeXdr("A".repeat(100_004));
  assert.equal(huge.valid, false);
  assert.match(huge.reason, /large/);
});

test("assertEnvelopeXdr throws with the reason", () => {
  assert.equal(assertEnvelopeXdr(envelope(2)).envelopeType, 2);
  assert.throws(() => assertEnvelopeXdr("AAAA"), /too short/);
  assert.throws(() => assertEnvelopeXdr(null), /non-empty/);
});
