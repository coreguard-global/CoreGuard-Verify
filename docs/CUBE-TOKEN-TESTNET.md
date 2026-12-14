# Cube Energy (CUBE) — Pi Testnet token rehearsal & wallet listing

Built 2026-12-14 following the official guide the owner linked:
`https://github.com/pi-apps/pi-platform-docs/blob/master/tokens.md`.

## What this is — and is not

- **Is:** a real classic asset `CUBE` issued on **Pi Testnet** by two fresh
  owner wallets, with home-domain + `pi.toml` wallet listing, exactly per
  the official Tokens guide. It proves the full issuance/listing mechanics
  end-to-end (trustline → mint → home domain → Pi Wallet scan) and doubles
  as the rehearsal for allocations and the liquidity pool.
- **Is not:** the official mainnet CUBE. Mainnet issuance remains gated on
  the **Pi Launchpad** process + approval, per
  `docs/CUBE-ENERGY-ROADMAP-2027.md` (fixed cap 200,100,000, no pre-sale,
  proceeds seed liquidity). The testnet asset **has no value**, confers no
  allocation/price/listing promise, and minting it here creates no mainnet
  rights. `VERIFIED ≠ SAFE`.
- Supply on testnet mirrors the planned cap (`200100000`) so allocation/LP
  rehearsal uses production-shaped numbers. Testnet resets periodically;
  that is fine for a rehearsal.

## Recorded wallets (2026-12-14, public addresses only)

Created by the owner in Pi Wallet on Pi Testnet (100 Test-Pi faucet each,
verified on-chain via Horizon account lookup):

- **Issuer** (first created, 16:24): `GBTI2XKSSM7HBEWQZKMRMPJANOTAT6KZNVL6UJMYVFGEQZT3HXP2PPMS`
- **Distributor** (second created, 16:25): `GDFR7KRCYJ6KOTMMIHAAT23JRW3BYZ4DQ6ANTXIQM6JFB3PIPUMPOY7O`

Roles follow creation order (first = Issuer, second = Distributor). Only
public `G...` addresses are recorded anywhere; secret seeds are supplied
exclusively through env at signing time and are never stored in this repo.

## Mint record (2026-12-14, Pi Testnet — executed and Horizon-verified)

Signing ran env-only via the session secret card; the script's preflight
refused to proceed until each supplied secret derived to its recorded
wallet address above. On-chain transactions (Pi Testnet):

| Step | Ledger | Transaction |
|---|---|---|
| Issuer home domain set (`coreguard-verify.vercel.app`) | 28216233 | `b28dba98d9bcbde49bde29a74ec99086e6064f8f247012a63ef4dd5fd4a42f25` |
| Distributor trustline created | 28216235 | `271d7402446c0fd5319504fae3ca0e7da93e79dde6537116294b207580586619` |
| Minted 200,100,000 CUBE to distributor | 28216237 | `2b9c57a2257dfc2d2364e843242fe5c3349d29c9b720b464927e24dfa9131ccc` |
| Issuer locked (master weight + thresholds → 0) | 28216240 | `0aba2b47ab9b8e6667aa9bbe2204013856003505cbf7cbf47773f2af583fb5a1` |

Post-mint Horizon state (independently re-queried): asset
`CUBE:GBTI2…PPMS` with toml href
`https://coreguard-verify.vercel.app/.well-known/pi.toml`, distributor
balance exactly `200100000.0000000` CUBE (1 authorized account, no auth
required/revocable/clawback flags), issuer `home_domain` set and signer
weight 0 with all thresholds 0 — the issuing account can never sign again,
so the capped rehearsal supply can never be inflated from it. Pi Wallet
listing appears after the Pi Server scan picks up the toml href; testnet
asset, no value, no mainnet rights (Launchpad gate unchanged).

Note on secret material format: the script accepts either a Stellar
secret seed (`S...`) or a 24-word Pi Wallet passphrase (BIP39 + SLIP-0010
derivation), and in both cases hard-refuses unless the derived public key
equals the recorded wallet for that slot. In the executed run, the
`S...` secret seeds matched directly.

