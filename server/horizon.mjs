// Horizon read-back verifier (independent execution evidence).
//
// The Pi Platform tells us a payment completed. Horizon is the ledger: it is
// the independent witness. When PI_HORIZON_VERIFY=1, completion additionally
// asks Horizon for the transaction and its payments, and refuses to settle
// (UNKNOWN, never a false ALLOW) unless a payment record matches the intent's
// payee and amount exactly.
//
// This is read-only by design: base URLs are reads, there is no submit path and
// no secret. The verifier is injected-fetch friendly so tests run against a
// local stub, never the network.

const TXID_RE = /^[A-Za-z0-9_-]{8,128}$/;

function normalizeAmount(value) {
  const text = String(value ?? '');
  if (!/^\d+(\.\d+)?$/.test(text)) return text;
  const [whole, fraction = ''] = text.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  return trimmed ? `${whole}.${trimmed}` : whole;
}

export function createHorizonVerifier({
  baseUrl = 'https://api.testnet.minepi.com',
  fetchImpl = fetch,
  timeoutMs = 8000,
} = {}) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) throw new TypeError('Horizon baseUrl must be http(s)');

  async function getJson(path) {
    const response = await fetchImpl(base + path, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: response.status, json };
  }

  /**
   * @param {object} args
   * @param {string} args.txid
   * @param {string} args.payee        expected destination (Pi address)
   * @param {number|string} args.amountPi  expected amount
   * @returns {Promise<{ok:boolean, code:string|null, detail:string, record:object|null}>}
   */
  async function verifyPayment({ txid, payee, amountPi } = {}) {
    if (typeof txid !== 'string' || !TXID_RE.test(txid)) {
      return { ok: false, code: 'TXID_FORMAT', detail: 'txid is not a plausible Horizon transaction id', record: null };
    }
    const encoded = encodeURIComponent(txid);
    let tx;
    let payments;
    try {
      tx = await getJson(`/transactions/${encoded}`);
    } catch (err) {
      return { ok: false, code: 'HORIZON_UNAVAILABLE', detail: String(err?.message || err), record: null };
    }
    if (tx.status === 404) return { ok: false, code: 'HORIZON_TX_NOT_FOUND', detail: `no transaction ${txid}`, record: null };
    if (tx.status !== 200 || !tx.json) return { ok: false, code: 'HORIZON_UNAVAILABLE', detail: `HTTP ${tx.status}`, record: null };
    if (tx.json.successful !== true) {
      return { ok: false, code: 'HORIZON_TX_FAILED', detail: String(tx.json.result_code || 'transaction not successful'), record: null };
    }

    try {
      payments = await getJson(`/transactions/${encoded}/payments`);
    } catch (err) {
      return { ok: false, code: 'HORIZON_UNAVAILABLE', detail: String(err?.message || err), record: null };
    }
    if (payments.status !== 200 || !payments.json) {
      return { ok: false, code: 'HORIZON_UNAVAILABLE', detail: `payments HTTP ${payments.status}`, record: null };
    }
    const records = payments.json?._embedded?.records;
    if (!Array.isArray(records)) {
      return { ok: false, code: 'HORIZON_UNAVAILABLE', detail: 'payments response has no records array', record: null };
    }
    const expectedAmount = normalizeAmount(amountPi);
    const match = records.find(
      (record) =>
        record?.to === payee &&
        normalizeAmount(record.amount) === expectedAmount &&
        // Only the native asset is Pi. Anyone can issue a token named "PI".
        record.asset_type === 'native'
    );
    if (!match) {
      return {
        ok: false,
        code: 'HORIZON_PAYMENT_NOT_FOUND',
        detail: `${records.length} payment record(s); none matches payee ${payee} and amount ${expectedAmount}`,
        record: null,
      };
    }
    return {
      ok: true,
      code: null,
      detail: `${match.amount} PI to ${match.to}`,
      record: {
        from: match.from ?? null,
        to: match.to,
        amount: match.amount,
        asset: 'native',
        txid,
        createdAt: tx.json.created_at ?? null,
      },
    };
  }

  return { baseUrl: base, verifyPayment };
}
