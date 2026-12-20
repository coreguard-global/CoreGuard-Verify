# Operations

Everything here is implemented in this repository. Nothing is aspirational: a
row exists because the code reads it.

## Configuration

| variable | default | what it does |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | bind address |
| `PI_DATA_DIR` | `./.data` | ledger, evidence file and lock |
| `PI_API_KEY` | *(unset)* | when set, transport switches from sandbox to the live Pi Platform API |
| `PI_NETWORK` | `testnet` | `testnet` or `mainnet` for the transport; the product is testnet-only |
| `PI_PLATFORM_BASE` | `https://api.minepi.com/v2` | Platform API base (a local unreachable base is used in CI) |
| `PI_STORE` | `json` | `json`, `sqlite` (Node 22+, imports an existing JSON ledger on first start) or `postgres`. Evidence and state share the backend; old JSON files are never rewritten |
| `PI_ISSUER_PUBLIC_KEYS` | unset | comma-separated previous issuer public keys kept for verification; `/api/issuer-key` lists them with their derived `kid`, and each receipt's `seal.kid` names its sealing key |
| `PI_APP_WALLET` | demo address | the wallet that receives payments; must be a valid Pi address. With `PI_PIAR1=1` an invalid value makes every authorization fail closed (`PIAR1_DESTINATION_INVALID`, verdict `UNKNOWN`, no approval) and the server says so at boot |
| `PI_MERCHANT_UID` | *(unset)* | pins the store owner |
| `PI_MERCHANT_CLAIM` | on in sandbox | `off` disables the first-come demo claim |
| `PI_ALLOWED_ORIGINS` | *(empty)* | extra comma-separated origins trusted for mutating browser requests |
| `PI_TRUST_PROXY` | `0` | `1` only when a proxy you control sets `X-Forwarded-For` |
| `PI_RATE_LIMITS` | built-in | JSON overrides, e.g. `{"money":{"ip":120,"session":30}}` |
| `PI_SESSION_SECRET` | generated | HMAC key for the session cookie, at least 32 chars |
| `PI_RECEIPT_SECRET` | generated | HMAC key for the internal receipt seal, at least 32 chars |
| `PI_STORE` | `json` | `json` (store.json + receipts.ndjson), `sqlite` (store.db, Node 22+) or `postgres` (needs `pg`) |
| `PI_DATABASE_URL` | *(unset)* | Postgres connection string when `PI_STORE=postgres` (Supabase: the pooler or direct URL) |
| `PI_PG_SSL` | URL-driven | `disable`, `require` or `verify`; otherwise `sslmode` in the URL decides |
| `PI_PG_POOL` | `5` | Postgres pool size |
| `PI_PG_STATEMENT_TIMEOUT_MS` | `15000` | statement timeout, so a stuck lock fails instead of hanging |
| `PI_ISSUER_KEY` | generated | Ed25519 issuer private key (base64 PKCS#8 DER or PEM) |
| `PI_ISSUER_KEY_FILE` | *(unset)* | path to the same key material |
| `PI_ISSUER_PUBLIC_KEYS` | *(empty)* | previous issuer public keys kept for verification during rotation (comma separated: raw hex, SPKI base64 or PEM) |
| `PI_KMS_PROVIDER` | `auto` | `auto`, `env`, `command`, `vault` or `store` |
| `PI_KMS_COMMAND` | *(unset)* | executable that signs stdin and prints a 64-byte Ed25519 signature (hex or base64) |
| `PI_KMS_ARGS` | `[]` | JSON array of arguments for `PI_KMS_COMMAND` |
| `PI_KMS_PUBLIC_KEY` | *(unset)* | the command/vault provider's Ed25519 public key |
| `PI_KMS_TIMEOUT_MS` | `5000` | command/Vault timeout |
| `VAULT_ADDR` / `VAULT_TOKEN` / `VAULT_TOKEN_FILE` | *(unset)* | HashiCorp Vault Transit (`PI_KMS_PROVIDER=vault`): address + token (file preferred) |
| `PI_KMS_VAULT_KEY_NAME` | `coreguard-issuer` | Transit Ed25519 key name for pure signing |
| `PI_PQ_RECEIPTS` | *(on)* | `0` off, `required` fails issuance if the ML-DSA-65 attestation cannot be produced; default attaches best-effort. Pinned key published as `pqReceiptPublicKeyHex` in `/api/config` |
| `PI_PQ_RECEIPT_SEED_HEX` | *(unset)* | 64-hex server-only seed deriving the receipt ML-DSA key identically on every instance (recommended on serverless); unset falls back to the DATA_DIR key file |
| `PI_PAYMENT_SWEEP_MS` | live `60000`, sandbox `0` | stuck-payment sweeper interval (0 disables); long-running processes only |
| `PI_PAYMENT_STUCK_MS` | `300000` | age after which an APPROVED/UNKNOWN payment is sweep candidates (max 5 attempts, then logged final) |
| `PI_LEASE_TTL_MS` | `30000` | SQLite leadership lease lifetime |
| `PI_LEASE_WAIT_MS` | `0` | how long a standby waits for the lease instead of exiting |
| `PI_INSTANCE_ID` | host:pid:random | lease owner id |
| `PI_PIAR1` | `0` | `1` enables the PIAR/1 pre-payment authorization bridge |
| `PI_X402` | `0` | `1` enables the x402/2 Pi payment leg (challenge, verify, sandbox-only settle) |
| `PI_NATIVE_VERIFY` | `0` | `1` verifies Ed25519 signatures with `node:crypto` on the server (same decisions, ~20-50x faster than the pure-JS verifier) |
| `PI_HORIZON_VERIFY` | `0` | `1` independently confirms completed payments on Horizon; unconfirmed payments become UNKNOWN |
| `PI_HORIZON_BASE` | `https://api.testnet.minepi.com` | Horizon API base for read-back |
| `PI_ANCHOR_WITNESS_URL` | *(unset)* | external witness endpoint (`POST /anchor-push`) for publishing daily anchors; owner-only route |
| `PI_RATE_SHARED` | `0` | `1` uses fleet-wide Postgres rate-limit buckets (needs `PI_STORE=postgres`) |
| `PI_MULTIINSTANCE` | `0` | `1` with Postgres: active-active replicas (no lease; optimistic-concurrency state writes, conflicts answer 409) |
| `PI_A2U_ENABLED` | `0` | `1` enables app-to-user payouts (`POST /api/payments/a2u`, store owner only) |
| `PI_A2U_MAX_PER_PAYMENT` / `PI_A2U_MAX_PER_DAY` | `10` / `100` | A2U caps in PI |
| `PI_LOCK` | `1` | `0` disables the single-writer lock (not recommended) |
| `PI_WEBHOOK_DISPATCH_MS` | `1500` | retry clock for due webhook deliveries; `0` disables the background dispatcher |
| `PI_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `PI_LOG_REQUESTS` | `1` | `0` stops per-request log lines |
| `PI_PINET_SUBDOMAIN` | *(unset)* | PiNet subdomain, published at `/api/pinet` |
| `PI_TESTNET_URL` | *(unset)* | the testnet deployment origin, shown as a link in the lane rail |
| `PI_MAINNET_URL` | *(unset)* | the mainnet deployment origin, shown as a link in the lane rail |
| `PI_ALLOW_MIXED_LANE` | `0` | `1` starts a lane even when its data directory holds the other lane's evidence; the bypass is published as `laneGuard: BYPASSED` |
| `PI_APP_DOMAIN` | *(unset)* | verified app domain |
| `PI_VALIDATION_KEY` | *(unset)* | served byte-for-byte at `/validation-key.txt` |

**Idempotency keys.** Money-creating POSTs accept an `Idempotency-Key`
header (≤200 chars): `POST /api/intents`, `POST /api/finance/facilities`
and `POST /api/bnpl/direct-deal` scope the key to the caller (+ invoice for
intents) and replay the first result (`idempotent: true`) instead of
creating twice. Authorize/complete were already idempotent by `paymentId`.

**Deployment health-check.** `node scripts/health-check.mjs [baseUrl]
[--json]` probes health, lane/guard consistency, PQ key publication,
issuer-key publication, `pi.toml` completeness, domain-validation serving
and OpenAPI reachability, exiting non-zero on any failure. Run it after
every deploy on both lanes (secrets are never printed).

A short `PI_SESSION_SECRET`/`PI_RECEIPT_SECRET` or an unreadable issuer key
**stops the process at boot**. The server never starts with a weakened secret.

## Two lanes, one repository

The testnet app and the mainnet app run the same code as two deployments. The
lane is derived once from the Pi transport's own network (which itself reads
`PI_NETWORK`, fixed per deployment exactly as Pi fixes a network per
registered app), so the guard, the config and the transport can never
disagree. What keeps them apart:

- **separate `PI_DATA_DIR`** (or separate Postgres database) per lane;
- **a boot guard**: a process whose receipts name a known other lane refuses to
  start (`REFUSING TO START: ... testnet evidence ...`). Receipts that name no
  lane are left alone; the guard never invents evidence;
- **`/api/config`** publishes `lane`, `lanes` and `laneGuard`, so the UI can
  never hard-code `testnet` on a mainnet deployment;
- **`node scripts/verify-lanes.mjs`** boots both lanes in temp directories and
  checks the guard, including the explicit bypass.

**Recorded production state (2026-12-14):** the mainnet Postgres database
holds 288 receipts naming `testnet` from 2026-12-05 (seeded before the lane
guard existed; only 1 receipt names `mainnet`). Sealed receipts are never
rewritten or deleted to make the guard pass. The mainnet deployment
therefore runs the explicit, published bypass
(`PI_ALLOW_MIXED_LANE=1`, reported as `laneGuard: BYPASSED` in `/api/config`
and the lane rail) until the owner decides the legacy evidence's fate
(archive vs. keep). The testnet deployment is clean and runs `ENFORCED` —
do not set the bypass there. Both deployments publish `PI_TESTNET_URL` /
`PI_MAINNET_URL` so the lane rail links across deliberately.

**Cleanup attempt recorded (2026-12-15):** at the owner's request the 288
phantom receipts were audited first — all 288 are `mode: sandbox` attack-lab
artefacts (`Badge Shield` ×140, `Double charge probe` ×100, `Verification
run — temp` ×40, `Cancel probe` ×8; the single `mainnet`/`live` receipt is
real and stays). All 288 were exported via the public API before any change
(local archive outside the repo, sha256
`7e1d4f6fef4786f194cb59cd2d25be3abdfd4b4deff14c1592918465d495ffe0` for the
JSONL / `5ee6aa9560b1a568bae4e7d6c9494baaba519dfda4e99885581bcab53bbbea07`
for the gzipped copy). The DELETE was then **refused by the database's
append-only trigger** (`coreguard_receipts_append_only`) — sealed evidence
cannot be deleted by bypassing its own protection, and this codebase will
not disable that trigger ad hoc. Nothing was removed (289 rows intact). A
governed purge — maintenance window, trigger suspension, predicate delete,
trigger restore, re-anchor — remains an explicit owner decision; until
then mainnet stays visibly `BYPASSED`.

The guard proves separation of evidence, not of keys: each deployment still
needs its own `PI_API_KEY`, wallet and secrets. The other lane is a link in the
rail (`PI_TESTNET_URL` / `PI_MAINNET_URL`), never a server-to-server probe, so a
visitor is not measured across deployments they did not choose.

## Webhooks

A tenant registers up to 10 endpoints with `POST /api/webhooks` and receives its
signing secret once (it is never listed again). Every delivery is a POST with
`x-coreguard-event`, `x-coreguard-delivery`, `x-coreguard-timestamp` and
`x-coreguard-signature`, where the signature is hex HMAC-SHA256 of
`${timestamp}.${body}` with the tenant secret. Receivers must verify the signature,
reject timestamps outside their window (the server uses 300s), and treat delivery
as at-least-once: the `x-coreguard-delivery` id is the dedupe key.

Failed deliveries are retried up to 5 attempts with backoff (2s, 10s, 60s, 300s)
and then marked `FAILED`; the attempt history is kept on the delivery. A webhook is
a notification, not the transaction: payments and receipts are already stored when
the delivery is queued, so a dead endpoint never loses money or evidence. In the
sandbox lane endpoints may target loopback; a live deployment requires `https` and
refuses private addresses.

## Audit trail

Business events (tenant created, invoice created/retired, intent created, receipt
issued, merchant claimed) are appended to `audit.ndjson` next to the evidence, one
JSON object per line. It is separate from evidence on purpose: receipts are public
proof about payments, audit lines are a merchant's private "who changed what".
`GET /api/audit?tenant=` returns the caller's own tenant trail (owner only); the
file is append-only and safe to ship to a log pipeline. It never contains secrets,
cookies or full uids.

When the line reaches the disk is a deployment choice, because an `fsync` per
event is a synchronous disk wait on the payment path:

| `PI_AUDIT_MODE` | behaviour |
|---|---|
| `batched` (default) | one descriptor per process; lines buffered, written every `PI_AUDIT_FLUSH_MS` (25) or `PI_AUDIT_BATCH` (200) lines, `fsync` on the flush. A SIGKILL can lose the last flush window — audit is observability, evidence is not affected. |
| `sync` | write + `fsync` before the response, the original behaviour, for a deployment that must keep the last line through a hard kill. |

`PI_AUDIT_FSYNC=0` writes without syncing (benchmarks only). Reads flush first and
shutdown flushes, so a normal stop never drops the tail. `/api/health` reports the
active mode and the writer's own cost counters (`audit.stats`), and
`npm run bench:audit` measures the modes on this machine — see
docs/CODE-REVIEW.md for the recorded numbers.

## Evidence retention

Receipts are immutable evidence, so the server never truncates or rewrites
them:

- with `PI_STORE=json` they are appended to `$PI_DATA_DIR/receipts.ndjson`, one
  complete JSON record per line, `fsync`ed before the request returns;
- with `PI_STORE=sqlite` they are rows in the `receipts` table of
  `$PI_DATA_DIR/store.db`, inserted under the leadership lease. `BEFORE
  UPDATE`/`DELETE` triggers abort any direct SQL rewrite;
- with `PI_STORE=postgres` they are rows in the `receipts` table of the shared
  database (Supabase included), committed before the HTTP response is sent. The
  table carries `receipts_append_only_guard`, which raises on UPDATE/DELETE; the
  Supabase migration `20261210000100_coreguard_append_only.sql` installs it for
  the read-model table;
- a restart reads them back; every receipt stays readable at
  `GET /api/receipts/:id`;
- the old bounded `store.json` array was migrated once and removed. There is no
  400-record cap any more;
- the mutable bookkeeping (price book, intents, payments, sessions) stays in
  the state document (one row in SQLite/Postgres), which is still bounded by
  design.

**Backup:** with the JSON backend copy `store.json` and `receipts.ndjson`
together while the server is stopped. With SQLite stop the server and copy
`store.db` (plus `-wal`/`-shm` if present), or use SQLite's online backup API.
With Postgres use `pg_dump` or the provider's backups (Supabase keeps daily
backups on paid plans). A receipt is only verifiable against the issuer key
that sealed it, so back up the key material separately.

**Rotation:** there is no automatic deletion. If an operator rotates evidence,
it is done outside the process (stop, move the file/rows aside, restart). Disk
usage is reported by `GET /api/metrics` (`receipts.evidenceBytes`,
`storage.databaseBytes`) and at startup.

## Storage backends and multi-instance

`PI_STORE=json` (default): one process per data directory, enforced by
`$PI_DATA_DIR/server.lock` (pid). A second server refuses to start instead of
silently overwriting the ledger; a stale lock is reclaimed when its pid is gone.

`PI_STORE=sqlite` (Node 22+): the state, receipts and a lease row live in
`$PI_DATA_DIR/store.db`.

`PI_STORE=postgres`: the same tables live in a Postgres server (Supabase is
hosted Postgres) through the optional `pg` package. Reads are served from an
in-memory snapshot; writes are queued and **flushed before the HTTP response is
sent**, so the client never sees a success before the row is committed. A write
failure answers `503 STORAGE_UNAVAILABLE` and stops the process instead of
serving memory that diverged from the database. The JSON directory is imported
once when the database is empty.

Both shared backends acquire a renewable **leadership lease** before they
listen:

- one instance is active; it renews the lease every TTL/3;
- a second instance exits with `REFUSING TO START` unless `PI_LEASE_WAIT_MS`
  is set, in which case it waits as a warm standby;
- if the leader dies, the standby takes over when the lease expires and reads
  the latest committed state;
- every write is fenced against the lease, so an instance that lost it cannot
  write;
- a graceful stop releases the lease immediately.

This is **active/passive failover**, not horizontal scale-out: the in-memory
rate limiter and the single-writer state model assume one active server.
SQLite is a local-file database: putting it on a network filesystem is only as
safe as that filesystem's locking. Postgres is the multi-host option.

`node:sqlite` is built into Node 22+. The JSON backend still runs on Node 20.
The Postgres backend needs `npm install pg`.

## Production lanes: permanent Postgres, never ephemeral storage (verified 2026-12-20)

Both live deployments run on **permanent, separate Neon Postgres**
databases — never on `/tmp` or any ephemeral file storage. A deploy on
Vercel therefore cannot lose state: redeploys only swap code; the data
lives in Neon and survives every deploy, cold start and instance churn.

| Lane | Vercel project | Neon project | Region | Plan | `PI_STORE` | Receipts (live count) |
| --- | --- | --- | --- | --- | --- | --- |
| Testnet | `coreguard-verify` | (separate project) | — | Free | `postgres` | 11 |
| Mainnet | `coreguard-mainnet` | `coreguard-mainnet` (`patient-star-00711364`) | `aws-eu-central-1` | `free_v3` | `postgres` | 300 |

Evidence checks were run against the live APIs and the Neon/Vercel
control planes on 2026-12-20:

- `GET /api/config` on both lanes reports `storage.backend: "postgres"`,
  `evidenceFormat: "postgres/1"`, optimistic-concurrency multi-instance.
- `vercel env ls production` shows a per-project `PI_DATABASE_URL`
  (Config type) on each project — distinct databases, distinct keys.
- Neon `describe_project` for the mainnet project: `subscription_type:
  "free_v3"`, Postgres 18, created 2026-12-13, still active; the
  mainnet receipt count has only grown since creation (288 archived
  sandbox artefacts at audit + every real receipt since), which is the
  observable proof that nothing resets on deploy.
- Lane isolation is enforced in code (`server/pi-lane.mjs`): each lane
  boots only against its own database identity, and the PQ receipt keys
  differ per lane (published prefixes differ on `/api/config`).

Free-tier bounds are real and documented, not hidden: Neon Free allows
10 branches, 1 GB storage per branch and a monthly compute allowance;
usage is visible in the Neon console (`get_branch_consumption`). When a
lane's usage approaches those bounds, the upgrade path is a Neon paid
plan on the same project (data unchanged) — never a storage migration
under live traffic. The mainnet lane additionally runs the published
`PI_ALLOW_MIXED_LANE=1` bypass until the owner approves the governed
purge of the 288 archived sandbox receipts; that flag changes the boot
guard only, never the storage.

## Supabase and the dashboard

`supabase/migrations/` holds the dashboard read model: merchants, invoices,
payments and receipts with row-level security. A browser session can read the
public price book and its own ledger, and can never write. The verifier writes
with the service role or by running directly on the Supabase database
(`PI_DATABASE_URL`).

When the verifier runs on JSON/SQLite, `node scripts/sync-supabase.mjs` mirrors
the public read model into Supabase. `docs/LOVABLE-DASHBOARD.md` is the
ready-to-build spec for the Lovable frontend.

## Reverse proxy and TLS

- The session cookie is `HttpOnly; SameSite=Strict`, and `Secure` is added when
  the request arrives over TLS or with `X-Forwarded-Proto: https`.
- Every mutating `/api/*` request is checked against `Origin` and
  `Sec-Fetch-Site`. Same-origin is derived from the `Host` header, so a proxy
  must preserve it. If the public origin differs, list it in
  `PI_ALLOWED_ORIGINS`.
- `PI_TRUST_PROXY=1` makes the rate limiter and logs use the first
  `X-Forwarded-For` address. Only enable it behind a proxy that overwrites that
  header; otherwise a caller mints a new IP per request.

## Secrets and rotation

Issuer key providers, in `auto` order: `PI_ISSUER_KEY` / `PI_ISSUER_KEY_FILE`,
then an external command (`PI_KMS_COMMAND`), then the persisted sandbox key.
With `PI_KMS_PROVIDER=command` the private key never enters this process: the
server sends the bytes to sign on the command's stdin and reads a 64-byte
signature from stdout. That is the integration point for an HSM CLI, a cloud
KMS CLI or a PKCS#11 helper. The command runs without a shell, with a timeout,
and the provider is self-checked at boot: a signer that does not match its
public key stops the process.

Example with a local HSM-style helper:

```bash
export PI_KMS_PROVIDER=command
export PI_KMS_COMMAND=/usr/local/bin/my-hsm-sign
export PI_KMS_ARGS='["--key","payments-issuer"]'
export PI_KMS_PUBLIC_KEY=<raw 32-byte hex, SPKI base64 or PEM>
```

Session and receipt secrets come from `PI_SESSION_SECRET` /
`PI_RECEIPT_SECRET` when set.

To rotate:

1. Generate new material (for example
   `node -e "console.log(require('crypto').generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64'))"`).
2. Write it to the secret store that feeds the environment, the mounted file
   or the KMS.
3. Set `PI_ISSUER_PUBLIC_KEYS` to the previous public key(s), then restart. The
   server keeps verifying old receipts while signing new ones with the current
   key; `/api/issuer-key` publishes both.
4. Rotating `PI_SESSION_SECRET` invalidates every session; rotating
   `PI_RECEIPT_SECRET` only affects the internal HMAC seal, not the Ed25519
   signature.

Never paste a secret into the chat, a ticket, a log or a screenshot.

## Observability

- **Logs:** one JSON object per line on stdout (warnings and errors on stderr):
  `{"ts","level","event","requestId",...}`. Bodies, cookies, payment ids and
  secrets are never logged.
- **Request ids:** every response carries `X-Request-Id`; a caller-supplied id
  is echoed, so a client report can be joined to a log line.
- **Metrics:** `GET /api/metrics` returns request counters by method/status
  class, average duration, receipt totals by verdict, evidence bytes, rate
  bucket count and memory. Aggregate only, no payment data.
- **Health:** `GET /api/health` returns mode, network, uptime, version,
  evidence count and PIAR/1 state. It is exempt from rate limiting so a load
  balancer can always poll it.

## Failure modes worth knowing

| symptom | cause | action |
| --- | --- | --- |
| `REFUSING TO START: ... is held by pid ...` | another server owns the JSON directory | stop it or use another `PI_DATA_DIR` |
| `REFUSING TO START: the leadership lease is held by ...` | another SQLite instance is active | stop it, set `PI_LEASE_WAIT_MS` to wait, or use another `PI_DATA_DIR` |
| `REFUSING TO CONTINUE: the leadership lease was lost` | this instance could not renew the lease | check the database and the other instance; restart |
| `REFUSING TO START: PI_SESSION_SECRET must be ...` | short secret | use at least 32 characters |
| `REFUSING TO START: KMS command ...` | the HSM/KMS command failed or returned a bad signature | fix the command or its public key |
| `429 RATE_LIMITED` | fixed-window budget exhausted | wait for `Retry-After` or tune `PI_RATE_LIMITS` |
| `403 CSRF_ORIGIN` / `CSRF_SITE` | browser request from another origin | use the app's own origin or allowlist it |
| `UNKNOWN` verdict | platform did not confirm | check the platform, never treat as success |
| `422 ORIGINATION_PAUSED` (`pausedBy: ORACLE_VOLATILITY`) | oracle breaker CRITICAL: price stddev/drawdown/venue dispersion past threshold | wait for the rolling window to calm; settlements of existing tranches are unaffected |
| Resume returns `reconciliation.state: UNKNOWN` | interrupted payment could not be authoritatively re-read yet | keep the payment pending — never deliver against it; the sweeper reconciles server-side and a later resume replays or settles idempotently |
| `POST /api/payments/authorize` 404 "intent not found" repeating every ~10s while the wallet counts down | serverless cross-instance staleness: intent created on instance A, authorize routed to instance B whose cached snapshot predates it (the snapshot otherwise reloads only on its own CAS conflict) | fixed by `refreshPgState` + `ensureFreshState` (TTL-deduped, forced re-lookup on miss) in authorize/complete/resume/cancel, direct-deal accept, grace-bridge and the sweeper; check `refreshPgState` coverage when adding new cross-instance routes |
