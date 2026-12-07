/**
 * FABRIC → OM1 → RoboPay robotics pipeline (one tested seam).
 *
 * The pieces existed separately — offer→RobotTask builder, OM1 guard
 * tools, RoboPay dispatch gate, signed FABRIC webhooks — but nothing
 * tied them into a single fail-closed run. This pipeline does:
 *
 *   FABRIC offer ──► RobotTask (operator-signed token)
 *                 ──► OM1 authorize_robot_operation (guard ALLOW/BLOCK)
 *                 ──► RoboPay dispatch (only on verified ALLOW)
 *                 ──► completion receipt (sensor + guard countersign)
 *                 ──► OM1 verify_robot_completion before release
 *
 * Every transition emits a FABRIC-shaped event; when a webhook secret is
 * supplied each event is HMAC-signed (official FABRIC scheme) and
 * re-verified before it is recorded. Any BLOCK stops the pipeline:
 * no dispatch payload, no completion, decision BLOCK. The pipeline
 * never moves money, never drives hardware — the RoboPay tunnel and
 * the robot controller own those; this proves the payment side was
 * authorized before anything was dispatched.
 */

import { robotTaskFromOffer } from "../../../fabric/packages/core/src/offer-task.js";
import { signWebhook, verifyWebhookSignature } from "../../../fabric/packages/core/src/webhooks.js";
import { canonicalJson } from "../../../piar1/packages/core/src/canonical.js";
import { sha256Hex, utf8Bytes } from "../../../piar1/packages/core/src/sha256.js";
import { issueCompletion, verifyCompletion } from "../core/src/robot-completion.js";
import { measurementCore, verifyAuthorization } from "../core/src/robot-guard.js";
import { issueCapabilityToken } from "../core/src/robot-task.js";
import { createOm1ToolRegistry } from "./om1.js";
import { buildRoboPayDispatch, verifyRoboPayAck, verifyRoboPayDispatch } from "./robopay.js";

export const PIPELINE_VERSION = "RPG-FABRIC-ROBOTICS/1";

const digestOf = (value) => sha256Hex(canonicalJson(value));

/**
 * Run the full FABRIC-offer → robot-execution payment pipeline offline.
 *
 * @param {object} args
 * @param {object} args.offer      accepted FABRIC offer ({ id })
 * @param {object} [args.unit]     FABRIC inventory unit ({ id, categoryId })
 * @param {{amount:string,currency:string}} args.price agreed price (PI only)
 * @param {object} args.robot      { robotId, payee, sensorPublicKeyHex }
 * @param {object} args.limits     { operation, amountMaxPerOperation, amountMaxPerDay, maxTtlSeconds }
 * @param {object} args.operatorIssuer  capability token signer { publicKeyHex, sign }
 * @param {object} args.guardIssuer     guard authorization issuer
 * @param {object} args.sensorIssuer    robot sensor issuer (measurement signer)
 * @param {object} args.measurement     { value, unit, timestamp }
 * @param {object} [args.outcome]       completion outcome (defaults to measurement)
 * @param {number} args.nowSeconds
 * @param {number} [args.startedAt]     completion window start (default nowSeconds)
 * @param {number} [args.finishedAt]    completion window end (default start+60, clamped to expiry)
 * @param {{acknowledge:(dispatch:object)=>(object|Promise<object>), robotPublicKeyHex:string}} [args.tunnel]
 *        optional RoboPay tunnel: when present, its signed acknowledgement
 *        must verify before any completion is accepted
 * @param {string} [args.fabricWebhookSecret] when set, events are HMAC-signed and re-verified
 * @param {string} [args.fabricDeliveryUrl] when set, signed events are POSTed there after completion
 * @param {Function} [args.fabricFetchImpl] injectable fetch for delivery (tests)
 * @param {string} [args.network="testnet"]
 */
