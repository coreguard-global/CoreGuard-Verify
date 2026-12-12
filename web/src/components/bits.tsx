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
  return (
    <img
      className="pi-coin pi-coin-official"
      src="/assets/brand/pi-network-official.png"
      alt=""
      height={size}
      style={{ width: 'auto' }}
      loading="lazy"
      decoding="async"
    />
  );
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
