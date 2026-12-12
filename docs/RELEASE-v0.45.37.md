# v0.45.37 — term limits to 36 months per tenant/mall, term-length fee uplift, partner ack

## Governed installment terms (up to 3 years)

Settlement profiles now carry `maxTermMonths` (1–36, system hard max
36):

- **Tenant choice**: each merchant inside a mall/app sets its own
  ceiling (default 12 when unset — preserving the previous facility
  clamp); a tenant may raise it to 36 for 36 monthly installments.
- **Mall ceiling wins**: a mall-default profile's `maxTermMonths` caps
  every tenant in that mall — a tenant choosing 36 under a 6-month
  mall ceiling is limited to 6. One mall policy, any number of
  independently-choosing tenants underneath it.
- **Explicit refusal, never silent clamping**: quotes and facilities
  beyond the effective limit return `422 TERM_EXCEEDS_PROFILE_MAX`
  with the governing maximum and profile source.
- Facilities genuinely originate 36 monthly tranches under a
  36-month profile (the old fixed 12-tranche clamp now applies only
  to unprofiled legacy creations).

## Longer terms pay more (both rails)

Beyond 12 months, fees rise **+25 bps per additional year** (cap
+75): a 36-month platform-funded plan carries a 300 bps merchant
discount (on $40: $1.20 fee → $0.36 reserve / $0.84 platform net);
merchant-funded engine fees uplift identically. Term length is thus
the most profitable per dollar for platform and direct-financier
merchant alike, while the buyer's collar caps stay unchanged.

## Licensed-partner acknowledgement endpoint

Non-Pi instructions now carry an operational `executionStatus`
(`INTERNAL_PI_LEG` for Pi payout; `AWAITING_PARTNER_EXECUTION`
otherwise — outside the sealed digest core, so acks never disturb
instruction integrity). Profiles are issued a `settlementAckSecret`
at registration (returned only to the profile owner, who shares it
with their licensed settlement partner); the partner confirms
execution via `POST /api/partners/settlement-instruction/ack`
(timing-safe secret check; 401 wrong secret, 404 unknown instruction),
recording `PARTNER_ACKNOWLEDGED` + ack reference on the frozen
instruction. CoreGuard still never holds non-Pi funds — the ack is
evidence about an off-platform execution, recorded against the
sealed instruction.

## Verification

- `npm run verify` — **644/644** (+6: 36-month profile, 36-month quote
  with +50 bps uplift math, 36-tranche facility origination,
  over-default-term 422, mall-ceiling override 422, secret-gated ack
  401/404/200)
- `npm run check:p5` — **274/274** · `npm run smoke` — **156/156**
- `npm run verify:assurance` — **97/97** ·
  `npm run verify:postgres` — **36/36**

## What this release does not claim

Term ceilings govern CoreGuard plans; a merchant's own off-platform
credit terms remain its own. The ack records a partner's claim of
execution — CoreGuard does not observe the partner's rails, and
`VERIFIED != SAFE` still applies. CUBE token/NFT windows and Pi
core-team deployment gates are unchanged from v0.45.35/36.
