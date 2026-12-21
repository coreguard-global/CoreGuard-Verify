/* Receipt Passport — the receipt as a document you can hand to someone.
 *
 * It shows only what the receipt itself says: the verdict, the payment it
 * names, the chain head and the signature. It is not a new proof and not a
 * badge of safety; the verifier above decides VALID / TAMPERED / INCOMPLETE.
 */

import React, { useCallback, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { copyText, fmtPi, shortId, toast } from '../lib/api';
import type { Receipt } from '../lib/types';
import { CollarBreakdown, type CollarPayload } from './bits';

const VERDICT_COLOR: Record<string, string> = {
  ALLOW: '#2fd3a0',
  BLOCK: '#ff4d6d',
  UNKNOWN: '#ffc24b',
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image failed'));
    img.src = src;
  });
}

/** Encode the verify link once. Medium correction keeps the code readable at
 *  the small size the passport uses, and the link is short enough for it. */
function makeQr(value: string) {
  const qr = qrcode(0, 'M');
  qr.addData(value);
  qr.make();
  return qr;
}

function QrCode({ value, size = 132, label }: { value: string; size?: number; label: string }) {
  const qr = useMemo(() => makeQr(value), [value]);
  const count = qr.getModuleCount();
  const path = useMemo(() => {
    let d = '';
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
      }
    }
    return d;
  }, [qr, count]);
  return (
    <div className="passport-qr" style={{ width: size }}>
      <svg
        viewBox={`-4 -4 ${count + 8} ${count + 8}`}
        width={size}
        height={size}
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
      >
        <rect x={-4} y={-4} width={count + 8} height={count + 8} fill="#ffffff" />
        <path d={path} fill="#0b0f14" />
      </svg>
      <span>Scan to verify</span>
    </div>
  );
}

