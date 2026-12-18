// Pi in-app notifications for BNPL tranches (official Platform API).
//
// Official surface (developers.minepi.com Platform API reference):
//   POST https://api.minepi.com/v2/in_app_notifications/notify
//   Authorization: Key <Server API Key>
//   body: { notifications: [{ title, body, user_uid, subroute }] }
// Delivery is best-effort per user: users who have not granted the
// `in_app_notifications` scope (or disabled Pi notifications) simply
// do not appear in `delivered_notifications`. Limits: 256/request,
// 48/user/day. Users see these in the Pi App Notification Center
// (the bell in the official Pi app) — exactly the surface owners
// asked for.
//
// This module plans and records the schedule; sending happens only
// when (a) a real Server API Key is configured (live mode) AND
// (b) the recipient has explicitly enabled notifications in our app
// (one-time consent button + the Pi scope grant at sign-in). In
// sandbox mode everything is recorded as SIMULATED with the exact
// payload that would be sent — honest, inspectable, never faked as
// delivered.
//
// Schedule per tranche (both parties, always):
//   - DUE_SOON: 14 hours before the due datetime (local-time aware
//     display: the responder's timezone is rendered at read time;
//     the stored instant is UTC-exact). Buyer sees amount range
//     (collar floor/cap Pi) — the exact pull amount is only known
//     at pull time because Pi's price floats; the settled notice
//     states the exact deducted figure, zero fees breakdown.
//   - SETTLED: immediately after the tranche settles, with the
//     exact amount deducted and the fee itemization (0 early fee
//     applies; the agreed fee already sits in the plan terms).

export const PI_NOTIFY_VERSION = 'cg-pi-notifications/1';
export const DUE_SOON_LEAD_MS = 14 * 60 * 60 * 1000;
export const NOTIFY_ENDPOINT = '/v2/in_app_notifications/notify';

export function notificationText({ kind, direction, amountPi, tranche, title, counterpartyUsername, receiptId = null } = {}) {
  const who = counterpartyUsername ? ` (${counterpartyUsername})` : '';
  if (kind === 'DUE_SOON') {
    return direction === 'OWED'
      ? {
          title: 'Installment due soon — you will receive Pi',
          body: `Tranche #${tranche} of “${title}”${who} is due in ~14h. Amount in Pi settles at pull time inside the agreed collar; expect the exact figure in your settled notice.`,
          subroute: '/sanad.html',
        }
      : {
          title: 'Installment due in ~14 hours',
          body: `Tranche #${tranche} of “${title}”${who}: approx. ${amountPi} Pi (final Pi amount floats inside the agreed collar until pull). No extra fees — early settlement is free.`,
          subroute: '/sanad.html',
        };
  }
  return direction === 'OWED'
    ? {
        title: 'Installment received',
        body: `Tranche #${tranche} of “${title}”${who} settled: +${amountPi} Pi received (exact pull-time price). Receipt sealed${receiptId ? ` · ${receiptId}` : ''}.`,
        subroute: '/sanad.html',
      }
    : {
        title: 'Installment deducted',
        body: `Tranche #${tranche} of “${title}”${who} settled: -${amountPi} Pi deducted at pull-time price. Fees: 0 early-settlement fee (agreed plan fee already in terms). Receipt sealed${receiptId ? ` · ${receiptId}` : ''}.`,
        subroute: '/sanad.html',
      };
}

/**
 * Build the full notification schedule for one facility's pending
 * tranches (buyer + seller/lender sides when resolvable). Pure and
 * deterministic — persisted on the facility at origination and
 * recomputed on read for legacy facilities.
 */
