-- CoreGuard Verify -- append-only evidence mirror.
--
-- This migration hardens the read-model table added by
-- 20261205000100_coreguard_verify.sql. The verifier only ever inserts receipt
-- rows, but RLS is not enough against a direct SQL session with the service
-- role: a service-role connection could update or delete sealed history. The
-- trigger below makes that fail loudly, so "append-only" is a property of the
-- database, not a convention of one application.
--
-- Payloads are cg-pi-receipt/2 documents (schema v2). Historical rows may carry
-- cg-pi-receipt/1; both verify, and neither is ever rewritten in place.

create or replace function public.coreguard_receipts_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'receipts are append-only: % refused', tg_op;
end;
$$;

drop trigger if exists receipts_append_only_guard on public.receipts;
create trigger receipts_append_only_guard
  before update or delete on public.receipts
  for each row execute function public.coreguard_receipts_append_only();

comment on table public.receipts is
  'Immutable evidence mirror. payload is a complete cg-pi-receipt/2 document (v1 rows still verify); UPDATE and DELETE are refused by trigger.';
comment on function public.coreguard_receipts_append_only() is
  'Aborts UPDATE/DELETE on public.receipts: sealed evidence is append-only.';
