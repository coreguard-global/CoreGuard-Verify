import { test } from "node:test";
import assert from "node:assert/strict";

import { runPilot } from "../scripts/pilot.mjs";

test("the one-command pilot passes end to end", async () => {
  const summary = await runPilot();
  assert.equal(summary.ok, true, JSON.stringify(summary.steps.filter((step) => !step.pass)));
  const names = summary.steps.map((step) => step.name);
  for (const expected of [
    "delegation.create",
    "delegation.verify_chain",
    "guard.authorize",
    "guard.over_limit_refused",
    "x402.verify",
    "x402.settle_sandbox",
    "x402.replay_refused",
    "completion.verify",
    "audit.chain",
    "anchor.verify",
    "anchor.inclusion_proof",
    "offline.bundle_verify",
    "offline.sync_idempotent",
  ]) {
    assert.ok(names.includes(expected), `missing step ${expected}`);
  }
  assert.equal(summary.summary.amount, "1.5");
  assert.match(summary.summary.anchorRoot, /^[0-9a-f]{64}$/);
  assert.match(summary.summary.x402Transaction, /^sandbox:/);
  assert.equal(summary.executionProof, "NOT_INCLUDED");
});
