# v0.45.59 — official Pi in-app installment notifications (14h before + at settlement, both parties)

Installment alerts now ride Pi's **official Notification Center**
(the bell screen in the owner's screenshots) via the Platform API
`POST /v2/in_app_notifications/notify` (Server API Key) — verified
against the official reference (256/request, 48/user/day,
best-effort per-user delivery; requires the
`in_app_notifications` scope).

What shipped:

- **Schedule per pending tranche, both directions**
  (`server/pi-notifications.mjs`): DUE_SOON at due−14h (UTC-exact
  instant; rendered in the viewer's local time) for buyer *and*
  seller/lender, then SETTLED at pull time with the **exact**
  deducted/received Pi figure and fee itemization (0 early fee;
  agreed plan fee already in terms). Due-soon amounts are honest
  ranges inside the collar; settled amounts are exact.
- **Pulls execute at the due instant** against the interim
  subscription allowance (previous release), so the settled
  notice reflects the pull-time collar price — no stale estimates
  presented as final.
- **One-tap consent in-app** ("Enable installment alerts" card on
  the Sanad page, EN + full AR): records consent server-side
  (`POST /api/bnpl/notifications/opt-in`, revocable); the main
  sign-in paths (App + Sanad) now request the official
  `in_app_notifications` scope alongside username/payments/
  wallet_address.
- **Honest delivery states**: with a live Server API Key +
  consent, dispatch calls the official endpoint and records
  SENT/NOT_DELIVERED per Pi's response; in sandbox (or without
  consent) entries record as SIMULATED with the exact would-be
  payload — never faked as delivered.
- `GET /api/bnpl/notifications/mine` exposes consent + the full
  upcoming schedule (all of the user's plans, facilities and
  sanads, both directions). OpenAPI documented; docs section in
  `docs/PI-BNPL.md`.

Verification: `verify` 662/662 (+1: consent round-trip, 14h-lead
schedule exactness, honest SIMULATED dispatch) · `check:p5`
274/274 · `smoke` 156/156 · `verify:postgres` 36/36 · `check:llms`
current. Live sending activates automatically when the production
Server API Key is configured (testnet app key) and the Pioneer has
granted the scope — Pi's per-user opt-out settings always win, by
design.
