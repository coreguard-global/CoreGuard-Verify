/**
 * OM1 adapter — a Robot Payment Guard register tool.
 *
 * This is a *prototype bridge*, not an OpenMind integration claim. It exposes
 * the guard as one OM1-style tool (`register_tool` shape: name, description,
 * JSON-schema parameters, handler) so a robot runtime can call
 * `authorize_robot_operation` before paying for a service, and
 * `verify_robot_completion` before releasing the payment.
 *
 * The handler is pure and offline: it needs the verified capability token, the
 * pinned issuer keys and the sensor signature. It returns a structured decision
 * the runtime can gate on; it never moves money itself.
 */

import { authorizeOperation, verifyAuthorization } from "../core/src/robot-guard.js";
import { issueCompletion, verifyCompletion } from "../core/src/robot-completion.js";
import { verifyRoboPayAck } from "./robopay.js";

export const OM1_ADAPTER_VERSION = "RPG/1-OM1/1";

export const ROBOT_GUARD_TOOL = Object.freeze({
  name: "authorize_robot_operation",
  description:
    "Check a per-operation robot spending cap and issue a signed PIAR/1 authorization receipt. " +
    "Call before paying for any robot service. Returns BLOCK unless the capability token, operation, " +
    "amount, destination, daily total and sensor signature all pass.",
  parameters: Object.freeze({
    type: "object",
    additionalProperties: false,
    required: ["operation", "amount", "destination", "measurement", "sensorSignature"],
    properties: Object.freeze({
      operation: Object.freeze({ type: "string", description: "operation id, must equal the token operation" }),
      amount: Object.freeze({ type: "string", description: "decimal amount in PI, at most 7 fractional digits" }),
      destination: Object.freeze({ type: "string", description: "Pi address (G...) the payment goes to" }),
      measurement: Object.freeze({
        type: "object",
        additionalProperties: false,
        required: ["value", "unit", "timestamp"],
        properties: Object.freeze({
          value: Object.freeze({ type: "string" }),
          unit: Object.freeze({ type: "string" }),
          timestamp: Object.freeze({ type: "integer", description: "epoch seconds" }),
        }),
      }),
      sensorSignature: Object.freeze({ type: "string", description: "64-byte Ed25519 hex signature over the measurement core" }),
      paymentId: Object.freeze({ type: "string", description: "optional Pi payment id" }),
    }),
  }),
});

export const ROBOT_COMPLETION_TOOL = Object.freeze({
  name: "verify_robot_completion",
  description:
    "Verify a completion receipt against its authorization before releasing payment. " +
    "Checks the sensor signature, the issuer countersignature, the authorization digest link and the time window.",
  parameters: Object.freeze({
    type: "object",
    additionalProperties: false,
    required: ["completion", "authorization"],
    properties: Object.freeze({
      completion: Object.freeze({ type: "object", description: "RPG/1 completion receipt" }),
      authorization: Object.freeze({ type: "object", description: "RPG/1 authorization envelope" }),
    }),
  }),
});

export const ROBOT_ACK_TOOL = Object.freeze({
  name: "verify_robot_ack",
  description:
    "Verify a RoboPay tunnel acknowledgement against the dispatch it claims to receive: " +
    "robot signature over the ack core, digest binding to the exact dispatch payload, robot id, " +
    "and freshness window. Call after dispatch and before accepting completion.",
  parameters: Object.freeze({
    type: "object",
    additionalProperties: false,
    required: ["dispatch", "ack"],
    properties: Object.freeze({
      dispatch: Object.freeze({ type: "object", description: "ROBOPAY/1 TASK_DISPATCH payload" }),
      ack: Object.freeze({ type: "object", description: "ROBOPAY/1 TASK_ACK signed by the robot key" }),
    }),
  }),
});

/**
 * Build an OM1-style tool registry bound to one capability token and issuer.
 * The returned handlers match OM1's tool-call shape ({ name, parameters }) and
 * answer `{ allowed, decision, ... }` — a runtime must refuse on `allowed:false`.
 *
 * @param {object} args
 * @param {object} args.token
 * @param {string|string[]} args.issuerPublicKeys
 * @param {object} args.issuer        guard issuer { publicKeyHex, sign }
 * @param {object} args.sensor        robot sensor { publicKeyHex, sign }
 * @param {number} args.nowSeconds
 * @param {string} [args.spentToday="0"]
 */
export function createOm1ToolRegistry({
  token,
  issuerPublicKeys,
  operatorPublicKeys,
  issuer,
  sensor,
  nowSeconds,
  spentToday = "0",
} = {}) {
  const tokenKeys = operatorPublicKeys ?? issuerPublicKeys ?? [];
  const guardKeys = issuerPublicKeys ?? [];
  const tools = new Map([
    [ROBOT_GUARD_TOOL.name, ROBOT_GUARD_TOOL],
    [ROBOT_COMPLETION_TOOL.name, ROBOT_COMPLETION_TOOL],
    [ROBOT_ACK_TOOL.name, ROBOT_ACK_TOOL],
  ]);

  async function handle({ name, parameters } = {}) {
    if (!tools.has(name)) {
      return { allowed: false, decision: "BLOCK", code: "UNKNOWN_TOOL", error: `unknown tool ${name}` };
    }
    if (name === ROBOT_GUARD_TOOL.name) {
      const result = authorizeOperation({
        token,
        issuerPublicKeys: tokenKeys,
        request: parameters,
        issuer,
        nowSeconds,
        spentToday,
      });
      return {
        allowed: result.ok,
        decision: result.ok ? "ALLOW" : "BLOCK",
        code: result.code,
        error: result.error,
        authorization: result.authorization,
        executionProof: "NOT_INCLUDED",
      };
    }
    if (name === ROBOT_ACK_TOOL.name) {
      const { dispatch, ack } = parameters ?? {};
      const ackVerified = verifyRoboPayAck({
        ack,
        dispatch,
        robotPublicKeyHex: sensor?.publicKeyHex,
        nowSeconds,
      });
      const ackAllowed = ackVerified.decision === "PASS";
      return {
        allowed: ackAllowed,
        decision: ackAllowed ? "ALLOW" : "BLOCK",
        code: ackAllowed ? null : ackVerified.code,
        error: ackAllowed ? null : ackVerified.reasons[0]?.message ?? "ack verification failed",
        ack,
        executionProof: "NOT_INCLUDED",
      };
    }
    const { completion, authorization } = parameters ?? {};
    const verified = verifyCompletion({ completion, authorization, issuerPublicKeys: guardKeys });
    // The authorization itself must also verify before money is released.
    const authVerified = verifyAuthorization({ authorization, issuerPublicKeys: guardKeys, nowSeconds });
    const allowed = verified.decision === "PASS" && authVerified.decision === "PASS";
    return {
      allowed,
      decision: allowed ? "ALLOW" : "BLOCK",
      code: allowed ? null : verified.code ?? authVerified.code,
      error: allowed ? null : verified.reasons[0]?.message ?? authVerified.reasons[0]?.message ?? "verification failed",
      completion,
      executionProof: "NOT_INCLUDED",
    };
  }

  return {
    version: OM1_ADAPTER_VERSION,
    tools: [...tools.values()],
    handle,
    // Issue a completion for an authorized envelope (sensor signs, guard countersigns).
    complete: (args) => issueCompletion({ ...args, sensor }),
  };
}
