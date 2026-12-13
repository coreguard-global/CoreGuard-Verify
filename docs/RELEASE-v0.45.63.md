# v0.45.63 — full official Pi guides audit applied (SDK on charity/demo, notify scope everywhere, audit doc)

The owner pasted the complete official Pi developer guide set
(Getting Started → Common Mistakes → Pi Sign-in → SDK/Platform
references). Audited line-by-line against the codebase
(`docs/OFFICIAL-GUIDES-AUDIT.md`):

**Already compliant (verified in code):** SDK script + `Pi.init`
2.0 before calls with mode-derived sandbox flag; accessToken only
from the `authenticate()` return (no undocumented reads); server
`/me` verification fail-closed (sandbox tokens rejected live);
Server API Key server-side only (Bearer/Key never mixed);
approve/complete handshake with real paymentId+txid; callback
paths matching real routes; `onIncompletePaymentFound` resume
(idempotent, payment-bound authorization for the no-token
callback per the guide's own note); delivery only after server
completion + Horizon read-back; ~10s-retry idempotency;
concurrent-payment expiry handling; rewarded-ad
`mediator_ack_status === "granted"` server check; subscription
v1 limits (180-day approvals, periodsFor fitting) in planning.

**Gaps fixed this release:**

- Charity + Demo shells were **missing the SDK script tag**
  (Mistake #1) — added; both now load `sdk.minepi.com` before
  their entries.
- `in_app_notifications` scope is now requested on **all**
  sign-in paths that lead to installment surfaces (Charity,
  Circle, Demo, Merchant, Store, Admin — previously App/Sanad
  only), so consent recorded once applies everywhere.

Verification: `verify` 666/666 (+1 audit guard) · `check:p5`
274/274 · `smoke` 156/156 · `check:llms` current. Remaining
owner-gated items are stated in the audit doc (production app +
KYC for listing; merchant secret seed for server-side
subscription `process` scheduling) — nothing code-side is left
unaddressed from the guide set.
