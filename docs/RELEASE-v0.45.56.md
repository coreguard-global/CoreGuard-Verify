# v0.45.56 — sign-in gate freeze, second cause fixed: OAuth button always visible + silent 409 retries

Follow-up to v0.45.50 from the owner's live screenshots (gate
closed with ✕, page sign-in then hung with "state conflict —
retry the request"). Two more root causes, both fixed:

1. **OAuth fallback raced the config.** The gate renders as soon as
   boot finishes, but `oauthClientId` arrives via `/api/config` —
   when the boot path won the race, the gate showed *without* the
   "Sign in with Pi (browser)" button, recreating the trap the
   previous fix removed. The app page now loads its config
   eagerly on mount (independent of the boot sequence), so the
   fallback button is present from the first gate render whenever
   the server offers OAuth.
2. **Active-active write races surfaced as errors.** Production
   runs two instances over one Postgres state; when both write at
   once, the revision CAS rejects the loser with
   `409 STATE_CONFLICT` — visible as the toast in the screenshot
   and fatal to the sign-in click it rode on. Now:
   - server: `pgSaveWithRetry` retries the CAS write up to 3 times
     (the conflict path already reloads the freshest document +
     revision, so the retry lands invisibly);
   - client: `api()` transparently retries any `409` up to 3 times
     with backoff before surfacing an error.
   The user-visible result: sign-in continues; the conflict is an
   internal retry, not a dead end.

Verification: `verify` 659/659 (gate guard now also requires the
409 client retry + server CAS retry) · `check:p5` 274/274 ·
`smoke` 156/156 · `verify:postgres` 36/36 (active-active store
exercised). Combined with v0.45.50 (30s SDK timeout, dismiss ✕),
the gate cannot freeze: bounded wait, visible fallback, visible
exit, invisible write retries.
