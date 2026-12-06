// CSV export for a merchant's own books.
//
// Rules that matter when a finance person opens the file:
//   - RFC 4180 quoting: a field with a comma, a quote or a newline is quoted and
//     its quotes doubled; nothing is silently mangled;
//   - a leading =, +, - or @ is prefixed with a single quote, so a spreadsheet
//     cannot be made to execute a cell ("CSV injection");
//   - money stays a decimal string, never a float;
//   - the header is stable: exports are diffed month to month.

const DANGEROUS = /^[=+\-@\t\r]/;

export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (DANGEROUS.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(columns, rows) {
  const header = columns.map((column) => csvCell(column.key)).join(',');
  const lines = rows.map((row) => columns.map((column) => csvCell(column.value(row))).join(','));
  return [header, ...lines].join('\n') + '\n';
}

export const PAYMENT_COLUMNS = [
  { key: 'paymentId', value: (p) => p.id },
  { key: 'invoiceId', value: (p) => p.invoiceId },
  { key: 'amountPi', value: (p) => p.amountPi },
  { key: 'status', value: (p) => p.status },
  { key: 'verdict', value: (p) => p.verdict },
  { key: 'txid', value: (p) => p.txid || '' },
  { key: 'refundedPi', value: (p) => p.refundedPi ?? '0' },
  { key: 'netPi', value: (p) => p.netPi ?? p.amountPi },
  { key: 'createdAt', value: (p) => p.createdAt || '' },
];

export const REFUND_COLUMNS = [
  { key: 'refundId', value: (r) => r.id },
  { key: 'paymentId', value: (r) => r.paymentId },
  { key: 'amountPi', value: (r) => r.amountPi },
  { key: 'status', value: (r) => r.status },
  { key: 'reason', value: (r) => r.reason },
  { key: 'settlement', value: (r) => r.settlement || '' },
  { key: 'requestedAt', value: (r) => r.requestedAt },
  { key: 'settledAt', value: (r) => r.settledAt || '' },
];
