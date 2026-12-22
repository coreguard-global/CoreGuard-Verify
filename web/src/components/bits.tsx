/* Presentational atoms ported from common.js renderers. */

import type { Check, Receipt } from '../lib/types';
import { fmtPi, shortId } from '../lib/api';

/**
 * The amount mark shown beside Pi figures: the **official Pi Network
 * logo artwork** (π in the circle + wordmark, retrieved from
 * minepi.com; attribution in NOTICE). Height-sized so the wide
 * artwork reads at amount scale. Decorative — the adjacent text
 * always says "Pi". Deliberately NOT our G-coin (BrandCoin below):
 * brand art never sits inside money figures.
 */
export function PiCoin({ size = 18 }: { size?: number }) {
  return (<svg className="pi-coin pi-coin-official" width={size} height={size} viewBox="176.2 47.4 530.8 530.7" aria-hidden="true"><circle cx="441.6" cy="312.8" r="265.4" fill="var(--pi-purple)" /><g fill="var(--pi-gold)"><path d="M441.6 47.4c-146.6 0-265.4 118.8-265.4 265.4S295 578.1 441.6 578.1 707 459.3 707 312.7 588.1 47.4 441.6 47.4zm0 492.8c-125.6 0-227.4-101.8-227.4-227.4S316 85.4 441.6 85.4 669 187.2 669 312.8 567.2 540.2 441.6 540.2z" /><path d="M412 214h-34.5c-2.8 0-5-2.3-5-5v-25.2c0-2.8 2.3-5 5-5H412c2.8 0 5 2.3 5 5V209c.1 2.7-2.2 5-5 5zM493.5 214H459c-2.8 0-5-2.3-5-5v-25.2c0-2.8 2.3-5 5-5h34.5c2.8 0 5 2.3 5 5V209c0 2.7-2.2 5-5 5zM340.5 313.7h-45.4v-32.3s1.8-44.6 43.7-45.2h191.4v-26.3h45.6v25.4s-1.2 45.9-43.4 46.5l-33.8.9.5 156.2s.5 2.6-2.6 4.3l-35.2 12.5s-7.8 3.2-8.1-4.7V282H418v155.3s1 4.6-4.1 6.8l-32.3 11.4s-10.1 3.8-10-6.3V281.7h-30.9z" /></g></svg>);
}

/** Our gold G-coin — brand art only (hero/poster contexts), never amounts. */
export function BrandCoin({ size = 64 }: { size?: number }) {
  return (
    <img
      className="pi-coin"
      src="/assets/brand/coin-g-192.png"
      alt=""
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
    />
  );
}

export function Pill({ verdict }: { verdict: string }) {
  const v = String(verdict || '').toUpperCase();
  const cls =
    v === 'ALLOW' || v === 'PAID'
      ? 'pill-allow'
      : v === 'BLOCK'
        ? 'pill-block'
        : v === 'UNKNOWN'
          ? 'pill-unknown'
          : 'pill-neutral';
  return <span className={`pill ${cls}`}>{v || '—'}</span>;
}

export function Stamp({ verdict }: { verdict: string }) {
  const v = String(verdict || '').toUpperCase();
  const cls = v === 'ALLOW' ? 'stamp-allow' : v === 'BLOCK' ? 'stamp-block' : 'stamp-unknown';
  const label = v === 'ALLOW' ? 'VERIFIED' : v;
  const sub =
    v === 'ALLOW'
      ? 'payment matches authorization'
      : v === 'BLOCK'
        ? 'refused · evidence kept'
        : 'not proven · never success';
  return (
    <div className={`stamp ${cls}`}>
      {label}
      <span>{sub}</span>
    </div>
  );
}

export function ChecksTable({ checks = [] }: { checks?: Check[] }) {
  if (!checks.length) return <p className="tiny dim">no checks recorded</p>;
  return (
    <div className="checks">
      {checks.map((c, i) => (
        <div className="check-row" key={i}>
          <span className={`mark ${c.pass ? 'pass' : 'fail'}`}>{c.pass ? '✓' : '✕'}</span>
          <span>{c.label}</span>
          <span className="detail">{c.detail || ''}</span>
        </div>
      ))}
    </div>
  );
}

function ReceiptLine({ k, v, cls = '' }: { k: string; v: React.ReactNode; cls?: string }) {
  return (
    <div>
      <span className="k">{k}</span> <span className={`v ${cls}`}>{v}</span>
    </div>
  );
}

export type CollarPayload = {
  trancheSeq?: number | null;
  priceSource?: string | null;
  exchangeRate?: { referencePriceUsd?: string | null; priceNowUsd?: string | null; effectivePriceUsd?: string | null };
  collarBounds?: { bandPct?: number | null; floorPriceUsd?: string | null; capPriceUsd?: string | null };
  amount?: { piDuePi?: string | null; sellerPayoutUsd?: string | null };
  reserveMovement?: {
    reserveBeforeUsd?: string | null;
    drawRequestedUsd?: string | null;
    topUpUsd?: string | null;
    creditUsd?: string | null;
    residualUsd?: string | null;
    reserveAfterUsd?: string | null;
  };
  buyerCapped?: boolean;
  moonSurplusToReserve?: boolean;
};

const usd = (v: unknown): string => (v == null || v === '' ? '—' : `${v} USD`);
const price = (v: unknown): string => (v == null || v === '' ? '—' : `${v} USD/Pi`);

/** Map one flat collar ledger entry (merchant instruction) to the same shape
 *  the sealed receipt step uses, so both surfaces show one breakdown. */
