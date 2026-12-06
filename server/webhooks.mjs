// Tenant webhooks — signed, retried, and honest about what a delivery means.
//
// A delivery is a notification, never a source of truth: the receipt and the
// ledger are. Every delivery carries an HMAC over `${timestamp}.${body}` with a
// per-tenant secret, so a receiver can prove the body came from this server and
// is fresh, and can ignore a replay outside the window.
//
// Delivery is at-least-once with bounded retries and a recorded attempt log. A
// failed delivery never fails the payment: the payment is already sealed, and a
// webhook is a courtesy, not the transaction.
//
// Sandbox deployments may target loopback so a developer can test with a local
// listener; a live deployment requires https and refuses private addresses.

import { createHmac, randomBytes } from 'node:crypto';

import { db, save, event, newId } from './store.mjs';

export const MAX_ATTEMPTS = 5;
export const BACKOFF_MS = [2_000, 10_000, 60_000, 300_000];
export const REPLAY_WINDOW_SECONDS = 300;
export const MAX_BODY_CHARS = 16_000;

export const WEBHOOK_EVENTS = Object.freeze([
  'payment.authorized',
  'payment.settled',
  'payment.blocked',
  'refund.settled',
  'refund.refused',
  'dispute.opened',
  'dispute.resolved',
  'mandate.created',
  'mandate.revoked',
]);

function list(name) {
  const state = db();
  if (!Array.isArray(state[name])) state[name] = [];
  return state[name];
}

export const endpoints = () => list('webhookEndpoints');
export const deliveries = () => list('webhookDeliveries');
export const endpointsFor = (tenantId) => endpoints().filter((endpoint) => endpoint.tenantId === tenantId);

/** The tenant's signing secret: generated once, returned only to the owner. */
export function webhookSecret(tenant) {
  if (!tenant.webhookSecret) {
    tenant.webhookSecret = randomBytes(24).toString('hex');
    save();
  }
  return tenant.webhookSecret;
}

export function signDelivery(secret, timestamp, body) {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

const PRIVATE_HOST_RE =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|::1|172\.(1[6-9]|2\d|3[01])\.)/i;

/**
 * A webhook target has to be reachable and, outside the sandbox lane, public.
 * Refusing here is better than making the server a proxy for internal networks.
 */
export function checkEndpointUrl(url, { sandbox }) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    return { ok: false, error: 'url must be an absolute http(s) URL' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'url must be http or https' };
  }
  const host = parsed.hostname;
  if (sandbox) {
    if (parsed.protocol === 'https:' || PRIVATE_HOST_RE.test(host)) return { ok: true };
    return { ok: true }; // any http host is fine in the sandbox lane
  }
  if (parsed.protocol !== 'https:') return { ok: false, error: 'a live deployment requires https for webhooks' };
  if (PRIVATE_HOST_RE.test(host)) return { ok: false, error: 'a live deployment refuses private webhook targets' };
  return { ok: true };
}

export function addEndpoint({ tenant, url, events = ['payment.settled'], sandbox = true }) {
  const checked = checkEndpointUrl(url, { sandbox });
  if (!checked.ok) return { ok: false, code: 'WEBHOOK_URL_INVALID', error: checked.error };
  const wanted = (Array.isArray(events) ? events : [events]).filter((name) => WEBHOOK_EVENTS.includes(name));
  if (!wanted.length) return { ok: false, code: 'WEBHOOK_EVENTS_INVALID', error: `events must be some of: ${WEBHOOK_EVENTS.join(', ')}` };
  if (endpointsFor(tenant.id).length >= 10) {
    return { ok: false, code: 'WEBHOOK_LIMIT', error: 'a tenant may register at most 10 endpoints' };
  }
  const endpoint = {
    id: newId('whk'),
    tenantId: tenant.id,
    url: String(url),
    events: [...new Set(wanted)],
    active: true,
    createdAt: new Date().toISOString(),
  };
  endpoints().unshift(endpoint);
  save();
  event('webhook.registered', { endpointId: endpoint.id, tenantId: tenant.id, events: endpoint.events });
  return { ok: true, endpoint };
}

