// Policy engine for Verified Pi Commerce.
//
// Three outcomes only, and the difference between the last two is deliberate:
//   ALLOW   — every check passed and the evidence is complete.
//   BLOCK   — evidence is complete and it contradicts the authorization.
//   UNKNOWN — evidence is missing, late or unavailable. Never treated as success.
//
// A missing payment reference, a timeout, or a verifier that cannot answer is
// UNKNOWN, not BLOCK: we do not accuse anyone of fraud because our own wiring
// failed, and we certainly do not call it paid.

export const VERDICT = Object.freeze({ ALLOW: 'ALLOW', BLOCK: 'BLOCK', UNKNOWN: 'UNKNOWN' });

const check = (id, label, pass, detail) => ({ id, label, pass: !!pass, detail: String(detail ?? '') });

function summarise(checks, unknownFailures, reasonFor) {
  const failed = checks.filter((c) => !c.pass);
  if (!failed.length) {
    return { verdict: VERDICT.ALLOW, checks, reason: 'authorization and evidence match', code: 'OK' };
  }
  const unknown = failed.filter((f) => unknownFailures.includes(f.id));
  if (unknown.length) {
    return {
      verdict: VERDICT.UNKNOWN,
      checks,
      reason: `cannot establish truth: ${unknown.map((f) => f.label).join('; ')}`,
      code: 'EVIDENCE_MISSING',
      blocking: unknown[0].id,
    };
  }
  const first = failed[0];
  return {
    verdict: VERDICT.BLOCK,
    checks,
    reason: reasonFor[first.id] || `${first.label} failed`,
    code: 'CONTRADICTED',
    blocking: first.id,
  };
}

/**
 * Pre-execution authorization: may the server approve this payment at all?
 */
export function evaluateAuthorization(ctx) {
  const { intent, invoice, paymentId, uid, appWallet, usedNonces, settledInvoiceIds, seenPaymentIds, now } = ctx;
  const checks = [];

  checks.push(check('session', 'Pi session verified server-side', uid && intent && uid === intent.uid, uid || 'no session'));
  checks.push(check('invoice', 'Invoice exists on the server price book', !!invoice, invoice ? invoice.id : 'unknown invoice'));
  checks.push(
    check(
      'price',
      'Amount equals the server price book',
      !!invoice && Number(intent?.amountPi) === Number(invoice.amountPi),
      invoice ? `${intent?.amountPi} Pi requested / ${invoice.amountPi} Pi listed` : 'no price'
    )
  );
  checks.push(check('payee', 'Payee equals the app wallet', intent?.payee === appWallet, intent?.payee || 'missing'));
  checks.push(check('nonce', 'Authorization nonce unused (replay)', !!intent && !usedNonces[intent.nonce], intent?.nonce?.slice(0, 12) || 'missing'));
  checks.push(
    check(
      'expiry',
      'Authorization intent still valid',
      !!intent && new Date(intent.expiresAt).getTime() >= now,
      intent ? intent.expiresAt : 'missing'
    )
  );
  checks.push(
    check('duplicate', 'Invoice not already settled', !settledInvoiceIds.includes(intent?.invoiceId), intent?.invoiceId || 'missing')
  );
  checks.push(check('payment', 'Payment reference present and unique', !!paymentId && !seenPaymentIds.includes(paymentId), paymentId || 'missing'));

  return summarise(checks, ['payment'], {
    session: 'session user does not own this authorization intent',
    invoice: 'invoice is not in the server price book',
    price: 'amount differs from the price the server published — the request was tampered with',
    payee: 'payment would go to a wallet the merchant does not control',
    nonce: 'this authorization was already used (replay)',
    expiry: 'authorization expired before approval',
    duplicate: 'invoice already settled — duplicate payment request',
  });
}

/**
 * Post-execution verification: did the chain actually do what was authorized?
 * `observed` is what the Platform API / chain reports. We never trust the client.
 */
export function verifyExecution(ctx) {
  const { intent, invoice, observed, appWallet } = ctx;
  const checks = [];

  checks.push(check('observed', 'Platform reports the payment', !!observed, observed ? observed.status || 'present' : 'no payment object'));
  checks.push(
    check(
      'observed_amount',
      'Executed amount equals authorized amount',
      !!observed && Number(observed.amount) === Number(intent.amountPi),
      observed ? `${observed.amount} Pi executed / ${intent.amountPi} Pi authorized` : 'missing'
    )
  );
  checks.push(
    check(
      'observed_payee',
      'Executed payee equals the app wallet',
      !!observed && observed.payee === appWallet,
      observed?.payee || 'missing'
    )
  );
  checks.push(check('txid', 'Chain transaction id present', !!observed?.txid, observed?.txid ? `${String(observed.txid).slice(0, 16)}…` : 'missing'));
  checks.push(
    check(
      'settled',
      'Transaction verified by the platform',
      !!observed && observed.verified === true,
      observed ? String(observed.verified) : 'missing'
    )
  );
  checks.push(
    check(
      'invoice_match',
      'Payment metadata matches the invoice',
      !!observed && (observed.invoiceId ? observed.invoiceId === invoice.id : true),
      observed?.invoiceId || 'not provided'
    )
  );

  return summarise(checks, ['observed', 'txid', 'settled'], {
    observed_amount: 'the chain moved a different amount than the user authorized',
    observed_payee: 'funds went to a wallet outside the store',
    invoice_match: 'payment metadata points at a different invoice',
  });
}
