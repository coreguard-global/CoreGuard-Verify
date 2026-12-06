import { test } from "node:test";
import assert from "node:assert/strict";

import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { createDelegation, verifyDelegationChain, createRevocationList, checkAttenuation } from "../packages/core/src/robot-delegation.js";
import { NOW, makeRobotKeys, makeTask } from "./fixtures.js";

function setup() {
  const keys = makeRobotKeys();
  // Fleet manager key: the delegatee of level 1 and the delegator of level 2.
  const fleet = keys.merchant;
  const root = issueCapabilityToken({ task: makeTask(keys), issuer: keys.operator }).token;
  const fleetTaskInput = {
    ...makeTask(keys),
    robotId: "fleet-1",
    amountMaxPerOperation: "1.5",
    amountMaxPerDay: "8",
  };
  const level1 = createDelegation({
    parentToken: root,
    childTask: fleetTaskInput,
    delegator: keys.operator,
    delegateePublicKeyHex: fleet.publicKeyHex,
  });
  const robotTaskInput = {
    ...makeTask(keys),
    amountMaxPerOperation: "1",
    amountMaxPerDay: "5",
  };
  const level2 = createDelegation({
    parentToken: level1.childToken,
    childTask: robotTaskInput,
    delegator: fleet,
    delegateePublicKeyHex: keys.sensor.publicKeyHex,
  });
  return { keys, fleet, root, level1, level2, chain: [level1.delegation, level2.delegation], leaf: level2.childToken };
}

test("a two-level chain verifies PASS", () => {
  const { keys, root, chain, leaf } = setup();
  assert.equal(chain.length, 2);
  const result = verifyDelegationChain({
    rootToken: root,
    delegations: chain,
    rootPublicKeys: keys.operatorPublicKeys,
    nowSeconds: NOW + 200,
  });
  assert.equal(result.decision, "PASS", JSON.stringify(result.reasons));
  assert.equal(result.leafTask.robotId, "robot-7");
  assert.equal(result.leafTask.amountMaxPerOperation, "1");
  assert.equal(leaf.amountMaxPerOperation, "1");
});

test("a direct token is a chain of length zero", () => {
  const keys = makeRobotKeys();
  const root = issueCapabilityToken({ task: makeTask(keys), issuer: keys.operator }).token;
  const result = verifyDelegationChain({ rootToken: root, delegations: [], rootPublicKeys: keys.operatorPublicKeys, nowSeconds: NOW + 10 });
  assert.equal(result.decision, "PASS");
});

test("widening a ceiling is refused at creation and at verification", () => {
  const { keys, root } = setup();
  const widened = { ...makeTask(keys), amountMaxPerOperation: "99", amountMaxPerDay: "99" };
  const refused = createDelegation({
    parentToken: root,
    childTask: widened,
    delegator: keys.operator,
    delegateePublicKeyHex: keys.sensor.publicKeyHex,
  });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "AMOUNT_PER_OPERATION_ATTENUATED");

  // Forged chain: hand-build a widened child token signed by the operator.
  const { issueCapabilityToken: issue } = { issueCapabilityToken };
  const forgedChild = issue({ task: widened, issuer: keys.operator }).token;
  const result = verifyDelegationChain({
    rootToken: root,
    delegations: [{
      v: "RPG/1",
      kind: "DELEGATION",
      parentDigest: root.digest,
      childToken: forgedChild,
      delegatorPublicKeyHex: keys.operator.publicKeyHex,
      delegateePublicKeyHex: keys.sensor.publicKeyHex,
    }],
    rootPublicKeys: keys.operatorPublicKeys,
    nowSeconds: NOW + 200,
  });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.checks.some((check) => !check.ok && check.id.includes("AMOUNT_PER_OPERATION_ATTENUATED")));
});

test("a window wider than the parent is refused", () => {
  const { keys, root } = setup();
  const wider = { ...makeTask(keys), maxTtlSeconds: "2592000", issuedAt: NOW - 1000, expiresAt: NOW - 1000 + 2_592_000 };
  const refused = createDelegation({
    parentToken: root,
    childTask: wider,
    delegator: keys.operator,
    delegateePublicKeyHex: keys.sensor.publicKeyHex,
  });
  assert.equal(refused.ok, false);
  assert.ok(checkAttenuation(makeTask(keys), wider).some((rule) => rule.id === "WINDOW_ATTENUATED" && !rule.ok));
});

test("a wrong delegator or a broken parent link BLOCKs", () => {
  const { keys, root, chain } = setup();
  const wrongDelegator = structuredClone(chain);
  wrongDelegator[1].delegatorPublicKeyHex = keys.operator.publicKeyHex;
  const result = verifyDelegationChain({ rootToken: root, delegations: wrongDelegator, rootPublicKeys: keys.operatorPublicKeys, nowSeconds: NOW + 200 });
  assert.equal(result.decision, "BLOCK");

  const brokenLink = structuredClone(chain);
  brokenLink[1].parentDigest = "0".repeat(64);
  const linked = verifyDelegationChain({ rootToken: root, delegations: brokenLink, rootPublicKeys: keys.operatorPublicKeys, nowSeconds: NOW + 200 });
  assert.equal(linked.decision, "BLOCK");
  assert.ok(linked.checks.some((check) => !check.ok && check.id.includes("PARENT_LINK")));
});

test("a revoked leaf digest BLOCKs the chain", () => {
  const { keys, root, chain, leaf } = setup();
  const list = createRevocationList({
    serial: 1,
    revokedDigests: [leaf.digest],
    issuer: keys.operator,
    nowSeconds: NOW + 150,
  }).list;
  const result = verifyDelegationChain({
    rootToken: root,
    delegations: chain,
    rootPublicKeys: keys.operatorPublicKeys,
    revocationList: list,
    revocationPublicKeys: keys.operatorPublicKeys,
    nowSeconds: NOW + 200,
  });
  assert.equal(result.decision, "BLOCK");
  assert.ok(result.checks.some((check) => !check.ok && check.id === "TOKEN_NOT_REVOKED"));
});

test("a revoked robot BLOCKs, and a badly signed list BLOCKs everything", () => {
  const { keys, root, chain } = setup();
  const byRobot = createRevocationList({
    serial: 2,
    revokedRobots: ["robot-7"],
    issuer: keys.operator,
    nowSeconds: NOW + 150,
  }).list;
  const revoked = verifyDelegationChain({
    rootToken: root,
    delegations: chain,
    rootPublicKeys: keys.operatorPublicKeys,
    revocationList: byRobot,
    revocationPublicKeys: keys.operatorPublicKeys,
    nowSeconds: NOW + 200,
  });
  assert.equal(revoked.decision, "BLOCK");

  const forged = structuredClone(byRobot);
  forged.signature = "0".repeat(128);
  const invalid = verifyDelegationChain({
    rootToken: root,
    delegations: chain,
    rootPublicKeys: keys.operatorPublicKeys,
    revocationList: forged,
    revocationPublicKeys: keys.operatorPublicKeys,
    nowSeconds: NOW + 200,
  });
  assert.equal(invalid.decision, "BLOCK");
  assert.ok(invalid.checks.some((check) => !check.ok && check.id === "REVOCATION_VALID"));
});