export function collarPayloadFromEntry(entry: Record<string, unknown>): CollarPayload {
  return {
    priceSource: (entry.priceSource as string | null) ?? null,
    exchangeRate: {
      referencePriceUsd: (entry.referencePriceUsd as string | null) ?? null,
      priceNowUsd: (entry.priceNowUsd as string | null) ?? null,
      effectivePriceUsd: (entry.effectivePriceUsd as string | null) ?? null,
    },
    collarBounds: {
      bandPct: (entry.bandPct as number | null) ?? null,
      floorPriceUsd: (entry.floorPriceUsd as string | null) ?? null,
      capPriceUsd: (entry.capPriceUsd as string | null) ?? null,
    },
    amount: {
      piDuePi: (entry.piDuePi as string | null) ?? null,
      sellerPayoutUsd: (entry.sellerPayoutUsd as string | null) ?? null,
    },
    reserveMovement: {
      reserveBeforeUsd: (entry.reserveBeforeUsd as string | null) ?? null,
      drawRequestedUsd: (entry.reserveDrawRequestedUsd as string | null) ?? null,
      topUpUsd: (entry.reserveTopUpUsd as string | null) ?? null,
      creditUsd: (entry.reserveCreditUsd as string | null) ?? null,
      residualUsd: (entry.residualUsd as string | null) ?? null,
      reserveAfterUsd: (entry.reserveAfterUsd as string | null) ?? null,
    },
    buyerCapped: entry.buyerCapped === true,
    moonSurplusToReserve: entry.moonSurplusToReserve === true,
  };
}

/** The installment calculation sealed into a collar step: the rate used, the
 *  collar bounds and the reserve movement. Shown so the user can see how the
 *  settled amount was computed, not only that it matched the invoice. */
export function CollarBreakdown({ payload }: { payload: CollarPayload }) {
  const rate = payload.exchangeRate || {};
  const bounds = payload.collarBounds || {};
  const amount = payload.amount || {};
  const reserve = payload.reserveMovement || {};
  return (
    <div className="receipt-calc">
      <ReceiptLine k="rate      " v={`${price(rate.priceNowUsd)} · ${payload.priceSource || '—'}`} />
      <ReceiptLine k="effective " v={price(rate.effectivePriceUsd)} />
      <ReceiptLine
        k="collar    "
        v={`ref ${price(rate.referencePriceUsd)} · band ±${bounds.bandPct ?? '—'}% · floor ${price(bounds.floorPriceUsd)} · cap ${price(bounds.capPriceUsd)}`}
      />
      <ReceiptLine
        k="buyer     "
        v={`${fmtPi(amount.piDuePi)}${payload.buyerCapped ? ' · capped at floor' : ''}`}
      />
      <ReceiptLine k="seller    " v={usd(amount.sellerPayoutUsd)} />
      <ReceiptLine
        k="reserve   "
        v={`before ${usd(reserve.reserveBeforeUsd)} · draw ${usd(reserve.drawRequestedUsd)} · top-up ${usd(reserve.topUpUsd)} · credit ${usd(reserve.creditUsd)} · residual ${usd(reserve.residualUsd)} · after ${usd(reserve.reserveAfterUsd)}`}
      />
      {payload.moonSurplusToReserve && <p className="tiny dim">Surplus above the cap went to the reserve.</p>}
    </div>
  );
}

export function ReceiptBlock({ receipt }: { receipt: Receipt | null }) {
  if (!receipt) return <p className="tiny dim">no receipt yet</p>;
  const steps = receipt.steps || [];
  return (
    <div className="receipt">
      <ReceiptLine k="receipt   " v={receipt.receiptId} />
      <ReceiptLine k="schema    " v={receipt.schemaVersion ?? '—'} />
      <ReceiptLine k="network   " v={`${receipt.network ?? '—'} · ${receipt.mode ?? '—'}`} />
      <ReceiptLine
        k="invoice   "
        v={`${receipt.subject?.invoiceLabel ?? '—'} (${fmtPi(receipt.subject?.amountPi)})`}
      />
      <ReceiptLine k="payment   " v={receipt.subject?.paymentId || '—'} />
      <ReceiptLine k="uid       " v={receipt.subject?.uid || '—'} />
      <div className="hr" style={{ margin: '10px 0' }} />
      {steps.map((s) => (
        <div key={s.seq}>
          <span className="k">
            {String(s.seq).padStart(2, '0')} {s.kind}
          </span>{' '}
          <span className="v">
            {s.payload?.verdict ? (
              <span
                className={
                  s.payload.verdict === 'ALLOW' ? 'ok' : s.payload.verdict === 'BLOCK' ? 'no' : 'un'
                }
              >
                {s.payload.verdict}
              </span>
            ) : (
              ''
            )}
            {s.payload?.txid ? ' · ' + shortId(s.payload.txid, 12, 6) : ''}
          </span>
          {s.kind === 'collar' && s.payload?.exchangeRate ? (
            <CollarBreakdown payload={s.payload as CollarPayload} />
          ) : null}
        </div>
      ))}
      <div className="hr" style={{ margin: '10px 0' }} />
      <ReceiptLine k="chainHead " v={shortId(receipt.chainHead, 18, 10)} />
      <ReceiptLine k="signature " v={shortId(receipt.signature, 18, 10)} />
      <ReceiptLine
        k="verdict   "
        v={receipt.verdict ?? '—'}
        cls={receipt.verdict === 'ALLOW' ? 'ok' : receipt.verdict === 'BLOCK' ? 'no' : 'un'}
      />
    </div>
  );
}
