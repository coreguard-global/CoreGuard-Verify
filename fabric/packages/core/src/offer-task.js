/**
 * From an accepted FABRIC offer to a Robot Payment Guard task.
 *
 * FABRIC is a marketplace: nodes publish units/requests, negotiate offers, and
 * settle off-platform. When a robot operator accepts an offer, the robot still
 * needs a bounded, signed permission to spend before it acts. This builder is
 * that seam.
 *
 * It takes explicit, already-normalized inputs on purpose: this repository has
 * no FABRIC server to test against, so it never guesses at their internal offer
 * object. `price` is { amount, currency } exactly as agreed; anything that is
 * not PI is refused, because the guard can only authorize Pi.
 *
 * Output is a RobotTask (robot/packages/core/src/robot-task.js) which the
 * operator signs into a capability token.
 */

import { normalizePiAmount } from "../../../../piar1/packages/core/src/intent.js";

const OPERATION_RE = /^[a-z][a-z0-9._-]{0,63}$/;

/**
 * @param {object} args
 * @param {{id:string}} args.offer       the accepted FABRIC offer (id is recorded)
 * @param {{id?:string, categoryId?:string}} [args.unit]  the inventory unit
 * @param {{amount:string, currency:string}} args.price  the agreed price
 * @param {object} args.robot           { robotId, payee, sensorPublicKeyHex }
 * @param {object} args.limits          { operation, amountMaxPerOperation, amountMaxPerDay, maxTtlSeconds }
 * @param {number} args.nowSeconds
 * @param {string} [args.network="testnet"]
 */
export function robotTaskFromOffer({ offer, unit, price, robot, limits, nowSeconds, network = "testnet" } = {}) {
  if (!offer || typeof offer.id !== "string" || !offer.id) throw new TypeError("offer.id is required");
  if (!price || typeof price !== "object") throw new TypeError("price { amount, currency } is required");
  if (String(price.currency || "").toUpperCase() !== "PI") {
    throw new TypeError(`the guard only authorizes PI, got ${JSON.stringify(price.currency)}`);
  }
  if (!robot || typeof robot.robotId !== "string" || typeof robot.payee !== "string" || typeof robot.sensorPublicKeyHex !== "string") {
    throw new TypeError("robot { robotId, payee, sensorPublicKeyHex } is required");
  }
  if (!limits || typeof limits.operation !== "string" || !OPERATION_RE.test(limits.operation)) {
    throw new TypeError("limits.operation must be a lowercase dotted identifier");
  }
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds < 0) throw new TypeError("nowSeconds must be a non-negative safe integer");

  const agreed = normalizePiAmount(String(price.amount));
  const perOperation = normalizePiAmount(String(limits.amountMaxPerOperation ?? agreed));
  const perDay = normalizePiAmount(String(limits.amountMaxPerDay ?? perOperation));
  const ttl = String(limits.maxTtlSeconds ?? 3600);

  const task = {
    v: "RPG/1",
    network,
    robotId: robot.robotId,
    operation: limits.operation,
    destination: robot.payee,
    amountMaxPerOperation: perOperation,
    amountMaxPerDay: perDay,
    maxTtlSeconds: ttl,
    sensorPublicKeyHex: robot.sensorPublicKeyHex,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + Number(ttl),
  };
  // Provenance is returned beside the task, never inside it: the signed task
  // has a closed field set and an extra field is refused.
  return {
    task,
    provenance: { source: "FABRIC", offerId: offer.id, unitId: unit?.id ?? null, categoryId: unit?.categoryId ?? null, agreedPrice: agreed },
  };
}
