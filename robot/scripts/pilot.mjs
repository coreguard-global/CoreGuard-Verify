#!/usr/bin/env node
// One-command partner pilot: delegated capability -> authorization -> x402
// verify/settle (sandbox) -> completion -> audit -> daily anchor -> offline
// bundle sync. Everything is local and deterministic; no funds move.
//
//   node robot/scripts/pilot.mjs [--out evidence.json]
//
// The JSON summary is the evidence a partner can re-run and compare.

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { canonicalJson } from "../../piar1/packages/core/src/canonical.js";
import { utf8Bytes } from "../../piar1/packages/core/src/sha256.js";
import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { createDelegation, verifyDelegationChain, createRevocationList } from "../packages/core/src/robot-delegation.js";
import { authorizeOperation, verifyAuthorization, auditChain, measurementCore } from "../packages/core/src/robot-guard.js";
import { issueCompletion, verifyCompletion } from "../packages/core/src/robot-completion.js";
import { createBundle, verifyBundle, syncInto } from "../packages/core/src/robot-sync.js";
import { createDailyAnchor, verifyDailyAnchor, inclusionProof, verifyInclusionProof } from "../packages/core/src/robot-anchor.js";
import { createPaymentRequirements, createPiPaymentPayload, piToStroops } from "../../x402/packages/core/src/pi-scheme.js";
import { createFacilitator, sandboxSettler, createMemoryReplayStore } from "../../x402/packages/core/src/facilitator.js";

export const PILOT_NOW_SECONDS = 1_800_000_000;

const seed = (label) => createHash("sha256").update(`coreguard-robot-pilot:${label}`).digest("hex");

/**
 * Run the whole pilot offline. Returns a summary whose steps each record the
 * expected and actual decision; `ok` is true only when every step matched.
 */
