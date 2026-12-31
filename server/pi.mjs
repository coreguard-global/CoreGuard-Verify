// Pi transport.
//
// `live`   — real Pi Platform API (api.minepi.com/v2). Requires a registered app
//            and PI_API_KEY (Server API Key). The key never leaves the server.
// `sandbox`— deterministic local ledger with the same shape, so the whole product
//            can be demonstrated and attacked without Pi Browser credentials.
//
// Both modes expose the same four calls the product needs, which is the point:
// swapping testnet for mainnet is a credential change, not a rewrite.

const BASE = process.env.PI_PLATFORM_BASE || 'https://api.minepi.com/v2';

/** Shared notification validation (official limits: 256/request, fields req.) */
function validateNotifications(notifications) {
  if (!Array.isArray(notifications) || !notifications.length) {
    const err = new Error('notifications must be a non-empty array');
    err.status = 400;
    throw err;
  }
  if (notifications.length > 256) {
    const err = new Error('Maximum 256 notifications allowed per request');
    err.status = 400;
    throw err;
  }
  for (const n of notifications) {
    if (!n?.title || !n?.body || !n?.user_uid || !String(n?.subroute || '').startsWith('/')) {
      const err = new Error('each notification needs title, body, user_uid and a subroute starting with /');
      err.status = 422;
      throw err;
    }
  }
}

/**
 * Retry policy, and the reason it is not "retry everything":
 *   GET  — safe to repeat. Three attempts with backoff, then the caller decides.
 *   POST — approve/complete move money. Repeating one after a timeout can double
 *          an approval. We never blind-retry a POST: the caller re-reads the
 *          payment state instead, which is the only trustworthy answer.
 */
