# v0.45.45 — Developers Console listing copy canonicalized in-repo (BNPL flagship)

`docs/DEVELOPERS-LISTING.md` now holds the paste-verbatim Pi
Developers Console fields for the registered app so the console,
Brainstorm, and repo never drift:

- **App Name** `CoreGuard Verify` (16/80) — unchanged, matching
  Brainstorm Idea 1 (required when listed there).
- **Subtitle** (≤30): recommends `Buy Now, Pay Later — in Pi  `
  (or the 23-char variant) over the verification-era
  `Verify before you settle`, since BNPL is now the flagship
  product surface.
- **Description** (≤140): records both Brainstorm summaries
  verbatim (Idea 1 at 135/140; Idea 2 BNPL at 136/140) and
  recommends the unified console line (137/140):
  `Buy Now, Pay Later in Pi only: collar installments, dual-rail
  settlement, sealed receipts. Testnet:
  coreguard-verify.vercel.app/bnpl.html`.
- **Network/visibility**: `testnet` / `public` — with the standing
  rule stated (network cannot be switched in place; mainnet means
  a new Production app), plus both Brainstorm project links and
  category/language guidance for the future Production listing.

Docs-only change; no behavior or counts change. The console edit
itself is the owner's action in the Developers Portal; this doc is
the single source to paste from.
