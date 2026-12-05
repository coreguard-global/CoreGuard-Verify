-- CoreGuard Verify -- Supabase read model.
--
-- The verifier keeps its own durable store (JSON, SQLite or Postgres). This
-- schema is the dashboard/analytics surface: merchants, price book, payments and
-- evidence receipts, with row-level security so a merchant only sees their own
-- ledger while the price book stays public.
--
-- Writes come from the verifier or an operator with the service role. There is
-- no insert/update/delete policy for anon or authenticated on purpose: RLS denies
-- by default, so a browser session can never forge a receipt or a payment.
--
-- Apply with the Supabase CLI (supabase db push) or psql. auth.uid() exists in
-- Supabase; a local Postgres test only needs a stub function.

create table if not exists public.merchants (
  uid text primary key,
  username text,
  created_at timestamptz not null default now()
);

create table if not exists public.invoices (
  id text primary key,
  merchant_uid text references public.merchants (uid) on delete set null,
  label text not null,
  memo text,
  amount_pi numeric(20, 7) not null check (amount_pi >= 0),
  kind text not null default 'checkout',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.payments (
  id text primary key,
  intent_id text,
  invoice_id text references public.invoices (id) on delete set null,
  uid text,
  amount_pi numeric(20, 7) not null check (amount_pi >= 0),
  payee text,
  status text not null,
  verdict text not null check (verdict in ('ALLOW', 'BLOCK', 'UNKNOWN')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.receipts (
  receipt_id text primary key,
  kind text not null default 'authorization',
  verdict text not null check (verdict in ('ALLOW', 'BLOCK', 'UNKNOWN')),
  payment_id text,
  invoice_id text,
  invoice_label text,
  amount_pi numeric(20, 7),
  merchant_uid text,
  reason text,
  issued_at timestamptz not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists receipts_issued_at_idx on public.receipts (issued_at desc);
create index if not exists receipts_payment_idx on public.receipts (payment_id);
create index if not exists receipts_merchant_idx on public.receipts (merchant_uid, issued_at desc);
create index if not exists receipts_verdict_idx on public.receipts (verdict);
create index if not exists payments_invoice_idx on public.payments (invoice_id, created_at desc);
create index if not exists invoices_merchant_idx on public.invoices (merchant_uid, active);

alter table public.merchants enable row level security;
alter table public.invoices enable row level security;
alter table public.payments enable row level security;
alter table public.receipts enable row level security;

-- Price book: anyone may read an active price. An owner also sees their retired ones.
drop policy if exists invoices_public_read on public.invoices;
create policy invoices_public_read on public.invoices
  for select to anon, authenticated
  using (active or merchant_uid = auth.uid()::text);

-- A merchant reads only their own ledger.
drop policy if exists merchants_owner_read on public.merchants;
create policy merchants_owner_read on public.merchants
  for select to authenticated
  using (uid = auth.uid()::text);

drop policy if exists payments_owner_read on public.payments;
create policy payments_owner_read on public.payments
  for select to authenticated
  using (uid = auth.uid()::text);

drop policy if exists receipts_owner_read on public.receipts;
create policy receipts_owner_read on public.receipts
  for select to authenticated
  using (merchant_uid = auth.uid()::text);

-- No write policies: only the service role (which bypasses RLS) can write.

grant usage on schema public to anon, authenticated, service_role;
grant select on public.invoices to anon, authenticated;
grant select on public.merchants, public.payments, public.receipts to authenticated;
grant all on public.merchants, public.invoices, public.payments, public.receipts to service_role;

comment on table public.receipts is 'Immutable evidence mirror. payload is the complete cg-pi-receipt/1 document; never update a row.';
comment on table public.invoices is 'Price book. Amounts are server-side; a client never sends an amount.';
