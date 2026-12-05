/**
 * FABRIC REST client.
 *
 * Mirrors the official SDK's surface (fabric-protocol/fabric, sdk/src/client.ts)
 * on top of this package's conventions: `ApiKey`/`Session` auth, an
 * Idempotency-Key on every non-GET, canonical error envelopes and at-least-once
 * event polling with deduplication.
 *
 *   const client = new FabricClient({ baseUrl, apiKey });
 *   await client.me();
 *   await client.searchListings({ ... });
 *   await client.createOffer({ unit_ids: [...] });
 *   await client.watchEvents({ onEvent, cursorStore, signal });
 *
 * The fetch implementation is injected, so the tests run against a local stub
 * and nothing here needs the network.
 */

import { randomUUID } from "node:crypto";

import { FabricError, assertFabricResponse, authHeader } from "./client.js";

export const DEFAULT_POLL_MS = 1000;
export const MAX_POLL_MS = 30_000;
export const DEFAULT_EVENT_LIMIT = 50;

function joinUrl(baseUrl, path) {
  return `${String(baseUrl).replace(/\/+$/, "")}${path}`;
}

function query(params = {}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export class FabricClient {
  constructor({ baseUrl, apiKey, sessionToken, fetchImpl = fetch, idempotencyKey } = {}) {
    if (!baseUrl) throw new TypeError("baseUrl is required");
    this.baseUrl = baseUrl;
    this.apiKey = apiKey ? String(apiKey) : "";
    this.sessionToken = sessionToken ? String(sessionToken) : "";
    this.fetchImpl = fetchImpl;
    this.idempotencyKey = idempotencyKey;
  }

  async request(method, path, { body, signal, idempotencyKey, headers = {} } = {}) {
    const verb = String(method).toUpperCase();
    const auth = this.apiKey || this.sessionToken ? authHeader({ apiKey: this.apiKey, sessionToken: this.sessionToken }) : null;
    const finalHeaders = { Accept: "application/json", ...headers };
    if (auth) finalHeaders.Authorization = auth;
    if (verb !== "GET" && verb !== "HEAD") {
      finalHeaders["Idempotency-Key"] = idempotencyKey || this.idempotencyKey || randomUUID();
    }
    if (body !== undefined) finalHeaders["Content-Type"] = "application/json";

    const response = await this.fetchImpl(joinUrl(this.baseUrl, path), {
      method: verb,
      headers: finalHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    const text = await response.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return assertFabricResponse({ status: response.status, body: parsed });
  }

  me() {
    return this.request("GET", "/v1/me");
  }

  getEvents({ since = null, limit, signal } = {}) {
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
      throw new RangeError("limit must be an integer between 1 and 100");
    }
    return this.request("GET", `/v1/events${query({ since, limit })}`, { signal });
  }

  searchListings(params = {}, { signal } = {}) {
    return this.request("POST", "/v1/search/listings", { body: params, signal });
  }

  createOffer(body = {}, { idempotencyKey, signal } = {}) {
    return this.request("POST", "/v1/offers", { body, idempotencyKey, signal });
  }

  recoveryStart(body = {}, { signal } = {}) {
    return this.request("POST", "/v1/recovery/start", { body, signal });
  }

  recoveryComplete(body = {}, { signal } = {}) {
    return this.request("POST", "/v1/recovery/complete", { body, signal });
  }

  loginSession({ apiKey } = {}, { signal } = {}) {
    return this.request("POST", "/v1/sessions", { body: apiKey ? { api_key: apiKey } : {}, signal });
  }

  /**
   * Poll GET /v1/events forever (at-least-once), deduplicating by event id and
   * persisting the cursor through cursorStore. Resolves when the signal aborts.
   *
   * @param {object} args
   * @param {(event:object) => (void|Promise<void>)} args.onEvent
   * @param {{load?:Function, save?:Function}} [args.cursorStore]
   * @param {AbortSignal} [args.signal]
   */
  async watchEvents({ onEvent, cursorStore = {}, signal, limit = DEFAULT_EVENT_LIMIT, minPollMs = DEFAULT_POLL_MS, maxPollMs = MAX_POLL_MS } = {}) {
    if (typeof onEvent !== "function") throw new TypeError("onEvent is required");
    let cursor = cursorStore.load ? await cursorStore.load() : null;
    const seen = new Set();
    let delay = Math.max(1, minPollMs);

    while (!signal?.aborted) {
      try {
        const page = await this.getEvents({ since: cursor, limit, signal });
        const events = Array.isArray(page?.events) ? page.events : [];
        for (const event of events) {
          const id = String(event?.id ?? "");
          if (!id || seen.has(id)) continue;
          seen.add(id);
          await onEvent(event);
        }
        if (page?.next_cursor) {
          cursor = page.next_cursor;
          if (cursorStore.save) await cursorStore.save(cursor);
        }
        delay = events.length ? Math.max(1, minPollMs) : Math.min(maxPollMs, delay * 2);
      } catch (err) {
        if (signal?.aborted) break;
        delay = Math.min(maxPollMs, delay * 2);
        if (!(err instanceof FabricError) && err?.name !== "AbortError") {
          // A transport failure is retried; a canonical API error is not hidden.
          await new Promise((resolve) => setTimeout(resolve, delay));
          continue;
        }
      }
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    }
    return { cursor, seen: seen.size };
  }
}

export function createFabricClient(options) {
  return new FabricClient(options);
}