export async function runFabricRoboticsPipeline({
  offer,
  unit,
  price,
  robot,
  limits,
  operatorIssuer,
  guardIssuer,
  sensorIssuer,
  operatorPublicKeys,
  guardPublicKeys,
  measurement,
  outcome,
  nowSeconds,
  startedAt,
  finishedAt,
  tunnel = null,
  fabricDeliveryUrl = null,
  fabricFetchImpl = null,
  fabricWebhookSecret = null,
  network = "testnet",
} = {}) {
  const steps = [];
  const events = [];
  const record = (name, decision, detail = "") => {
    const step = { name, decision, pass: decision === "PASS" || decision === "ALLOW", detail: String(detail) };
    steps.push(step);
    return step;
  };
  const blocked = (code, error, extra = {}) => ({
    ok: false,
    decision: "BLOCK",
    code,
    error,
    steps,
    events,
    task: null,
    provenance: null,
    authorization: null,
    robopayDispatch: null,
    robopayAck: null,
    delivery: null,
    completion: null,
    ...extra,
  });

  const emit = (type, data) => {
    const event = { v: PIPELINE_VERSION, type, occurredAt: nowSeconds, data };
    const rawBody = canonicalJson(event);
    let headers = null;
    let verified = null;
    if (fabricWebhookSecret) {
      headers = signWebhook({ rawBody, secret: fabricWebhookSecret, timestamp: nowSeconds });
      verified = verifyWebhookSignature(rawBody, headers, fabricWebhookSecret, { now: nowSeconds }).ok;
    }
    events.push({ event, rawBody, headers, verified });
  };

  // 1 · FABRIC offer → RobotTask (PI-only; provenance stays beside the task)
  let task;
  let provenance;
  try {
    ({ task, provenance } = robotTaskFromOffer({ offer, unit, price, robot, limits, nowSeconds, network }));
  } catch (e) {
    record("offer_to_task", "BLOCK", e.message);
    return blocked("OFFER_REJECTED", e.message);
  }
  record("offer_to_task", "PASS", `offer ${provenance.offerId} → task ${task.robotId}/${task.operation}`);
  emit("offer.accepted", { offerId: provenance.offerId, unitId: provenance.unitId, agreedPricePi: provenance.agreedPrice, robotId: task.robotId, operation: task.operation });

  // 2 · Operator-signed capability token
  const issued = issueCapabilityToken({ task, issuer: operatorIssuer });
  if (!issued.ok || !issued.token) {
    record("capability_token", "BLOCK", issued.error);
    return blocked(issued.code || "TOKEN_FAILED", issued.error, { task, provenance });
  }
  record("capability_token", "PASS", "token issued");

  // 3 · OM1 authorize tool (sensor-bound measurement, pinned keys)
  const sensorSignature = sensorIssuer.sign(utf8Bytes(canonicalJson(measurementCore(task, measurement))));
  const registry = createOm1ToolRegistry({
    token: issued.token,
    issuerPublicKeys: guardPublicKeys,
    operatorPublicKeys,
    issuer: guardIssuer,
    sensor: sensorIssuer,
    nowSeconds,
  });
  const authorized = await registry.handle({
    name: "authorize_robot_operation",
    parameters: {
      operation: task.operation,
      amount: provenance.agreedPrice,
      destination: task.destination,
      measurement,
      sensorSignature,
    },
  });
  if (!authorized.allowed) {
    record("om1_authorize", "BLOCK", authorized.error || authorized.code);
    return blocked(authorized.code || "AUTHORIZATION_BLOCKED", authorized.error || "OM1 authorization refused", { task, provenance });
  }
  const authorization = authorized.authorization;
  record("om1_authorize", "ALLOW", `receipt ${authorization.receiptId}`);
  emit("payment.authorized", { receiptId: authorization.receiptId, amountPi: authorization.amount, destination: authorization.destination, authorizationDigest: authorization.receipt.digest });

  // 4 · RoboPay dispatch gate (re-verifies the authorization itself)
  const built = buildRoboPayDispatch({ authorization, provenance, issuerPublicKeys: guardPublicKeys, nowSeconds });
  if (!built.ok) {
    record("robopay_dispatch", "BLOCK", built.error);
    return blocked(built.code || "DISPATCH_BLOCKED", built.error, { task, provenance, authorization });
  }
  const dispatchCheck = verifyRoboPayDispatch({ dispatch: built.dispatch, authorization, issuerPublicKeys: guardPublicKeys, nowSeconds });
  if (dispatchCheck.decision !== "PASS") {
    record("robopay_dispatch", "BLOCK", dispatchCheck.reasons[0]?.message);
    return blocked(dispatchCheck.code || "DISPATCH_BLOCKED", "dispatch re-verification failed", { task, provenance, authorization });
  }
  record("robopay_dispatch", "PASS", `dispatch bound to ${authorization.receiptId}`);
  emit("task.dispatched", { robotId: built.dispatch.robotId, operation: built.dispatch.operation, dispatchDigest: digestOf(built.dispatch), authorizationDigest: built.dispatch.authorizationDigest });

  // 4b · Tunnel acknowledgement: dispatch is not delivery. When a tunnel
  // is configured, its signed ack must verify before completion counts.
  let ack = null;
  if (tunnel) {
    let ackResult;
    try {
      ackResult = await tunnel.acknowledge(built.dispatch);
    } catch (e) {
      record("robopay_ack", "BLOCK", e.message);
      return blocked("ACK_FAILED", `tunnel acknowledge failed: ${e.message}`, { task, provenance, authorization, robopayDispatch: built.dispatch });
    }
    ack = ackResult?.ack ?? ackResult;
    const ackCheck = verifyRoboPayAck({
      ack,
      dispatch: built.dispatch,
      robotPublicKeyHex: tunnel.robotPublicKeyHex,
      nowSeconds,
    });
    if (ackCheck.decision !== "PASS") {
      record("robopay_ack", "BLOCK", ackCheck.reasons[0]?.message ?? ackCheck.code);
      return blocked(ackCheck.code || "ACK_BLOCKED", "tunnel acknowledgement did not verify", { task, provenance, authorization, robopayDispatch: built.dispatch });
    }
    record("robopay_ack", "PASS", `robot acknowledged dispatch at ${ack.receivedAt}`);
    emit("task.acknowledged", { robotId: ack.robotId, dispatchDigest: ack.dispatchDigest, receivedAt: ack.receivedAt });
  }

  // 5 · Completion (sensor-measured outcome, guard countersignature)
  const start = startedAt ?? nowSeconds;
  const finish = finishedAt ?? Math.min(start + 60, authorization.expiresAt);
  const completed = issueCompletion({
    authorization,
    outcome: outcome ?? measurement,
    sensor: sensorIssuer,
    issuer: guardIssuer,
    startedAt: start,
    finishedAt: finish,
  });
  if (!completed.ok) {
    record("completion_issue", "BLOCK", completed.error);
    return blocked(completed.code || "COMPLETION_FAILED", completed.error, { task, provenance, authorization, robopayDispatch: built.dispatch, robopayAck: ack });
  }
  record("completion_issue", "PASS", "completion receipt issued");

  // 6 · Release gate: OM1 completion tool + direct verification must both pass
  const viaTool = await registry.handle({ name: "verify_robot_completion", parameters: { completion: completed.completion, authorization } });
  const direct = verifyCompletion({ completion: completed.completion, authorization, issuerPublicKeys: guardPublicKeys });
  const authAgain = verifyAuthorization({ authorization, issuerPublicKeys: guardPublicKeys, nowSeconds });
  if (!viaTool.allowed || direct.decision !== "PASS" || authAgain.decision !== "PASS") {
    record("completion_verify", "BLOCK", viaTool.error || direct.code || authAgain.code);
    return blocked("COMPLETION_BLOCKED", "completion verification failed", { task, provenance, authorization, robopayDispatch: built.dispatch, robopayAck: ack, completion: completed.completion });
  }
  record("completion_verify", "PASS", "completion verified before release");
  emit("task.completed", { robotId: task.robotId, completionDigest: digestOf(completed.completion), authorizationDigest: authorization.receipt.digest });

  // 7 · FABRIC event delivery (only when configured): signed events are
  // POSTed to the configured endpoint; any failure surfaces honestly.
  let delivery = null;
  if (fabricDeliveryUrl) {
    delivery = await deliverFabricEvents(events, { url: fabricDeliveryUrl, fetchImpl: fabricFetchImpl });
    if (!delivery.ok) {
      record("fabric_delivery", "BLOCK", `${delivery.results.filter((r) => !r.ok).length}/${delivery.results.length} events failed delivery`);
      return {
        ok: false,
        decision: "BLOCK",
        code: "FABRIC_DELIVERY_FAILED",
        error: "one or more FABRIC events failed delivery",
        steps,
        events,
        delivery,
        task,
        provenance,
        authorization,
        robopayDispatch: built.dispatch,
        robopayAck: ack,
        completion: completed.completion,
      };
    }
    record("fabric_delivery", "PASS", `${delivery.results.length} events delivered`);
  }

  return {
    ok: events.every((e) => e.verified !== false),
    decision: "ALLOW",
    code: null,
    error: null,
    steps,
    events,
    task,
    provenance,
    authorization,
    robopayDispatch: built.dispatch,
    robopayAck: ack,
    delivery,
    completion: completed.completion,
  };
}

/**
 * Deliver signed pipeline events to a FABRIC webhook endpoint, in order.
 * Each event is POSTed with its HMAC signature headers; a non-2xx or a
 * thrown fetch marks that event failed (never silently dropped).
 */
export async function deliverFabricEvents(events, { url, fetchImpl = fetch } = {}) {
  if (!url) throw new TypeError("deliverFabricEvents requires a url");
  const results = [];
  for (const entry of events) {
    const type = entry.event?.type ?? null;
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { ...(entry.headers ?? {}), "content-type": "application/json" },
        body: entry.rawBody,
      });
      const status = typeof res?.status === "number" ? res.status : 0;
      const ok = typeof res?.ok === "boolean" ? res.ok : status >= 200 && status < 300;
      results.push({ type, ok, status });
    } catch (e) {
      results.push({ type, ok: false, status: 0, error: e.message });
    }
  }
  return { ok: results.every((r) => r.ok), results };
}
