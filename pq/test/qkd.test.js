import assert from "node:assert/strict";
import test from "node:test";

import { openQkdSession, probeQkd } from "../src/qkd.js";

test("QKD probe reports hardware-only reality", () => {
  const probe = probeQkd();
  assert.equal(probe.supported, false);
  assert.equal(probe.configuredAdapter, false);
  assert.match(probe.requires, /hardware/);
});

test("opening a QKD session without hardware fails closed", () => {
  assert.throws(() => openQkdSession({}), (e) => e.code === "QKD_HARDWARE_UNAVAILABLE");
  assert.throws(() => openQkdSession({ adapter: {} }), (e) => e.code === "QKD_HARDWARE_UNAVAILABLE");
  assert.throws(() => openQkdSession({ adapter: null, keyLength: 8 }), (e) => e.code === "MALFORMED_INPUT");
});

test("a hardware adapter must return exactly the requested key length", () => {
  const short = { establishSession: () => ({ keyBytes: Buffer.alloc(16) }) };
  assert.throws(() => openQkdSession({ adapter: short, keyLength: 32 }), (e) => e.code === "MALFORMED_ADAPTER_OUTPUT");

  // Test double only: proves the plumbing contract, NOT quantum security.
  // The returned session permanently flags that software did not (and
  // cannot) verify any quantum origin.
  const double = { establishSession: ({ keyLength }) => ({ keyBytes: Buffer.alloc(keyLength, 7), keyId: "test-double-1" }) };
  const session = openQkdSession({ adapter: double, keyLength: 32 });
  assert.equal(session.keyBytes.length, 32);
  assert.equal(session.keyId, "test-double-1");
  assert.equal(session.quantumOriginVerifiedBySoftware, false);
});