const RETRYABLE = new Set(['GET']);
const ATTEMPTS = Number(process.env.PI_ATTEMPTS || 3);
const TIMEOUT_MS = Number(process.env.PI_TIMEOUT_MS || 8000);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createPiTransport(env = process.env) {
  const apiKey = env.PI_API_KEY || '';
  const mode = apiKey ? 'live' : 'sandbox';
  const network = (env.PI_NETWORK || 'testnet').toLowerCase();

  const ledger = new Map();

  const sandbox = {
    mode,
    network,
    async verifyUser(accessToken) {
      const token = accessToken ? String(accessToken) : '';
      if (token && !token.startsWith('sandbox.')) {
        // A real Pi access token (e.g. issued inside the Pi Sandbox against a
        // local dev server): /me needs only the bearer token, so verify it
        // for real and surface the actual Pioneer instead of a local alias.
        // Fail closed: anything but a clean 200 is an error, never pioneer.
        let res;
        try {
          res = await fetch((env.PI_PLATFORM_BASE || BASE).replace(/\/$/, '') + '/me', {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(Number(env.PI_TIMEOUT_MS || 5000)),
          });
        } catch (err) {
          const wrapped = new Error(`Pi Platform /me unreachable: ${err.message || err}`);
          wrapped.unreachable = true;
          throw wrapped;
        }
        if (!res.ok) {
          const err = new Error(`Pi Platform /me -> ${res.status}`);
          err.status = res.status;
          throw err;
        }
        const me = await res.json().catch(() => null);
        if (!me?.uid || !me?.username) throw new Error('Pi Platform /me returned no identity');
        return { uid: me.uid, username: me.username, verified: true, mode, liveVerified: true };
      }
      // Local sandbox lane: sandbox.* tokens (or none) get a clearly-labeled
      // local identity. Nothing here was verified against Pi.
      const handle = token.startsWith('sandbox.') ? token.slice('sandbox.'.length) : 'pioneer';
      return {
        uid: `uid_sandbox_${handle.replace(/[^a-z0-9]/gi, '').slice(0, 24) || 'pioneer'}`,
        username: `sandbox_${handle.replace(/[^a-z0-9]/gi, '').slice(0, 16) || 'pioneer'}`,
        verified: true,
        mode,
      };
    },
    async approve(paymentId, payment) {
      ledger.set(paymentId, { ...(ledger.get(paymentId) || {}), ...payment, approved: true });
      return { ok: true, paymentId };
    },
    async complete(paymentId) {
      const entry = ledger.get(paymentId) || {};
      ledger.set(paymentId, { ...entry, completed: true });
      return { ok: true, paymentId };
    },
    async cancel(paymentId) {
      const entry = ledger.get(paymentId) || {};
      if (entry.completed) {
        const err = new Error('a completed payment cannot be cancelled');
        err.status = 409;
        throw err;
      }
      ledger.set(paymentId, { ...entry, cancelled: true });
      return { ok: true, paymentId, cancelled: true };
    },
    /** Payments approved but never completed, as the Pi SDK reports them. */
    async getIncompletePayments() {
      return [...ledger.entries()]
        .filter(([, entry]) => entry.approved && !entry.completed && !entry.cancelled)
        .map(([identifier, entry]) => ({
          identifier,
          amount: entry.amount,
          transaction: { txid: entry.txid || null, verified: false },
          metadata: { invoiceId: entry.invoiceId },
        }));
    },
    /** App-to-user payment (A2U): the app pays a Pioneer, sandbox only. */
    async createA2UPayment({ amount, memo, toUid, metadata = {} }) {
      const id = `pi_a2u_${ledger.size + 1}`;
      ledger.set(id, { amount, memo, toUid, metadata, a2u: true, completed: true });
      return { identifier: id, amount, to_uid: toUid, status: 'completed' };
    },
    async getPaymentDTO(paymentId) {
      const e = ledger.get(paymentId);
      if (!e) return null;
      return { identifier:paymentId, amount:e.amount, user_uid:e.toUid, direction:'app_to_user', network,
        from_address:e.metadata?.fromWallet, to_address:e.metadata?.toWallet, status:{ developer_completed:true, transaction_verified:true }, transaction:{ txid:`sandbox_${paymentId}`, verified:true } };
    },
    async getPayment(paymentId, hint = {}) {
      const entry = ledger.get(paymentId);
      if (hint.fault === 'transport_down') {
        const err = new Error('Pi platform unreachable in sandbox fault injection');
        err.code = 'TRANSPORT_DOWN';
        throw err;
      }
      const base = entry || hint.payment || {};
      return {
        identifier: paymentId,
        amount: base.amount,
        payee: base.payee,
        invoiceId: base.invoiceId,
        txid: hint.fault === 'no_txid' ? null : base.txid,
        verified: hint.fault === 'no_txid' ? false : true,
        status: base.completed ? 'completed' : 'approved',
      };
    },
    /** Sandbox wallet addresses: deterministic placeholder StrKey shape. */
    async getUserWallets() {
      return { wallets: [{ public_key: 'G' + 'S'.repeat(55) }] };
    },
    /** Sandbox rewarded-ad status: always granted for the local lane. */
    async rewardedAdStatus(adId) {
      return {
        identifier: String(adId || ''),
        mediator_ack_status: 'granted',
        mediator_granted_at: new Date().toISOString(),
        mediator_revoked_at: null,
      };
    },
    /** Sandbox notifications: validated like live, delivered to the local ledger only. */
    async sendInAppNotifications(notifications) {
      validateNotifications(notifications);
      return {
        success: true,
        delivered_notifications: notifications.map((n, i) => ({
          id: `sbx_notif_${i + 1}`,
          title: n.title,
          body: n.body,
          user_uid: n.user_uid,
          subroute: n.subroute,
          seen_at: null,
          dismissed_at: null,
        })),
      };
    },
    /** Sandbox only: pretend the Pioneer pressed Pay and the chain moved funds. */
    simulatePayment({ paymentId, amount, payee, invoiceId }) {
      ledger.set(paymentId, {
        amount,
        payee,
        invoiceId,
        txid: 'sbx' + Math.random().toString(16).slice(2, 18) + Math.random().toString(16).slice(2, 10),
        approved: false,
        completed: false,
      });
      return ledger.get(paymentId);
    },
  };

  if (mode === 'sandbox') return sandbox;

  const call = async (path, { method = 'GET', key = apiKey, token, body } = {}) => {
    const attempts = RETRYABLE.has(method) ? Math.max(1, ATTEMPTS) : 1;
    let lastError = null;

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const res = await fetch(BASE + path, {
          method,
          headers: {
            Authorization: token ? `Bearer ${token}` : `Key ${key}`,
            'Content-Type': 'application/json',
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        const text = await res.text();
        let payload = null;
        try {
          payload = text ? JSON.parse(text) : null;
        } catch {
          payload = { raw: text };
        }
        if (res.ok) return payload;

        const err = new Error(`Pi Platform ${path} -> ${res.status}`);
        err.status = res.status;
        err.payload = payload;
        // 4xx is a decision, not a glitch: retrying spends the same answer again.
        if (res.status < 500 && res.status !== 429) throw err;
        lastError = err;
      } catch (err) {
        if (err.status && err.status < 500 && err.status !== 429) throw err;
        lastError = err;
      }
      if (attempt < attempts) await sleep(150 * 2 ** (attempt - 1));
    }

    const fatal = lastError || new Error(`Pi Platform ${path} unreachable`);
    fatal.unreachable = true;
    throw fatal;
  };

  return {
    mode,
    network,
    async verifyUser(accessToken) {
      // Fail closed before any network call: a local sandbox identity token
      // must never be able to mint a live session.
      if (accessToken && String(accessToken).startsWith('sandbox.')) {
        const err = new Error('sandbox identity tokens are not accepted in live mode');
        err.status = 401;
        throw err;
      }
      const me = await call('/me', { token: accessToken, key: '' });
      // Consented extras (e.g. wallet_address when that scope was granted)
      // pass through when Pi returns them; identity stays uid+username.
      return {
        uid: me.uid,
        username: me.username,
        verified: true,
        mode,
        ...(me.wallet_address || me.walletAddress ? { walletAddress: me.wallet_address || me.walletAddress } : {}),
      };
    },
    async approve(paymentId) {
      return call(`/payments/${encodeURIComponent(paymentId)}/approve`, { method: 'POST', body: {} });
    },
    async complete(paymentId, txid) {
      return call(`/payments/${encodeURIComponent(paymentId)}/complete`, { method: 'POST', body: { txid } });
    },
    /** Cancel an approved but uncompleted payment (the SDK's onCancel path). */
    async cancel(paymentId) {
      return call(`/payments/${encodeURIComponent(paymentId)}/cancel`, { method: 'POST', body: {} });
    },
    /** Payments the Pioneer left incomplete; the SDK asks us to resolve them.
     *  Official shape: { incomplete_server_payments: PaymentDTO[] } — unwrap it. */
    async getIncompletePayments() {
      const payload = await call('/payments/incomplete_server_payments');
      if (Array.isArray(payload)) return payload;
      return Array.isArray(payload?.incomplete_server_payments) ? payload.incomplete_server_payments : [];
    },
    /** App-to-user payment: the app pays a Pioneer (requires the A2U permission).
     *  Official body key is `uid` (the recipient's app-scoped uid). */
    async createA2UPayment({ amount, memo, toUid, metadata = {} }) {
      return call('/payments', {
        method: 'POST',
        body: { payment: { amount, memo, uid: toUid, metadata } },
      });
    },
    /** The signed-in user's wallet addresses (wallet_address scope). */
    async getUserWallets(accessToken) {
      return call('/user_wallets', { token: accessToken, key: '' });
    },
    /** Rewarded-ad mediator status for an adId from Pi.Ads.showAd('rewarded'). */
    async rewardedAdStatus(adId) {
      return call(`/ads_network/status/${encodeURIComponent(adId)}`);
    },
    /** In-app notifications (server-only): max 256 per request, subroute per item. */
    async sendInAppNotifications(notifications) {
      validateNotifications(notifications);
      return call('/in_app_notifications/notify', { method: 'POST', body: { notifications } });
    },
    /** Re-read after an ambiguous POST instead of repeating it. */
    retryPolicy: { retryable: ['GET'], moneyMutations: 'never blindly retried; state is re-read' },
    async getPaymentDTO(paymentId) { return call(`/payments/${encodeURIComponent(paymentId)}`); },
    async getPayment(paymentId) {
      const p = await call(`/payments/${encodeURIComponent(paymentId)}`);
      return {
        identifier: p.identifier,
        amount: p.amount,
        payee: p.to_address,
        invoiceId: p.metadata?.invoiceId,
        txid: p.transaction?.txid || null,
        verified: !!p.transaction?.verified,
        status: p.status?.developer_completed
          ? 'completed'
          : p.status?.developer_approved
            ? 'approved'
            : 'pending',
      };
    },
    simulatePayment() {
      throw new Error('simulatePayment is sandbox-only');
    },
  };
}