export function ReceiptPassport({
  receipt,
  status,
}: {
  receipt: Receipt;
  status: string;
}) {
  const [busy, setBusy] = useState(false);
  const verdict = String(receipt.verdict || 'UNKNOWN').toUpperCase();
  const color = VERDICT_COLOR[verdict] || VERDICT_COLOR.UNKNOWN;
  const issued = String(receipt.issuedAt || receipt.subject?.issuedAt || '').slice(0, 19).replace('T', ' ');
  const amount = fmtPi(receipt.subject?.amountPi);
  const link = `${location.origin}/verify.html?id=${encodeURIComponent(receipt.receiptId)}`;
  const qr = useMemo(() => makeQr(link), [link]);
  // The sealed collar step carries how the installment was computed. Show it
  // to anyone who opens the shared receipt link; the receipt bytes are not
  // changed and verification still runs over the same steps.
  const collarSteps = (receipt.steps || [])
    .filter((s) => s.kind === 'collar' && s.payload && (s.payload as CollarPayload).exchangeRate)
    .map((s) => ({ seq: s.seq, payload: s.payload as CollarPayload }));

  const downloadJson = useCallback(() => {
    try {
      const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${receipt.receiptId}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Receipt JSON downloaded — any published key can verify it', 'ok');
    } catch {
      toast('Could not download the receipt', 'error');
    }
  }, [receipt]);

  const downloadImage = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1480;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas unavailable');

      const bg = ctx.createLinearGradient(0, 0, 1080, 1480);
      bg.addColorStop(0, '#141c26');
      bg.addColorStop(0.6, '#0b0f14');
      bg.addColorStop(1, '#171006');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 1080, 1480);

      const glow = ctx.createRadialGradient(1000, 80, 20, 1000, 80, 700);
      glow.addColorStop(0, 'rgba(255,138,0,0.28)');
      glow.addColorStop(1, 'rgba(255,138,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, 1080, 1480);

      // Perforated stub.
      ctx.fillStyle = 'rgba(255,138,0,0.10)';
      ctx.fillRect(0, 0, 54, 1480);
      ctx.fillStyle = '#ff8a00';
      for (let y = 24; y < 1330; y += 34) {
        ctx.beginPath();
        ctx.arc(54, y, 5, 0, Math.PI * 2);
        ctx.fill();
      }

      try {
        const logo = await loadImage('/assets/brand/cg-logo.svg');
        ctx.drawImage(logo, 108, 82, 92, 92);
      } catch {
        /* no mark, still a passport */
      }
      ctx.fillStyle = '#f5f7fa';
      ctx.font = '800 34px Sora, Inter, system-ui, sans-serif';
      ctx.fillText('CoreGuard', 226, 122);
      ctx.fillStyle = '#ff8a00';
      ctx.font = '600 15px Inter, system-ui, sans-serif';
      ctx.fillText('RECEIPT PASSPORT', 226, 152);

      ctx.fillStyle = 'rgba(245,247,250,0.05)';
      ctx.strokeStyle = 'rgba(255,138,0,0.32)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(108, 220, 864, 220, 24);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.font = '800 62px Sora, Inter, system-ui, sans-serif';
      ctx.fillText(verdict, 142, 318);
      ctx.fillStyle = '#e6ecf5';
      ctx.font = '600 26px Inter, system-ui, sans-serif';
      ctx.fillText(`${amount} · ${String(receipt.network || '—')} · ${String(receipt.mode || '—')}`, 142, 366);
      ctx.fillStyle = '#93a1b4';
      ctx.font = '400 19px Inter, system-ui, sans-serif';
      ctx.fillText(`Verifier status: ${status}`, 142, 404);

      const rows: Array<[string, string]> = [
        ['RECEIPT', receipt.receiptId],
        ['INVOICE', String(receipt.subject?.invoiceLabel || '—')],
        ['PAYMENT', String(receipt.subject?.paymentId || '—')],
        ['ISSUED', issued || '—'],
        ['CHAIN HEAD', shortId(receipt.chainHead, 28, 12)],
        ['SIGNATURE', shortId(receipt.signature, 28, 12)],
      ];
      let y = 520;
      for (const [k, v] of rows) {
        ctx.fillStyle = '#78889c';
        ctx.font = '600 15px Inter, system-ui, sans-serif';
        ctx.fillText(k, 112, y);
        ctx.fillStyle = '#e6ecf5';
        ctx.font = '500 24px ui-monospace, Menlo, monospace';
        ctx.fillText(v.length > 52 ? `${v.slice(0, 49)}…` : v, 112, y + 34);
        y += 96;
      }

      ctx.strokeStyle = 'rgba(245,247,250,0.12)';
      ctx.beginPath();
      ctx.moveTo(112, 1130);
      ctx.lineTo(968, 1130);
      ctx.stroke();
      ctx.fillStyle = '#93a1b4';
      ctx.font = '400 19px Inter, system-ui, sans-serif';
      ctx.fillText('Check it yourself. This image is a summary, not the proof.', 112, 1178);

      // QR of the verify link, with a quiet zone so phone cameras lock on.
      const qrSize = 200;
      const qrCount = qr.getModuleCount();
      const cell = qrSize / (qrCount + 8);
      const qrPad = cell * 4;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(112, 1204, qrSize, qrSize, 10);
      ctx.fill();
      ctx.fillStyle = '#0b0f14';
      for (let row = 0; row < qrCount; row += 1) {
        for (let col = 0; col < qrCount; col += 1) {
          if (qr.isDark(row, col)) {
            ctx.fillRect(112 + qrPad + col * cell, 1204 + qrPad + row * cell, Math.ceil(cell), Math.ceil(cell));
          }
        }
      }
      ctx.fillStyle = '#f5f7fa';
      ctx.font = '700 26px Sora, Inter, system-ui, sans-serif';
      ctx.fillText('Scan to verify', 328, 1252);
      ctx.fillStyle = '#ff8a00';
      ctx.font = '600 18px ui-monospace, Menlo, monospace';
      const shown = link.replace(/^https?:\/\//, '');
      ctx.fillText(shown.length > 46 ? `${shown.slice(0, 43)}…` : shown, 328, 1290);
      ctx.fillStyle = '#93a1b4';
      ctx.font = '400 17px Inter, system-ui, sans-serif';
      ctx.fillText('Point a phone camera at the code.', 328, 1322);
      ctx.fillStyle = '#78889c';
      ctx.font = '400 16px Inter, system-ui, sans-serif';
      ctx.fillText('VERIFIED ≠ SAFE · UNKNOWN ≠ success', 112, 1444);

      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('image failed');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `passport-${receipt.receiptId}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Passport image downloaded', 'ok');
    } catch {
      toast('Could not draw the passport — use the JSON export', 'error');
    } finally {
      setBusy(false);
    }
  }, [busy, link, qr, receipt, status, amount, color, issued, verdict]);

  return (
    <div className="passport" style={{ ['--passport' as string]: color }}>
      <div className="passport-stub" aria-hidden="true">
        <span>CG</span>
      </div>
      <div className="passport-body">
        <div className="passport-head">
          <div>
            <span className="passport-kicker">Receipt passport</span>
            <span className="passport-id mono">{receipt.receiptId}</span>
          </div>
          <div className="passport-stamp">
            <span>{verdict}</span>
            <small>{status}</small>
          </div>
        </div>
        <div className="passport-facts">
          <div>
            <span className="k">Amount</span>
            <strong>{amount}</strong>
          </div>
          <div>
            <span className="k">Lane</span>
            <strong>
              {String(receipt.network || '—')} · {String(receipt.mode || '—')}
            </strong>
          </div>
          <div>
            <span className="k">Invoice</span>
            <strong>{String(receipt.subject?.invoiceLabel || '—')}</strong>
          </div>
          <div>
            <span className="k">Payment</span>
            <strong className="mono">{shortId(receipt.subject?.paymentId, 12, 6)}</strong>
          </div>
          <div>
            <span className="k">Chain head</span>
            <strong className="mono">{shortId(receipt.chainHead, 16, 8)}</strong>
          </div>
          <div>
            <span className="k">Signature</span>
            <strong className="mono">{shortId(receipt.signature, 16, 8)}</strong>
          </div>
        </div>
        {collarSteps.length > 0 && (
          <div className="passport-calc">
            <span className="k">Installment calculation</span>
            {collarSteps.map((s) => (
              <div className="receipt mt-8" key={s.seq}>
                <div>
                  <span className="k">tranche   </span>{' '}
                  <span className="v">
                    #{s.payload.trancheSeq ?? '—'} · sealed step {String(s.seq).padStart(2, '0')}
                  </span>
                </div>
                <CollarBreakdown payload={s.payload} />
              </div>
            ))}
          </div>
        )}
        <div className="passport-share">
          <QrCode value={link} label="QR code for the verify link" />
          <div className="passport-share-copy">
            <span className="k">Verify link</span>
            <code className="mono">{link}</code>
            <span className="passport-share-note">Point a phone camera at the code. The link opens the independent verifier.</span>
          </div>
        </div>
        <div className="passport-foot">
          <span>Summary, not the proof. The verifier above decides.</span>
          <div className="passport-actions">
            <button className="btn btn-primary btn-sm" type="button" disabled={busy} onClick={() => void downloadImage()}>
              {busy ? 'Drawing…' : 'Download passport'}
            </button>
            <button className="btn btn-ghost btn-sm" type="button" onClick={() => copyText(link)}>
              Copy verify link
            </button>
            <button className="btn btn-ghost btn-sm" type="button" onClick={downloadJson}>
              Receipt JSON
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