export function planTrancheNotifications({ facility, buyerUsername = null, sellerUsername = null, lenderUsername = null } = {}) {
  if (!facility) throw new TypeError('facility is required');
  const trancheList = (facility.tranches || [])
    .filter((t) => t.status !== 'paid' && t.dueDate)
    .sort((a, b) => a.seq - b.seq);
  const entries = [];
  for (const t of trancheList) {
    const dueMs = Date.parse(t.dueDate);
    if (!Number.isFinite(dueMs)) continue;
    const base = {
      refId: facility.id,
      seq: t.seq,
      amountPi: String(t.amountPi),
      dueAt: new Date(dueMs).toISOString(),
      notifyAt: new Date(dueMs - DUE_SOON_LEAD_MS).toISOString(),
      windowHours: 14,
    };
    if (buyerUsername) {
      entries.push({
        ...base,
        kind: 'DUE_SOON',
        direction: 'OWE',
        recipientUsername: buyerUsername,
        ...notificationText({ kind: 'DUE_SOON', direction: 'OWE', amountPi: t.amountPi, tranche: t.seq, title: facility.settlementInstruction ? 'Installment plan' : 'Installment plan', counterpartyUsername: sellerUsername || lenderUsername }),
      });
    }
    const receiver = sellerUsername || lenderUsername;
    if (receiver) {
      entries.push({
        ...base,
        kind: 'DUE_SOON',
        direction: 'OWED',
        recipientUsername: receiver,
        ...notificationText({ kind: 'DUE_SOON', direction: 'OWED', amountPi: t.amountPi, tranche: t.seq, title: 'Installment plan', counterpartyUsername: buyerUsername }),
      });
    }
  }
  return { v: PI_NOTIFY_VERSION, entries };
}

/**
 * Send prepared notifications through the official Platform API.
 * `sender` is injected ({apiKey, base, fetchImpl}) so tests run
 * fully offline against a fake. Returns per-entry delivery records:
 * SENT (official ack), SIMULATED (sandbox/no key/consent absent),
 * or FAILED with the official error — never silently dropped.
 */
export async function dispatchPiNotifications({ entries = [], consents = {}, apiKey = '', base = 'https://api.minepi.com', fetchImpl = fetch, now = Date.now() } = {}) {
  const results = [];
  const live = Boolean(apiKey);
  for (const e of entries) {
    const consent = consents[e.recipientUsername] === true;
    if (!live || !consent) {
      results.push({
        refId: e.refId, seq: e.seq, kind: e.kind, direction: e.direction,
        recipientUsername: e.recipientUsername,
        channel: 'PI_IN_APP_NOTIFICATION_CENTER',
        status: 'SIMULATED',
        reason: !live ? 'sandbox/no-server-api-key' : 'recipient-consent-absent',
        payload: { title: e.title, body: e.body, subroute: e.subroute },
        plannedAt: new Date(now).toISOString(),
      });
      continue;
    }
    try {
      const res = await fetchImpl(`${String(base).replace(/\/$/, '')}${NOTIFY_ENDPOINT}`, {
        method: 'POST',
        headers: { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ notifications: [{ title: e.title, body: e.body, user_uid: e.userUid, subroute: e.subroute }] }),
        signal: AbortSignal.timeout(8000),
      });
      const payload = await res.json().catch(() => null);
      const delivered = Array.isArray(payload?.delivered_notifications) ? payload.delivered_notifications.filter((d) => (typeof d === 'string' ? d : d?.user_uid) === e.userUid).length : 0;
      results.push({
        refId: e.refId, seq: e.seq, kind: e.kind, direction: e.direction,
        recipientUsername: e.recipientUsername,
        channel: 'PI_IN_APP_NOTIFICATION_CENTER',
        status: res.ok && delivered > 0 ? 'SENT' : 'NOT_DELIVERED',
        officialStatus: res.status,
        deliveredCount: delivered,
        plannedAt: new Date(now).toISOString(),
      });
    } catch (err) {
      results.push({
        refId: e.refId, seq: e.seq, kind: e.kind, direction: e.direction,
        recipientUsername: e.recipientUsername,
        channel: 'PI_IN_APP_NOTIFICATION_CENTER',
        status: 'FAILED',
        error: String(err?.message || err),
        plannedAt: new Date(now).toISOString(),
      });
    }
  }
  return results;
}
