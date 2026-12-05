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
| `PI_APP_WALLET` | demo address | the wallet that receives payments; must be a valid Pi address |
| `PI_MERCHANT_UID` | *(unset)* | pins the store owner |
| `PI_MERCHANT_CLAIM` | on in sandbox | `off` disables the first-come demo claim |
| `PI_ALLOWED_ORIGINS` | *(empty)* | extra comma-separated origins trusted for mutating browser requests |
| `PI_TRUST_PROXY` | `0` | `1` only when a proxy you control sets `X-Forwarded-For` |
| `PI_RATE_LIMITS` | built-in | JSON overrides, e.g. `{"money":{"ip":120,"session":30}}` |
| `PI_SESSION_SECRET` | generated | HMAC key for the session cookie, at least 32 chars |
| `PI_RECEIPT_SECRET` | generated | HMAC key for the internal receipt seal, at least 32 chars |
| `PI_ISSUER_KEY` | generated | Ed25519 issuer private key (base64 PKCS#8 DER or PEM) |
| `PI_ISSUER_KEY_FILE` | *(unset)* | path to the same key material |
| `PI_PIAR1` | `0` | `1` enables the PIAR/1 pre-payment authorization bridge |
| `PI_LOCK` | `1` | `0` disables the single-writer lock (not recommended) |
| `PI_LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `PI_LOG_REQUESTS` | `1` | `0` stops per-request log lines |
| `PI_PINET_SUBDOMAIN` | *(unset)* | PiNet subdomain, published at `/api/pinet` |
| `PI_APP_DOMAIN` | *(unset)* | verified app domain |
| `PI_VALIDATION_KEY` | *(unset)* | served byte-for-byte at `/validation-key.txt` |

A short `PI_SESSION_SECRET`/`PI_RECEIPT_SECRET` or an unreadable issuer key
**stops the process at boot**. The server never starts with a weakened secret.

## Evidence retention

Receipts are immutable evidence, so the server never truncates or rewrites
them:

- they are appended to `$PI_DATA_DIR/receipts.ndjson`, one complete JSON record
  per line, `fsync`ed before the request returns;
- a restart reads the whole file back; every receipt stays readable at
  `GET /api/receipts/:id`;
- the old bounded `store.json` array was migrated once and removed. There is no
  400-record cap any more;
- the mutable bookkeeping (price book, intents, payments, sessions) stays in
  `store.json`, which is still bounded by design.

**Backup:** copy `store.json` and `receipts.ndjson` together while the server is
stopped, or snapshot the directory. A receipt is only verifiable against the
issuer key that sealed it, so back up the key material separately.

**Rotation:** there is no automatic deletion. If an operator rotates evidence,
it is done outside the process (stop, move the file aside, restart). A new file
starts empty but nothing is lost. Disk usage is reported by
`GET /api/metrics` (`receipts.evidenceBytes`) and at startup.

## Single-writer lock

`$PI_DATA_DIR/server.lock` holds the owning pid. A second server on the same
directory refuses to start with a non-zero exit instead of silently
overwriting the ledger. A lock left by a crash is reclaimed when its pid is
gone; `PI_LOCK=0` bypasses the guard.

This is a local lock, not a distributed one. **Multi-instance deployments are
not supported** with the file store: they would need a shared database or a
real distributed lock, and the in-memory rate limiter would also be per
instance. Run one server per data directory.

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

Preferred order for the issuer key: `PI_ISSUER_KEY` / `PI_ISSUER_KEY_FILE`,
then the persisted sandbox key. Session and receipt secrets come from
`PI_SESSION_SECRET` / `PI_RECEIPT_SECRET` when set.

To rotate:

1. Generate new material (for example
   `node -e "console.log(require('crypto').generateKeyPairSync('ed25519').privateKey.export({format:'der',type:'pkcs8'}).toString('base64'))"`).
2. Write it to the secret store that feeds the environment or mounted file.
3. Restart. Old receipts remain verifiable with the old public key; publish
   both keys during the overlap if third parties pin them.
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
| `REFUSING TO START: ... is held by pid ...` | another server owns the directory | stop it or use another `PI_DATA_DIR` |
| `REFUSING TO START: PI_SESSION_SECRET must be ...` | short secret | use at least 32 characters |
| `429 RATE_LIMITED` | fixed-window budget exhausted | wait for `Retry-After` or tune `PI_RATE_LIMITS` |
| `403 CSRF_ORIGIN` / `CSRF_SITE` | browser request from another origin | use the app's own origin or allowlist it |
| `UNKNOWN` verdict | platform did not confirm | check the platform, never treat as success |