export async function runPilot({ nowSeconds = PILOT_NOW_SECONDS } = {}) {
  const steps = [];
  const record = (name, expected, actual, detail = "") => {
    const step = { name, expected, actual, pass: expected === actual, detail: String(detail) };
    steps.push(step);
    return step;
  };

  const operator = createIssuer({ seedHex: seed("operator") });
  const fleet = createIssuer({ seedHex: seed("fleet") });
  const guard = createIssuer({ seedHex: seed("guard") });
  const sensor = createIssuer({ seedHex: seed("sensor") });
  const merchant = createIssuer({ seedHex: seed("merchant") });
  const destination = publicKeyToStrKey(merchant.publicKeyHex);

  const rootTask = {
    v: "RPG/1",
    network: "testnet",
    robotId: "fleet-1",
    operation: "deliver.parcel",
    destination,
    amountMaxPerOperation: "2",
    amountMaxPerDay: "10",
    maxTtlSeconds: "2592000",
    sensorPublicKeyHex: sensor.publicKeyHex,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + 2_592_000,
  };
  const rootToken = issueCapabilityToken({ task: rootTask, issuer: operator }).token;

  // --- Delegation: operator -> fleet -> robot, ceilings only ever shrink.
  const fleetTask = { ...rootTask, amountMaxPerOperation: "1.5", amountMaxPerDay: "8" };
  const level1 = createDelegation({
    parentToken: rootToken,
    childTask: fleetTask,
    delegator: operator,
    delegateePublicKeyHex: fleet.publicKeyHex,
  });
  const robotTask = { ...rootTask, robotId: "robot-7", amountMaxPerOperation: "1.5", amountMaxPerDay: "5" };
  const level2 = level1.ok
    ? createDelegation({
        parentToken: level1.childToken,
        childTask: robotTask,
        delegator: fleet,
        delegateePublicKeyHex: sensor.publicKeyHex,
      })
    : { ok: false, error: level1.error };
  record("delegation.create", "PASS", level1.ok && level2.ok ? "PASS" : "BLOCK", level2.error ?? "");

  const revocationList = createRevocationList({
    serial: 1,
    revokedDigests: [],
    revokedRobots: [],
    issuer: operator,
    nowSeconds: nowSeconds + 5,
  }).list;
  const chain = level1.ok && level2.ok
    ? verifyDelegationChain({
        rootToken,
        delegations: [level1.delegation, level2.delegation],
        rootPublicKeys: [operator.publicKeyHex],
        revocationList,
        revocationPublicKeys: [operator.publicKeyHex],
        nowSeconds: nowSeconds + 30,
      })
    : { decision: "BLOCK", code: "CHAIN_NOT_CREATED" };
  record("delegation.verify_chain", "PASS", chain.decision, chain.code ?? "");

  // --- Authorization: the leaf token gates the actual job.
  const leafToken = level2.childToken;
  const measurement = { value: "42", unit: "cm", timestamp: nowSeconds + 10 };
  const sensorSignature = sensor.sign(utf8Bytes(canonicalJson(measurementCore(robotTask, measurement))));

  const authorized = authorizeOperation({
    token: leafToken,
    issuerPublicKeys: [fleet.publicKeyHex],
    request: { operation: "deliver.parcel", amount: "1.5", destination, measurement, sensorSignature },
    issuer: guard,
    nowSeconds: nowSeconds + 20,
  });
  record("guard.authorize", "PASS", authorized.ok ? "PASS" : "BLOCK", authorized.code ?? "");
  if (!authorized.ok) return finish(steps, { robotId: robotTask.robotId, operation: robotTask.operation });

  const overLimit = authorizeOperation({
    token: leafToken,
    issuerPublicKeys: [fleet.publicKeyHex],
    request: { operation: "deliver.parcel", amount: "99", destination, measurement, sensorSignature },
    issuer: guard,
    nowSeconds: nowSeconds + 21,
  });
  record("guard.over_limit_refused", "BLOCK", overLimit.ok ? "PASS" : "BLOCK", overLimit.code ?? "");

  const authorizationCheck = verifyAuthorization({
    authorization: authorized.authorization,
    issuerPublicKeys: [guard.publicKeyHex],
    nowSeconds: nowSeconds + 30,
  });
  record("guard.verify_authorization", "PASS", authorizationCheck.decision, authorizationCheck.code ?? "");

  // --- x402: the authorization is the payment payload.
  const requirements = createPaymentRequirements({
    scheme: "exact",
    network: "testnet",
    amount: piToStroops(authorized.authorization.amount),
    payTo: destination,
    maxTimeoutSeconds: 300,
  });
  const paymentPayload = createPiPaymentPayload({
    resource: { url: "https://robot.example.com/actions/deliver", description: "one parcel delivery", mimeType: "application/json" },
    accepted: requirements,
    receipt: authorized.authorization.receipt,
    intent: authorized.authorization.intent,
  });
  const facilitator = createFacilitator({
    issuerPublicKeys: [guard.publicKeyHex],
    settler: sandboxSettler(),
    replayStore: createMemoryReplayStore(),
    nowSeconds: nowSeconds + 30,
  });
  const verified = facilitator.verify({ paymentPayload, paymentRequirements: requirements });
  record("x402.verify", "PASS", verified.isValid ? "PASS" : "BLOCK", verified.invalidReason ?? "");
  const settled = await facilitator.settle({ paymentPayload, paymentRequirements: requirements });
  record("x402.settle_sandbox", "PASS", settled.success ? "PASS" : "BLOCK", settled.errorReason ?? settled.transaction);
  const replayed = await facilitator.settle({ paymentPayload, paymentRequirements: requirements });
  record("x402.replay_refused", "BLOCK", replayed.success ? "PASS" : "BLOCK", replayed.errorReason ?? "");

  // --- Completion: signed outcome inside the authorization window.
  const completion = issueCompletion({
    authorization: authorized.authorization,
    outcome: { value: "42", unit: "cm", timestamp: nowSeconds + 100 },
    sensor,
    issuer: guard,
    startedAt: nowSeconds + 30,
    finishedAt: nowSeconds + 100,
  });
  record("completion.issue", "PASS", completion.ok ? "PASS" : "BLOCK", completion.error ?? "");
  const completionCheck = completion.ok
    ? verifyCompletion({ completion: completion.completion, authorization: authorized.authorization, issuerPublicKeys: [guard.publicKeyHex] })
    : { decision: "BLOCK", code: "NOT_ISSUED" };
  record("completion.verify", "PASS", completionCheck.decision, completionCheck.code ?? "");

  // --- Audit + daily anchor + inclusion proof.
  const audit = auditChain({ authorizations: [authorized.authorization], issuerPublicKeys: [guard.publicKeyHex], nowSeconds: nowSeconds + 120 });
  record("audit.chain", "PASS", audit.decision, audit.code ?? `total ${audit.total}`);

  const date = new Date(nowSeconds * 1000).toISOString().slice(0, 10);
  const anchor = createDailyAnchor({
    date,
    authorizations: [authorized.authorization],
    issuer: guard,
    issuedAt: nowSeconds + 200,
  });
  const anchorCheck = anchor.ok
    ? verifyDailyAnchor({ anchor: anchor.anchor, authorizations: [authorized.authorization], issuerPublicKeys: [guard.publicKeyHex], nowSeconds: nowSeconds + 300 })
    : { decision: "BLOCK", code: anchor.code };
  record("anchor.verify", "PASS", anchorCheck.decision, anchorCheck.code ?? anchor.anchor?.root ?? "");
  const proof = anchor.ok ? inclusionProof([authorized.authorization.receipt.digest], 0) : [];
  record("anchor.inclusion_proof", "PASS", verifyInclusionProof({ root: anchor.anchor?.root, receiptDigest: authorized.authorization.receipt.digest, proof }) ? "PASS" : "BLOCK");

  // --- Offline bundle: sign, verify, sync twice (second time adds nothing).
  const bundle = createBundle({
    robotId: robotTask.robotId,
    authorizations: [authorized.authorization],
    completions: completion.ok ? [completion.completion] : [],
    signer: sensor,
    createdAt: nowSeconds + 300,
  });
  record("offline.bundle_create", "PASS", bundle.ok ? "PASS" : "BLOCK", bundle.error ?? "");
  const bundleCheck = bundle.ok
    ? verifyBundle({ bundle: bundle.bundle, issuerPublicKeys: [guard.publicKeyHex], nowSeconds: nowSeconds + 300 })
    : { decision: "BLOCK", code: "NOT_CREATED", counts: {} };
  record("offline.bundle_verify", "PASS", bundleCheck.decision, bundleCheck.code ?? "");
  const firstSync = bundle.ok ? syncInto({}, bundle.bundle) : { addedAuthorizations: -1, addedCompletions: -1 };
  const secondSync = bundle.ok ? syncInto(firstSync, bundle.bundle) : { addedAuthorizations: -1, addedCompletions: -1 };
  record("offline.sync_idempotent", "PASS", firstSync.addedAuthorizations === 1 && secondSync.addedAuthorizations === 0 && secondSync.addedCompletions === 0 ? "PASS" : "BLOCK");

  return finish(steps, {
    robotId: robotTask.robotId,
    operation: robotTask.operation,
    amount: authorized.authorization.amount,
    authorizationReceiptId: authorized.authorization.receiptId,
    x402Transaction: settled.transaction,
    anchorRoot: anchor.anchor?.root ?? null,
    bundleDigest: bundle.bundle?.digest ?? null,
    totalAuthorized: audit.total,
  });
}

function finish(steps, summary) {
  return {
    ok: steps.every((step) => step.pass),
    generatedAtSeconds: PILOT_NOW_SECONDS,
    steps,
    summary,
    executionProof: "NOT_INCLUDED",
    note: "Sandbox pilot: the x402 settlement is labelled sandbox and moves no funds.",
  };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const summary = await runPilot();
  const outIndex = process.argv.indexOf("--out");
  const out = outIndex >= 0 ? process.argv[outIndex + 1] : null;
  if (out) writeFileSync(out, JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.ok ? 0 : 1);
}
