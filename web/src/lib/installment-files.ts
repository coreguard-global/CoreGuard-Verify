// Private files generated on the user's device; no external upload.
export interface FileRow {
  source: string; refId: string; seq: number; amountPi: string; dueDate: string | null;
  status: string; receiptId: string | null; invoiceId?: string | null; paidAt?: string | null;
  product: string; party: string; wallet: string; direction: string;
}
export function csvCell(value: unknown): string {
  let s = String(value ?? '');
  if (/^[\s]*[=+\-@]/.test(s) || /^[\t\r\n]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function statementCsv(rows: FileRow[], labels: string[], status: (s: string) => string, summary: string[][]): string {
  const cells = [labels, ...rows.map((r) => [r.product,r.party,r.wallet,r.direction,r.refId,r.seq,r.amountPi,r.dueDate || '',status(r.status),r.paidAt || '',r.invoiceId || '',r.receiptId || '']), [], ...summary];
  return '\uFEFF' + cells.map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
const escapeIcs = (s: unknown) => String(s ?? '').replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
// Fold by UTF-8 octets (RFC5545), not UTF-16 code units; Arabic stays intact.
function fold(line: string): string {
  const lines: string[] = []; let part = ''; let size = 0;
  for (const char of line) { const bytes = new TextEncoder().encode(char).length; if (size + bytes > 74) { lines.push(part); part = ' '; size = 1; } part += char; size += bytes; }
  lines.push(part); return lines.join('\r\n');
}
export function calendarFile(rows: FileRow[], leadHours: number, language: string, network: string, now = Date.now()): string {
  const ar = language === 'ar'; const events: string[] = [];
  const hours = [14,24,48,72].includes(leadHours) ? leadHours : 24;
  for (const r of rows) {
    const due = Date.parse(r.dueDate || '');
    if (['paid','covered','cancelled','repaid'].includes(r.status) || !Number.isFinite(due) || due <= now) continue;
    const title = `${ar ? 'قسط' : 'Installment'}: ${r.product} · ${r.amountPi} Pi`;
    const body = `${r.party}\n${ar ? 'افتح أقساطي للمبلغ الحالي والإيصال. التقويم نسخة من المواعيد عند التصدير، مش بيتحدث تلقائيًا.' : 'Open My installments for the current amount and receipt. This calendar is a snapshot and does not update automatically.'}`;
    events.push(['BEGIN:VEVENT',`UID:${encodeURIComponent([network,r.direction,r.source,r.refId,r.seq].join('-'))}@coreguard.installments`, `DTSTAMP:${stamp(new Date(now))}`,`DTSTART:${stamp(new Date(due))}`,`DTEND:${stamp(new Date(due+1800000))}`,`SUMMARY:${escapeIcs(title)}`,`DESCRIPTION:${escapeIcs(body)}`,'BEGIN:VALARM','ACTION:DISPLAY',`TRIGGER:-PT${hours}H`,`DESCRIPTION:${escapeIcs(title)}`,'END:VALARM','END:VEVENT'].join('\r\n'));
  }
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//CoreGuard//Installments//EN','CALSCALE:GREGORIAN',...events,'END:VCALENDAR'].join('\r\n').split('\r\n').map(fold).join('\r\n')+'\r\n';
}
export async function deliverInstallmentFile(text: string, type: string, filename: string): Promise<void> {
  const blob = new Blob([text], { type }); const file = new File([blob], filename, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; }
    catch (e) { if ((e as DOMException).name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href=url; a.download=filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url),30000);
}
