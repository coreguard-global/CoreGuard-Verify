# v0.45.29 — Pi BNPL escrow contract (Rust/Soroban), PiRC3 + SmartContracts proposals, brainstorm pack

The installment system gets its on-chain rail and its standards-track
paperwork — built to the same collar math already running in production,
and submitted where Pi's own standards live.

## Smart contract (`contracts/pi-bnpl-escrow/`)

A complete Soroban contract in the idioms of PiNetwork's subscription
contract (allowance pre-approval with bucketed expiration, keeper
`process`, drift-free scheduling, per-plan failure isolation, TTL
management, typed events):

- `open_plan` — validates parties/amounts/band, approves maximum Pi
  exposure (all tranches at the band floor), pulls tranche one at the
  reference price to the merchant.
- `process_plan` / `process_plans` — settles due tranches at the clamped
  effective price: merchant floored at `(1−band)` of value via reserve
  draw (bounded by reserve balance + allowance), moon surpluses to the
  reserve, residual exposure reported in the outcome — never hidden.
- Evidenced default past grace, buyer cancel with on-record event,
  oracle-gated pricing mode, admin-rotated reserve.
- **8/8 unit tests pass** (origination/allowance, in-band, pre-due no-op,
  crash top-up, moon surplus, grace→default, cancel, batch isolation);
  WASM release builds at 38,420 bytes. Toolchain: Rust 1.89 + the
  upstream-pinned dependency lock (soroban-sdk 22.0.x), documented in the
  crate README including the honest trust bounds (price input, allowance
  revocation detectability, reserve limits).

## Standards-track contributions (external, in review)

- **PiRC3: BNPL Escrow Contract API** — PR to PiNetwork/PiRC adding the
  numbered proposal (introduction, overview, data types, error codes,
  lifecycle, settlement collar, query/admin) beside PiRC1/PiRC2.
- **Reference contract PR** — the same contract proposed for
  `contracts/pi-bnpl-escrow/` in PiNetwork/SmartContracts, workspace-
  adapted and test-run there (8/8).
- **PiOS listing update** — comment on our existing listing PR with the
  BNPL surface, demo links, and the two companion proposals.
- **Commerce integration proposal** — issue on pi-apps/shop-online with
  the two-line widget integration.

## Brainstorm pack

`docs/BRAINSTORM.md` holds both ideas submission-ready: the posted
CoreGuard Verify project (link preserved) and the BNPL idea
("Buy Now, Pay Later for Pi") with full English text and Arabic summary,
ready to post at brainstorm.pinet.com — the project link gets added to
the repo once posted.

## Verification

- `npm run verify` — **612/612** checks (+2: contract surface, brainstorm pack).
- Rust: `cargo test` 8/8 in the standalone crate **and** in the upstream
  workspace layout; WASM release build verified.
- `npm run check:p5` — **94/94** · `npm run smoke` — **134/134** (unchanged).

## What this release does not claim

The contract is **not deployed** on Pi mainnet/testnet yet — deployment
needs the reference-price authority and reserve funding decisions with
the core team/lending partner. Interim structuring rides the existing Pi
Subscription rail (documented in `docs/PI-BNPL.md`). No guarantee against
systemic collapse; residual exposure stays reported, by design.
