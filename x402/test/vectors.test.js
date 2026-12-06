import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createFacilitator, sandboxSettler, createMemoryReplayStore } from "../packages/core/src/facilitator.js";

const vectors = JSON.parse(readFileSync(new URL("../conformance/pi-vectors.json", import.meta.url), "utf8"));

function facilitatorFor(nowSeconds) {
  return createFacilitator({
    issuerPublicKeys: [vectors.issuerPublicKeyHex],
    settler: sandboxSettler(),
    replayStore: createMemoryReplayStore(),
    nowSeconds,
  });
}

test("every committed Pi vector verifies exactly as recorded", () => {
  assert.ok(vectors.vectors.length >= 5);
  for (const vector of vectors.vectors) {
    const facilitator = facilitatorFor(vector.nowSeconds);
    const result = facilitator.verify({
      paymentPayload: vector.paymentPayload,
      paymentRequirements: vector.paymentRequirements,
    });
    assert.equal(result.isValid, vector.expected.isValid, `${vector.name}: ${result.invalidReason}`);
    if (!vector.expected.isValid) {
      assert.equal(result.invalidReason, vector.expected.invalidReason, vector.name);
    }
  }
});

test("the exact-ok vector settles once and then refuses the replay", async () => {
  const vector = vectors.vectors.find((entry) => entry.name === "exact-ok");
  const facilitator = facilitatorFor(vector.nowSeconds);
  const settled = await facilitator.settle({
    paymentPayload: vector.paymentPayload,
    paymentRequirements: vector.paymentRequirements,
  });
  assert.equal(settled.success, true, settled.errorReason);
  assert.match(settled.transaction, /^sandbox:/);
  const replay = await facilitator.settle({
    paymentPayload: vector.paymentPayload,
    paymentRequirements: vector.paymentRequirements,
  });
  assert.equal(replay.success, false);
  assert.equal(replay.errorReason, "duplicate_settlement");
});
