// Live Pi reference price from multiple public spot sources.
//
// The BNPL collar needs a USD reference price that neither buyer nor
// merchant can name for themselves. A single feed is a single point of
// manipulation and failure, so the default resolution is a **median of
// independent public tickers** (OKX, MEXC, Gate.io PI/USDT spot and
// Kraken's official PI/USD pair — all keyless public REST endpoints),
// with outlier rejection. Kraken quotes USD directly while the other
// venues quote USDT; both are treated as the USD reference, and the 5%
// outlier band absorbs any USDT/USD peg difference many times over:
//
//   1. Fetch every configured source in parallel (per-source timeout).
//   2. Parse and validate each ticker strictly (pair + positive price).
//   3. Take the median of the survivors; discard sources deviating more
//      than 5% from it; recompute the median over the survivors.
//   4. A resolved price is reused for 30s only. If every source fails
//      after that, fail closed (PRICE_UNAVAILABLE): an old price is
//      never used to price a plan or a payment.
//
// This is strictly stronger than any single feed — including the OKX-only
// resolution it replaces — at zero cost and with no API keys to manage.
// A deployment that configures PI_BNPL_REFERENCE_PRICE_USD (its own
// trusted feed) still overrides everything in the quote route.

const OKX_TICKER_URL = 'https://www.okx.com/api/v5/market/ticker?instId=PI-USDT';
const MEXC_TICKER_URL = 'https://api.mexc.com/api/v3/ticker/price?symbol=PIUSDT';
const GATE_TICKER_URL = 'https://api.gateio.ws/api/v4/spot/tickers?currency_pair=PI_USDT';
const KRAKEN_TICKER_URL = 'https://api.kraken.com/0/public/Ticker?pair=PIUSD';
const CACHE_MS = 30000;
const OUTLIER_BPS = 500; // discard sources >5% from the median

let cache = null; // { priceUsd: string, source: string, sourcesUsed: string[], fetchedAt: number, dispersionBps: number }

// Rolling window of freshly resolved prices feeding the BNPL oracle
// volatility breaker (server/pi-bnpl.mjs assessOracleVolatility). Only
// fresh resolutions are recorded — cache hits would fake low volatility.
const HISTORY_LIMIT = 240;
const priceHistory = []; // { priceUsd: string, at: number }

export function getPriceHistorySnapshot() {
  return priceHistory.map((h) => h.priceUsd);
}

function normalizeDecimal(text) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(text || '').trim());
  if (!m) throw new Error('malformed decimal price');
  const frac = (m[2] || '').replace(/0+$/, '');
  return frac ? `${m[1]}.${frac}` : m[1];
}

function toMicro(text) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(text || '').trim());
  if (!m) throw new Error('malformed decimal price');
  return BigInt(m[1]) * 1000000n + BigInt((m[2] || '').padEnd(6, '0'));
}

