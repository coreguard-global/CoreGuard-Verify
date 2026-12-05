import { createHash } from "node:crypto";

import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { canonicalJson } from "../../piar1/packages/core/src/canonical.js";

export const NOW = 1_800_000_000;
export const NETWORK = "testnet";

export function seed(label) {
  return createHash("sha256").update(`coreguard-robot-test:${label}`).digest("hex");
}

/** Deterministic keys reused across the robot tests. */
export function makeRobotKeys() {
  const operator = createIssuer({ seedHex: seed("operator") });
  const guard = createIssuer({ seedHex: seed("guard") });
  const sensor = createIssuer({ seedHex: seed("sensor") });
  const merchant = createIssuer({ seedHex: seed("merchant") });
  const destination = publicKeyToStrKey(merchant.publicKeyHex);
  return {
    operator,
    guard,
    sensor,
    merchant,
    destination,
    operatorPublicKeys: [operator.publicKeyHex],
    guardPublicKeys: [guard.publicKeyHex],
  };
}

export function makeTask(keys, overrides = {}) {
  const nowSeconds = overrides.nowSeconds ?? NOW;
  const ttl = overrides.maxTtlSeconds ?? "2592000";
  return {
    v: "RPG/1",
    network: NETWORK,
    robotId: "robot-7",
    operation: "deliver.parcel",
    destination: keys.destination,
    amountMaxPerOperation: "2",
    amountMaxPerDay: "10",
    maxTtlSeconds: String(ttl),
    sensorPublicKeyHex: keys.sensor.publicKeyHex,
    issuedAt: nowSeconds,
    expiresAt: nowSeconds + Number(ttl),
    ...overrides,
  };
}

/** Sign the measurement core exactly as the guard verifies it. */
export function signMeasurement(sensor, task, measurement) {
  const core = {
    v: "RPG/1",
    robotId: task.robotId,
    operation: task.operation,
    value: measurement.value,
    unit: measurement.unit,
    timestamp: measurement.timestamp,
  };
  const bytes = new TextEncoder().encode(canonicalJson(core));
  return sensor.sign(bytes);
}
