/**
 * FABRIC REST/MCP client conventions.
 *
 * From fabric-protocol/fabric docs/specs and sdk/src/http.ts:
 *   - auth is `Authorization: ApiKey <key>` or `Authorization: Session <token>`
 *     (Bearer is NOT a FABRIC scheme);
 *   - every non-GET carries an `Idempotency-Key`;
 *   - errors arrive in a canonical envelope { error: { code, message, details } }
 *     and must be parsed, never stringified into a generic failure.
 *
 * This module is transport-free: it builds headers and parses envelopes. The
 * HTTP call itself belongs to the caller (or to fabric/packages/core/src/mcp.js
 * for JSON-RPC).
 */

import { randomUUID } from "node:crypto";

export const AUTH_API_KEY = "ApiKey";
export const AUTH_SESSION = "Session";

/**
 * @param {{apiKey?:string, sessionToken?:string}} credentials
 * @returns {string} the Authorization header value
 */
export function authHeader({ apiKey, sessionToken } = {}) {
  const key = String(apiKey || "").trim();
  const session = String(sessionToken || "").trim();
  if (key) return `${AUTH_API_KEY} ${key}`;
  if (session) return `${AUTH_SESSION} ${session}`;
  throw new TypeError("an apiKey or sessionToken is required");
}

/**
 * Headers for one FABRIC call. A mutating call gets an Idempotency-Key unless
 * the caller supplied one (their own retry must reuse it).
 */
export function fabricHeaders({ apiKey, sessionToken, method = "GET", idempotencyKey, extra = {} } = {}) {
  const headers = { Accept: "application/json", ...extra };
  if (apiKey || sessionToken) headers.Authorization = authHeader({ apiKey, sessionToken });
  const verb = String(method).toUpperCase();
  if (verb !== "GET" && verb !== "HEAD") headers["Idempotency-Key"] = idempotencyKey || randomUUID();
  return headers;
}

export class FabricError extends Error {
  constructor({ code, message, details, status }) {
    super(message || code || "fabric error");
    this.name = "FabricError";
    this.code = code || "unknown_error";
    this.details = details ?? null;
    this.status = status ?? null;
  }
}

/**
 * Parse a FABRIC error envelope. Returns null when the body is not one.
 * @param {unknown} body
 * @param {number} [status]
 */
export function parseErrorEnvelope(body, status) {
  if (!body || typeof body !== "object") return null;
  const error = body.error;
  if (!error || typeof error !== "object") return null;
  if (typeof error.code !== "string" || !error.code) return null;
  return new FabricError({ code: error.code, message: error.message, details: error.details, status });
}

/** Throw a typed FabricError for a non-2xx response, or a generic one. */
export function assertFabricResponse({ status, body }) {
  if (status >= 200 && status < 300) return body;
  const envelope = parseErrorEnvelope(body, status);
  if (envelope) throw envelope;
  throw new FabricError({ code: `http_${status}`, message: `unexpected HTTP ${status}`, status });
}
