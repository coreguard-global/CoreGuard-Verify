#!/usr/bin/env node
// Supabase schema and RLS proof against a real Postgres engine (PGlite).
//
// Optional: needs @electric-sql/pglite installed. It creates the Supabase roles
// and an auth.uid() stub, applies the migration, then checks every policy from
// the point of view of anon, two merchants and the service role.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const MIGRATION = join(ROOT, 'supabase/migrations/20261205000100_coreguard_verify.sql');

let PGlite;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  console.log('SKIP: Supabase schema test needs @electric-sql/pglite');
  console.log('      npm install --no-save @electric-sql/pglite');
  process.exit(0);
}

let pass = 0;
const failures = [];

function ok(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n${title}`);
}

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

const db = new PGlite();
await db.waitReady;

try {
  section('Schema');
  await db.exec(`
    create schema if not exists auth;
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
  `);
  await db.exec(readFileSync(MIGRATION, 'utf8'));
  const tables = await db.query(
    "select tablename from pg_tables where schemaname = 'public' order by tablename"
  );
  ok(
    'the migration creates the four tables',
    tables.rows.map((r) => r.tablename).join(',') === 'invoices,merchants,payments,receipts',
    tables.rows.map((r) => r.tablename).join(',')
  );
  const rls = await db.query("select relname, relrowsecurity from pg_class where relname in ('merchants','invoices','payments','receipts')");
  ok('RLS is enabled on every table', rls.rows.length === 4 && rls.rows.every((r) => r.relrowsecurity === true), JSON.stringify(rls.rows));

  await db.exec(`
    insert into public.merchants (uid, username) values ('${A}', 'alice'), ('${B}', 'bob');
    insert into public.invoices (id, merchant_uid, label, amount_pi, active) values
      ('inv_a1', '${A}', 'A active', 3, true),
      ('inv_a2', '${A}', 'A retired', 4, false),
      ('inv_b1', '${B}', 'B active', 5, true);
    insert into public.payments (id, invoice_id, uid, amount_pi, status, verdict) values
      ('pay_a1', 'inv_a1', '${A}', 3, 'PAID', 'ALLOW'),
      ('pay_b1', 'inv_b1', '${B}', 5, 'PAID', 'ALLOW');
    insert into public.receipts (receipt_id, verdict, merchant_uid, payment_id, issued_at, payload) values
      ('rcpt_a1', 'ALLOW', '${A}', 'pay_a1', now(), '{"v":1}'),
      ('rcpt_b1', 'BLOCK', '${B}', 'pay_b1', now(), '{"v":1}');
  `);

  async function asRole(role, uid, sql) {
    await db.exec('reset role');
    await db.exec(`set role ${role}`);
    await db.exec(`select set_config('request.jwt.claim.sub', '${uid || ''}', false)`);
    try {
      const result = await db.query(sql);
      return result.rows;
    } finally {
      await db.exec('reset role');
    }
  }

  section('Anonymous');
  const anonInvoices = await asRole('anon', '', 'select id from public.invoices order by id');
  ok(
    'anon sees active prices only',
    anonInvoices.map((r) => r.id).join(',') === 'inv_a1,inv_b1',
    anonInvoices.map((r) => r.id).join(',')
  );
  let anonReceiptsDenied = false;
  try {
    await asRole('anon', '', 'select receipt_id from public.receipts');
  } catch {
    anonReceiptsDenied = true;
  }
  ok('anon cannot read receipts', anonReceiptsDenied);

  section('Merchant isolation');
  const aInvoices = await asRole('authenticated', A, 'select id from public.invoices order by id');
  ok(
    'merchant A sees the public book plus their retired price',
    aInvoices.map((r) => r.id).join(',') === 'inv_a1,inv_a2,inv_b1',
    aInvoices.map((r) => r.id).join(',')
  );
  const aReceipts = await asRole('authenticated', A, 'select receipt_id from public.receipts');
  ok('merchant A sees only their receipt', aReceipts.length === 1 && aReceipts[0].receipt_id === 'rcpt_a1', JSON.stringify(aReceipts));
  const bReceipts = await asRole('authenticated', B, 'select receipt_id from public.receipts');
  ok('merchant B sees only their receipt', bReceipts.length === 1 && bReceipts[0].receipt_id === 'rcpt_b1', JSON.stringify(bReceipts));
  const aPayments = await asRole('authenticated', A, 'select id from public.payments');
  ok('merchant A sees only their payment', aPayments.length === 1 && aPayments[0].id === 'pay_a1', JSON.stringify(aPayments));
  const aMerchants = await asRole('authenticated', A, 'select uid from public.merchants');
  ok('merchant A sees only their merchant row', aMerchants.length === 1 && aMerchants[0].uid === A, JSON.stringify(aMerchants));

  section('Writes are refused');
  let denied = false;
  try {
    await db.exec('reset role');
    await db.exec('set role authenticated');
    await db.exec(`select set_config('request.jwt.claim.sub', '${A}', false)`);
    await db.exec("insert into public.receipts (receipt_id, verdict, issued_at, payload) values ('rcpt_forged', 'ALLOW', now(), '{}')");
  } catch {
    denied = true;
  } finally {
    await db.exec('reset role');
  }
  ok('a browser session cannot forge a receipt', denied);

  section('Service role');
  const serviceReceipts = await asRole('service_role', '', 'select receipt_id from public.receipts order by receipt_id');
  ok('the service role sees every receipt', serviceReceipts.length === 2, JSON.stringify(serviceReceipts));
} finally {
  await db.close();
}

console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log('failed: ' + failures.join(' | '));
  process.exit(1);
}
