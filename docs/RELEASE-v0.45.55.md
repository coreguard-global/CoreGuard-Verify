# v0.45.55 — Pi username always visible in header; silent session renewal; full Sanad guide

## Your Pi username, always visible

Once signed in through the official Pi SDK (`Pi.authenticate`),
your Pi username stays pinned in the header as a chip (official Pi
mark + exact username, truncated gracefully on small screens) on
every page. It reads `/api/me` on load, resyncs when the window
regains focus, and updates the moment any sign-in completes in-app
(`cg-auth-changed` event dispatched from `signInWithPi`) — and
disappears on sign-out. The owner Admin-tab detection now also
normalizes the sandbox prefix correctly.

## Silent session renewal (never signed out while active)

Sessions were a fixed 8-hour cookie: an active Pioneer was logged
out mid-use when the clock ran out. Now the session **slides**:
authenticated API traffic silently re-issues the cookie with a
fresh 8-hour TTL (throttled: at most once per 30 minutes per
token, same `HttpOnly` + SameSite policy as login). Logout happens
only on explicit sign-out (or 8 hours of total inactivity) —
refreshing or continuing to use the app never drops the session,
and renewal failures can never break the request they ride on.

## Sanad page fully explained (EN + full AR)

A new "What is a sanad?" guide section at the top of the Sanad
page, in plain words:

- one-paragraph definition (documented promise, proof not
  enforcement),
- step-by-step: write → accept with verified Pi sign-in → repay
  tranche by tranche with sealed receipts → closes for good,
- what it protects (portable trust passport, credit limits,
  optional 20% collateral/guarantor for larger promises) and the
  honest bound (CoreGuard never lends/holds/collects/guarantees;
  evasion is made expensive and visible, never promised away),
- both sides' view (lender receivables vs borrower installments,
  free early payment) and why a sanad beats a bare transfer.

All new strings fully translated (extraction check: zero
missing). CSS compacted to stay inside the p5 stylesheet budget
(36.0KB/36KB) with no visual change.

## Verification

- `npm run verify` — **659/659** (+1: header chip + auth resync +
  silent renewal wiring + guide presence)
- `npm run check:p5` — **274/274** · `npm run smoke` — **156/156**
- `npm run verify:assurance` — **97/97**

## Not claimed

Sliding renewal extends an *existing verified* session only; it
never creates trust — identity still comes solely from the Pi SDK
token verified server-side at sign-in. A stolen cookie within its
window behaves like any bearer session; sign-out revokes instantly
(cookie cleared). `VERIFIED != SAFE`.
