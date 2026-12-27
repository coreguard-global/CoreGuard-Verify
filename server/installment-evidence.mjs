/* Enrich already-authorized installments, read only. Never select a foreign payment. */
export function installmentEvidence(inst, payments = [], refunds = [], receipts = []) {
  const receipt = inst.receiptId ? receipts.find(r => r.receiptId === inst.receiptId && (!inst.invoiceId || r.subject?.invoiceId === inst.invoiceId)) : null;
  const matches = payments.filter(p => inst.receiptId ? (receipt?.subject?.paymentId === p.id || p.receiptId === inst.receiptId) : inst.invoiceId && p.invoiceId === inst.invoiceId);
  const p = matches.find(p => p.status === 'PAID') || matches[0];
  if (!p) return { paymentId: null, txid: null, evidenceVerdict: null, refunds: [] };
  return {
    paymentId: p.id || null,
    txid: p.txid || null,
    evidenceVerdict: p.verdict || null,
    refunds: refunds.filter(r => r.paymentId === p.id).map(r => ({ id: r.id, amountPi: r.amountPi, status: r.status, receiptId: r.receiptId || null, createdAt: r.createdAt || null, settledAt: r.settledAt || null })),
  };
}
