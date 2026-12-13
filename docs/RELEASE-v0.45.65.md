# v0.45.65 — parallel mainnet track prepared (same repo, separate env/data/domain; testnet untouched)

The owner created the **Production (mainnet)** app in the Portal
(`CoreGuard Verify`, network **mainnet**, Paired Testnet App
`6b171644ec71efe3b5848c1a`). Both apps now run in parallel from
this one repository — the testnet deployment (domain, services
588/590, data, keys) is completely untouched.

What the codebase already guarantees, now documented and guarded:

- **Mode/network are env-derived**: `PI_API_KEY` presence selects
  live vs sandbox (`server/pi.mjs`); `PI_NETWORK` selects
  testnet/mainnet; the SDK's `initForMode` derives `sandbox:false`
  automatically in live mode (never hardcode it the other way).
- **Sessions are lane-bound**: session payloads carry the mode
  (`payload.m !== pi.mode` rejects cross-lane cookies), so a
  testnet cookie can never authenticate against mainnet.
- **Separate everything else by deployment**: `.env.mainnet.example`
  enumerates exactly what differs (mainnet API key, OAuth client
  id, validation key, pinet subdomain, app domain, and a separate
  data dir/database) — the mainnet domain must differ from the
  testnet-verified one (portal rule), and `.env.mainnet` /
  `.env.testnet` are gitignored.
- `docs/PI-ONBOARDING.md` records the paired-app state and the
  remaining owner-gated mainnet steps (deploy to the new domain,
  verify ownership, app-wallet/multisig approvals in the Portal,
  real U2A payment in Pi Browser, then the `/listing` form with
  category Finance + EN/AR). Testnet keeps iterating as the
  development track and promotes to mainnet by redeploying the
  same build with the mainnet env.

Verification: `verify` 667/667 (+1 parallel-mainnet guard) ·
`check:p5` 274/274 · `smoke` 156/156 · `check:llms` current.
Config/docs only — zero behavior change to the running testnet app.
