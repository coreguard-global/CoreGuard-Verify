import assert from "node:assert/strict";
import test from "node:test";

import { probePostQuantumRuntime } from "../src/runtime.js";

test("runtime probe reports reality: XMSS available, QKD hardware-bound, ML-* probed not faked", () => {
  const probe = probePostQuantumRuntime();
  assert.equal(typeof probe.node, "string");
  assert.equal(probe.xmssSha2.supported, true);
  assert.match(probe.xmssSha2.standard, /RFC 8391/);

  assert.equal(probe.qkd.supported, false);
  assert.match(probe.qkd.reason, /hardware/);

  for (const key of ["mlDsa", "mlKem"]) {
    assert.equal(typeof probe[key].supported, "boolean");
    if (!probe[key].supported) assert.ok(Array.isArray(probe[key].tried) && probe[key].tried.length > 0);
  }

  // ML-KEM is available through the pure-JS FIPS 203 implementation even
  // when the native runtime does not expose it.
  assert.equal(probe.mlKem.supported, true);
  assert.equal(typeof probe.mlKem.nativeRuntimeSupported, "boolean");
  assert.match(probe.mlKem.implementation, /pq\/src\/mlkem\.js/);

  assert.equal(probePostQuantumRuntime(), probe, "probe result is cached");
});
