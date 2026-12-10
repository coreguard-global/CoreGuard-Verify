// Live Pi reference price from OKX public market data.
//
// The BNPL collar (server/pi-bnpl.mjs) needs a USD reference price that
// neither buyer nor merchant can name for themselves. OKX's public ticker
// for PI-USDT is the source: no API key required, plain HTTPS GET.
//   GET https://www.okx.com/api/v5/market/ticker?instId=PI-USDT
//   -> { code: "0", data: [{ instId: "PI-USDT", last: "0.0485", ... }] }
//
// Behaviour contract:
//   * Fresh fetch success -> { priceUsd, source: 'OKX', stale: false }.
//   * Within the 30s cache window -> same, cached: true.
//   * Fetch failure with a warm cache -> last known price, stale: true
//     (callers must surface this, never silently present it as live).
//   * Fetch failure with a cold cache -> throws PRICE_UNAVAILABLE. Quote
//     issuance fails closed (502) rather than inventing a price.
//
// Prices are decimal strings end to end; this module validates the ticker
// shape strictly (PI-USDT pair, positive decimal last price) before any
// number is trusted.

const OKX_TICKER_URL = 'https://www.okx.com/api/v5/market/ticker?instId=PI-USDT';
const CACHE_MS = 30000;

let cache = null; // { priceUsd: string, fetchedAt: number }

function normalizeDecimal(text) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(text || '').trim());
  if (!m) throw new Error('malformed decimal price');
  const frac = (m[2] || '').replace(/0+$/, '');
  return frac ? `${m[1]}.${frac}` : m[1];
}

export function parseOkxTicker(json) {
  const row = json?.data?.[0];
  if (!row || row.instId !== 'PI-USDT') throw new Error('OKX ticker missing PI-USDT row');
  const price = normalizeDecimal(row.last);
  if (price === '0' || !(Number(price) > 0)) throw new Error('OKX ticker PI-USDT price is not positive');
  return price;
}

export async function getPiPriceUsd({ fetchImpl = fetch, now = Date.now(), url = OKX_TICKER_URL, timeoutMs = 6000 } = {}) {
  if (cache && now - cache.fetchedAt < CACHE_MS) {
    return { ...cache, source: 'OKX', cached: true, stale: false };
  }
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`OKX ticker HTTP ${res.status}`);
    const priceUsd = parseOkxTicker(await res.json());
    cache = { priceUsd, fetchedAt: now };
    return { ...cache, source: 'OKX', cached: false, stale: false };
  } catch (err) {
    if (cache) return { ...cache, source: 'OKX_CACHE', cached: true, stale: true };
    const wrapped = new Error(`Pi reference price unavailable: ${err?.message || err}`);
    wrapped.code = 'PRICE_UNAVAILABLE';
    throw wrapped;
  }
}

/** Test hook: forget the cached price so failure paths can be exercised. */
export function resetPiPriceCache() {
  cache = null;
}
