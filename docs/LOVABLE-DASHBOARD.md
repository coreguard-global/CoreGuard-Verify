# Lovable dashboard + Supabase

This is the ready-to-build spec for the merchant dashboard. It keeps the
security-critical verifier out of the browser: Lovable builds the UI, Supabase
holds the read model and auth, and the Node verifier stays the only component
that can authorize a payment.

## Architecture

```
Lovable (React + Vite)  ──reads──▶  Supabase (Postgres + Auth + RLS)
        │                                   ▲
        └──actions──▶  CoreGuard Verify API ─┘ (service role / direct Postgres)
                        (Node: PIAR/1, receipts, Pi approvals)
```

- The dashboard never signs a receipt, never approves a payment and never sees
  `PI_API_KEY`, `PI_RECEIPT_SECRET` or the service role key.
- The price book is public read. The ledger is per-merchant through RLS.
- If the verifier runs on Supabase Postgres (`PI_STORE=postgres`,
  `PI_DATABASE_URL=<Supabase connection string>`), the dashboard reads the same
  tables with no sync step. Otherwise run `node scripts/sync-supabase.mjs`.

## Supabase setup

1. Create a project, then apply the schema:
   `supabase db push` (CLI) or `psql "$DATABASE_URL" -f supabase/migrations/20261205000100_coreguard_verify.sql`.
2. Enable email or Pi sign-in under Authentication → Providers.
3. Copy the project URL and the **anon** key into the Lovable app
   (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
4. Give the verifier the Postgres connection string (`PI_DATABASE_URL`) or run
   the sync script with the **service role** key on the server only.

Never put the service role key in the frontend or in a Lovable prompt.

## Data model

| table | who reads | notes |
| --- | --- | --- |
| `merchants` | the merchant themself | `uid = auth.uid()` |
| `invoices` | everyone (active), the owner (retired too) | the price book |
| `payments` | the owning merchant | Pi payment id, verdict |
| `receipts` | the owning merchant | immutable; `payload` is the full receipt |

Writes have no browser policy at all: only the service role can insert.

## Screens

1. **Overview** — cards: receipts today, ALLOW / BLOCK / UNKNOWN, paid Pi,
   success rate, last 10 events. A small stacked bar by verdict.
2. **Price book** — table of invoices (label, amount, kind, active). Create and
   retire through the API; never send an amount from the browser.
3. **Payments** — payments with status, verdict, invoice, amount, timestamp.
   A row opens the linked receipt.
4. **Receipts** — filter by verdict/kind, search by receipt id, open a detail
   drawer with the checks, steps and the JSON. Buttons: copy id, download JSON,
   verify against the issuer key.
5. **Badge** — preview and embed snippet for `GET /api/badge/:invoiceId`.
6. **Settings** — store owner, issuer public key + history, PIAR/1 state,
   storage backend and lease status from `/api/config` and `/api/health`.
7. **Onboarding** — connect a wallet, claim or sign in, first invoice.

## States and polish

- Loading skeletons for tables; empty states with a single action.
- Errors are explicit: `429` shows `Retry-After`; `BLOCK` is red and never
  looks like success; `UNKNOWN` is amber with "not confirmed", never green.
- Every verdict chip has text, not color alone.
- Mobile-first: the Pioneer flow happens inside Pi Browser on a phone.
- Dark theme by default, Pi purple accents, monospace for receipt ids.

## Lovable prompt (paste as the first message)

> Build a merchant dashboard for CoreGuard Verify, a Pi Network payment
> verification product. React + Vite + TypeScript + Tailwind + shadcn/ui, with
> Supabase Auth and a Supabase Postgres read model. Dark, premium, evidence-first
> design: deep charcoal background, Pi-purple accents, monospace for ids.
> Screens: Overview (receipt counts by verdict, paid Pi, success rate), Price
> book (list/create/retire invoices through the CoreGuard API), Payments,
> Receipts (filter, detail drawer with checks and JSON, copy/download), Badge
> embed snippet, Settings (issuer key, PIAR/1 state, storage/lease status) and
> Onboarding. Use the Supabase anon key only; never ask for or store a service
> role key, a Pi API key or a private key. Fetch API base from
> `VITE_COREGUARD_API`. Show BLOCK in red, UNKNOWN in amber with "not confirmed",
> ALLOW in green. Empty, loading and error states for every table. Mobile-first.

## Environment

```bash
# frontend (Lovable)
VITE_SUPABASE_URL=https://<project>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon key>
VITE_COREGUARD_API=https://verify.example.com

# verifier
PI_STORE=postgres
PI_DATABASE_URL=postgresql://postgres:<password>@db.<project>.supabase.co:5432/postgres
PI_PG_SSL=require
```

## What is not in the browser

- Payment approval, receipt signing, PIAR/1 issuance, policy decisions.
- The merchant summary with uid details (the API masks uids).
- Any secret. The dashboard is a read/action surface, not a signer.