## Owner steps in Pi Wallet (the only manual gate)

Secrets never travel through chat. The owner action is wallet creation only:

1. In Pi Wallet, create **two new wallets**: one to be the **Issuer**, one
   to be the **Distributor**. Give them clear names in the wallet UI.
2. Switch each wallet to **Pi Testnet** (network dropdown in Pi Wallet) and
   activate them; top up with Test Pi from the faucet if the balance is low
   (fees only).
3. Send only the two **public** addresses (`G...`) here in chat — public
   addresses are safe to share and are what `pi.toml` needs. The 24-word
   passphrase / secret seeds stay in Pi Wallet settings on the owner side.
4. From wallet settings, each secret seed is later provided either by the
   owner running the script locally, or through the session's private
   secret card (env-only, never printed) — never pasted in chat, git, or logs.

## Execution (agent/script side, after public addresses arrive)

Tool: `scripts/cube-token.mjs` (hardcoded Pi Testnet Horizon + passphrase;
mainnet is impossible in this script by construction).

1. `addresses` — derives and prints both public addresses plus the ready
   `pi.toml` block; the real issuer is then written into
   `web/public/.well-known/pi.toml`, site rebuilt and redeployed so
   `https://coreguard-verify.vercel.app/.well-known/pi.toml` serves it as
   `text/plain` (server route + Vercel rewrite wired for this).
2. `homedomain` — issuer `setOptions` homeDomain =
   `coreguard-verify.vercel.app` (Pi Server then resolves the toml href).
3. `trustline` — distributor establishes the first CUBE trustline
   (the token now exists on-chain; supply still zero).
4. `mint` — issuer pays exactly `200100000` CUBE to the distributor. The
   script refuses a second mint if a balance already exists.
5. `verify` — public check: Horizon asset record (toml href non-empty),
   distributor balance, issuer `home_domain` field:
   `https://api.testnet.minepi.com/assets?asset_code=CUBE&asset_issuer=<ISSUER_G>`
6. `lock` (optional, last, `CONFIRM_LOCK=YES`) — issuer master weight +
   thresholds to 0: the issuing account can never sign again, so the
   capped supply can never be inflated from it (guide's "lock the issuing
   account" best practice). Irreversible on that account; testnet resets
   make it safe to rehearse.

After the Pi Server scan picks up the toml href, CUBE appears in the
**Pi Wallet (testnet)** for wallets that add the trustline. Distribution
rehearsal then has the guide's two paths: direct payments from the
distributor to recipient wallets that created a CUBE trustline, and/or a
Test-Pi/CUBE liquidity pool created from the Pi Wallet Tokens page
(owner taps; amounts are test-only).

## Allocation rehearsal mapping (mirrors the roadmap buckets)

| Roadmap bucket | Amount | Testnet rehearsal holder |
|---|---|---|
| Early merchants, malls & apps | 50,000,000 | distributor → merchant bucket wallets as they onboard |
| Launch liquidity pool | 40,000,000 | distributor → LP in Pi Wallet (rehearsal pool) |
| Customer rewards & cashback | 30,000,000 | distributor → rewards bucket wallet |
| Reserve & financing collateral | 30,000,000 | distributor → reserve bucket wallet |
| Team (vesting) | 30,000,000 | distributor → team vesting wallet |
| Ecosystem & partnerships | 20,100,000 | distributor → ecosystem bucket wallet |

Bucket wallets are created the same way (fresh Pi Wallet wallets, testnet
activated, trustline before receiving). No bucket is funded until its
wallet exists; the distributor holding the full rehearsal supply meanwhile
is the documented interim state, not a hidden allocation.

## Claim boundaries

- Never call the testnet asset "listed CUBE" without the word testnet, and
  never attach value, price, returns, or a conversion promise to it.
- CG Points remain an internal ledger, not a token, with no promised
  conversion (see `server/merchant-settlement.mjs`).
- Mainnet CUBE copy stays exactly as published in
  `docs/CUBE-ENERGY-ROADMAP-2027.md`: Launchpad-gated, capped at
  200,100,000, exclusively on Pi.
