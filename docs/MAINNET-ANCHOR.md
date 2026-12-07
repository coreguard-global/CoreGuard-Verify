# Mainnet anchor — prepared, deliberately not posted

## What exists today (testnet/sandbox)

- Every settled receipt enters the append-only evidence log
  (`receipts.ndjson`).
- `GET /api/anchor?date=YYYY-MM-DD` folds the day's receipts into one
  signed Merkle root and returns the leaves with it.
- `POST /api/anchor/verify` recomputes root + digest and checks the
  issuer signature against pinned/rotated keys.
- `POST /api/anchor/publish` (store owner session) pushes the anchor to
  an independent witness (`PI_ANCHOR_WITNESS_URL`, `server/witness.mjs`),
  which re-verifies before storing. That witness copy is anchored
  **today**, off Pi entirely.

## The prepared bundle

```sh
node scripts/mainnet-anchor.mjs --fetch http://127.0.0.1:3000 --out anchor-2026-12-07.json
# or from a saved response:
node scripts/mainnet-anchor.mjs --input anchor.json --out anchor-2026-12-07.json
```

Output: `{ kind: "COREGUARD_MAINNET_ANCHOR_BUNDLE", anchor: { date, root,
count, leafCount }, mainnet: { status: "PREPARED_NOT_POSTED", network:
"pi-mainnet", rootToPost, txid: null, nextSteps } }`. The script refuses
malformed anchors (bad date/root/count) instead of bundling them.

## At Pi mainnet opening (owner steps, not code)

1. Confirm this app is approved for mainnet and the owner wallet exists
   in Pi Browser (Developer Portal steps in `docs/SUBMISSION.md`).
2. Re-check current Pi limits for the posting vehicle you choose
   (e.g. an A2U payment memo's length/amount rules at that time — do not
   assume today's testnet memo limits carry over).
3. Post `rootToPost` (the 64-hex daily root) to Pi mainnet from the owner
   wallet using that vehicle.
4. Record the mainnet txid back into the bundle (`mainnet.txid`) and
   store the bundle with the day's evidence; publish the same root to
   the independent witness as today, so the anchor exists in two places.
5. Re-run the bundle for the mainnet day itself — a testnet root is
   evidence about testnet receipts and must never be relabelled.

Until step 3 happens, every bundle says `PREPARED_NOT_POSTED` and
`txid: null`. That is the honest state: prepared, not posted — Pi
mainnet opening is Pi's decision, and claiming otherwise would be the
kind of unverifiable claim this product exists to refuse.