/** Queue one delivery per subscribed endpoint. Never throws into the money path. */
export function emit({ tenant, type, data = {}, nowMs = Date.now(), endpointId = null }) {
  if (!tenant) return [];
  const subscribed = endpointsFor(tenant.id).filter(
    (endpoint) => endpoint.active && endpoint.events.includes(type) && (!endpointId || endpoint.id === endpointId)
  );
  if (!subscribed.length) return [];
  const secret = webhookSecret(tenant);
  const timestamp = Math.floor(nowMs / 1000);
  const queued = [];
  for (const endpoint of subscribed) {
    const body = JSON.stringify({ id: newId('evt'), type, tenantId: tenant.id, at: new Date(nowMs).toISOString(), data });
    if (body.length > MAX_BODY_CHARS) continue;
    const delivery = {
      id: newId('dlv'),
      tenantId: tenant.id,
      endpointId: endpoint.id,
      url: endpoint.url,
      type,
      body,
      signature: signDelivery(secret, timestamp, body),
      timestamp,
      attempts: 0,
      status: 'PENDING',
      createdAt: new Date(nowMs).toISOString(),
      nextAttemptAt: nowMs,
      history: [],
    };
    deliveries().unshift(delivery);
    queued.push(delivery);
  }
  if (deliveries().length > 500) deliveries().length = 500;
  save();
  return queued;
}

/**
 * Attempt every due delivery once. `fetchImpl` is injectable so tests never touch
 * the network. Returns the attempts made.
 */
export async function dispatchDue({ nowMs = Date.now(), fetchImpl = fetch, timeoutMs = 3000, tenantId = null } = {}) {
  const due = deliveries().filter(
    (delivery) =>
      delivery.status === 'PENDING' &&
      delivery.nextAttemptAt <= nowMs &&
      (!tenantId || delivery.tenantId === tenantId)
  );
  const attempted = [];
  for (const delivery of due) {
    delivery.attempts += 1;
    delivery.lastAttemptAt = new Date(nowMs).toISOString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(delivery.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-coreguard-event': delivery.type,
          'x-coreguard-timestamp': String(delivery.timestamp),
          'x-coreguard-signature': delivery.signature,
          'x-coreguard-delivery': delivery.id,
        },
        body: delivery.body,
        signal: controller.signal,
      });
      delivery.lastStatus = response.status;
      if (response.ok) {
        delivery.status = 'DELIVERED';
        delivery.deliveredAt = new Date(nowMs).toISOString();
        delivery.lastError = null;
      } else {
        delivery.lastError = `endpoint answered ${response.status}`;
      }
    } catch (err) {
      delivery.lastError = String(err?.message || err).slice(0, 200);
    } finally {
      clearTimeout(timer);
    }
    if (delivery.status !== 'DELIVERED') {
      if (delivery.attempts >= MAX_ATTEMPTS) {
        delivery.status = 'FAILED';
        delivery.nextAttemptAt = null;
      } else {
        delivery.nextAttemptAt = nowMs + (BACKOFF_MS[delivery.attempts - 1] ?? BACKOFF_MS.at(-1));
      }
    }
    delivery.history.unshift({
      at: delivery.lastAttemptAt,
      status: delivery.lastStatus ?? null,
      error: delivery.lastError ?? null,
    });
    if (delivery.history.length > 10) delivery.history.length = 10;
    attempted.push(delivery);
  }
  if (attempted.length) save();
  return attempted;
}

/** Public view: the secret is never included, only its presence. */
export function publicEndpoint(endpoint) {
  return {
    id: endpoint.id,
    url: endpoint.url,
    events: endpoint.events,
    active: endpoint.active,
    createdAt: endpoint.createdAt,
  };
}

export function publicDelivery(delivery) {
  return {
    id: delivery.id,
    endpointId: delivery.endpointId,
    type: delivery.type,
    status: delivery.status,
    attempts: delivery.attempts,
    lastStatus: delivery.lastStatus ?? null,
    lastError: delivery.lastError ?? null,
    createdAt: delivery.createdAt,
    deliveredAt: delivery.deliveredAt ?? null,
    history: delivery.history,
  };
}
