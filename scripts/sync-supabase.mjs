#!/usr/bin/env node
// Mirror the public read model into Supabase (PostgREST).
//
// Use this when the verifier runs on JSON or SQLite. When it runs on Supabase
// Postgres (PI_STORE=postgres) no sync is needed: the dashboard reads the same
// tables directly.
//
//   SUPABASE_URL=https://xyz.supabase.co \
//   SUPABASE_SERVICE_ROLE_KEY=... \
//   node scripts/sync-supabase.mjs --api http://127.0.0.1:3000
//
//   ... --dry-run            print the rows, send nothing
//   ... --merchant-uid UID   attribute the synced rows to one merchant (the
//                            public API masks Pioneer uids, so RLS attribution
//                            needs either this flag or the Postgres backend)
//
// The service role key is read from the environment and never printed.

const args = process.argv.slice(2);
const flag = (name, fallback = '') => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const has = (name) => args.includes(name);

const API = (flag('--api', process.env.API_BASE || 'http://127.0.0.1:3000')).replace(/\/$/, '');
const DRY = has('--dry-run');
const MERCHANT_UID = flag('--merchant-uid', process.env.SUPABASE_MERCHANT_UID || '');
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');

async function get(path) {
  const res = await fetch(API + path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

async function upsert(table, rows) {
  if (!rows.length) return 0;
  if (DRY) {
    console.log(`\n-- ${table} (${rows.length} row${rows.length === 1 ? '' : 's'})`);
    console.log(JSON.stringify(rows.slice(0, 3), null, 2) + (rows.length > 3 ? '\n...' : ''));
    return rows.length;
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(rows),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`${table}: HTTP ${res.status} ${detail}`);
  }
  return rows.length;
}

function numberOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

const main = async () => {
  if (!DRY && (!SUPABASE_URL || !SERVICE_KEY)) {
    console.error('sync-supabase: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or use --dry-run)');
    process.exit(2);
  }

  const merchant = await get('/api/merchant');
  const ownerUid = MERCHANT_UID || '';
  const merchantRows = ownerUid
    ? [{ uid: ownerUid, username: merchant?.owner?.username || null }]
    : [];

  const invoiceRows = ((await get('/api/invoices')).invoices || []).map((invoice) => ({
    id: invoice.id,
    merchant_uid: ownerUid || null,
    label: invoice.label,
    memo: invoice.memo || null,
    amount_pi: numberOrNull(invoice.amountPi),
    kind: invoice.kind || 'checkout',
    active: invoice.active !== false,
  }));

  const receiptRows = ((await get('/api/receipts?limit=200')).receipts || []).map((receipt) => ({
    receipt_id: receipt.receiptId,
    kind: receipt.kind || 'authorization',
    verdict: receipt.verdict,
    invoice_label: receipt.invoiceLabel || null,
    amount_pi: numberOrNull(receipt.amountPi),
    merchant_uid: ownerUid || null,
    reason: receipt.reason || null,
    issued_at: receipt.issuedAt,
    payload: receipt,
  }));

  const counts = {
    merchants: await upsert('merchants', merchantRows),
    invoices: await upsert('invoices', invoiceRows),
    receipts: await upsert('receipts', receiptRows),
  };
  console.log(
    `${DRY ? 'dry run' : 'synced'}: ${counts.merchants} merchant(s), ${counts.invoices} invoice(s), ${counts.receipts} receipt(s)`
  );
  if (!ownerUid) {
    console.log('note: no --merchant-uid, so merchant RLS cannot attribute these rows; the price book stays public.');
  }
};

main().catch((err) => {
  console.error(`sync-supabase: ${err.message}`);
  process.exit(1);
});