function fromMicro(v) {
  const whole = v / 1000000n;
  const frac = (v % 1000000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function parseOkxTicker(json) {
  const row = json?.data?.[0];
  if (!row || row.instId !== 'PI-USDT') throw new Error('OKX ticker missing PI-USDT row');
  const price = normalizeDecimal(row.last);
  if (price === '0' || !(Number(price) > 0)) throw new Error('OKX ticker PI-USDT price is not positive');
  return price;
}

export function parseMexcTicker(json) {
  if (!json || json.symbol !== 'PIUSDT') throw new Error('MEXC ticker missing PIUSDT row');
  const price = normalizeDecimal(json.price);
  if (price === '0' || !(Number(price) > 0)) throw new Error('MEXC PIUSDT price is not positive');
  return price;
}

export function parseGateTicker(json) {
  const row = Array.isArray(json) ? json[0] : null;
  if (!row || row.currency_pair !== 'PI_USDT') throw new Error('Gate ticker missing PI_USDT row');
  const price = normalizeDecimal(row.last);
  if (price === '0' || !(Number(price) > 0)) throw new Error('Gate PI_USDT price is not positive');
  return price;
}

export function parseKrakenTicker(json) {
  // Kraken public Ticker shape (verified live against PIUSD):
  // { error: [], result: { PIUSD: { a: [ask, vol, vol], b: [bid, ...],
  //   c: [lastPrice, lotVolume], v: [...], p: [...], t: [...], ... } } }
  // Any non-empty `error` array (e.g. EQuery:Unknown asset pair) is a
  // hard rejection, never a zero/empty price. Prices arrive padded to
  // 9 decimals ("0.050600000"); truncate beyond micro (6dp) precision
  // before the strict <=6dp normalizer so padding cannot fail parsing.
  if (Array.isArray(json?.error) && json.error.length > 0) {
    throw new Error(`Kraken ticker error: ${json.error.join('; ')}`);
  }
  const row = json?.result?.PIUSD;
  if (!row || !Array.isArray(row.c) || row.c.length < 1) throw new Error('Kraken ticker missing PIUSD row');
  let raw = String(row.c[0] ?? '').trim();
  const dot = raw.indexOf('.');
  if (dot >= 0) raw = raw.slice(0, dot + 1 + 6);
  const price = normalizeDecimal(raw);
  if (price === '0' || !(Number(price) > 0)) throw new Error('Kraken PIUSD price is not positive');
  return price;
}

export const DEFAULT_PRICE_SOURCES = [
  { id: 'OKX', url: OKX_TICKER_URL, parse: parseOkxTicker },
  { id: 'MEXC', url: MEXC_TICKER_URL, parse: parseMexcTicker },
  { id: 'GATE', url: GATE_TICKER_URL, parse: parseGateTicker },
  { id: 'KRAKEN', url: KRAKEN_TICKER_URL, parse: parseKrakenTicker },
];

function medianMicro(values) {
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2n;
}

/**
 * Resolve the current Pi/USD reference price.
 * Returns { priceUsd, source, sourcesUsed, fetchedAt, cached, stale }.
 * `source` is 'MEDIAN' when ≥2 independent sources agree after outlier
 * rejection, otherwise the single surviving source id ('OKX' etc.).
 * Throws PRICE_UNAVAILABLE when no source answers and the price is older than 30s.
 */
export async function getPiPriceUsd({ fetchImpl = fetch, now = Date.now(), sources = DEFAULT_PRICE_SOURCES, timeoutMs = 6000 } = {}) {
  if (cache && now >= cache.fetchedAt && now - cache.fetchedAt < CACHE_MS) {
    return { ...cache, cached: true, stale: false };
  }
  const settled = await Promise.allSettled(
    sources.map(async (src) => {
      const res = await fetchImpl(src.url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`${src.id} HTTP ${res.status}`);
      return { id: src.id, micro: toMicro(src.parse(await res.json())) };
    })
  );
  const parsed = settled.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!parsed.length) {
    const wrapped = new Error('Pi reference price unavailable: all sources failed (an older price is never reused)');
    wrapped.code = 'PRICE_UNAVAILABLE';
    throw wrapped;
  }
  let survivors = parsed;
  if (parsed.length >= 2) {
    const med = medianMicro(parsed.map((p) => p.micro));
    const kept = parsed.filter((p) => {
      const diff = p.micro > med ? p.micro - med : med - p.micro;
      return diff * 10000n <= med * BigInt(OUTLIER_BPS);
    });
    if (kept.length >= 2) survivors = kept;
    else if (kept.length === 1) survivors = kept;
  }
  const priceMicro = survivors.length === 1 ? survivors[0].micro : medianMicro(survivors.map((p) => p.micro));
  const sourcesUsed = sources.filter((s) => survivors.some((p) => p.id === s.id)).map((s) => s.id);
  // Cross-venue dispersion of the surviving quotes around the fix, in bps:
  // disagreement between venues is itself a volatility/manipulation signal.
  const micros = survivors.map((p) => p.micro);
  const dispersionBps =
    micros.length > 1 && priceMicro > 0n
      ? Number(((micros.reduce((a, b) => (b > a ? b : a), micros[0]) - micros.reduce((a, b) => (b < a ? b : a), micros[0])) * 10000n) / priceMicro)
      : 0;
  const result = {
    priceUsd: fromMicro(priceMicro),
    source: sourcesUsed.length > 1 ? 'MEDIAN' : sourcesUsed[0].toUpperCase(),
    sourcesUsed,
    fetchedAt: now,
    dispersionBps,
  };
  cache = result;
  priceHistory.push({ priceUsd: result.priceUsd, at: now });
  if (priceHistory.length > HISTORY_LIMIT) priceHistory.splice(0, priceHistory.length - HISTORY_LIMIT);
  return { ...result, cached: false, stale: false };
}

/** Test hook: forget the cached price so failure paths can be exercised. */
export function resetPiPriceCache() {
  cache = null;
  priceHistory.length = 0;
}
