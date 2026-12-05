# Demo Script — 3 minutes, no cuts that hide a failure

**Rule for the whole recording:** the app must be able to fail on camera. If a scenario returns
`UNKNOWN`, say `UNKNOWN` and show the receipt. That honesty is the product; hiding it would remove
the only reason it exists.

Target length **2:50–3:00**. Judge submissions are cut at three minutes.

## Pre-flight (5 minutes before recording)

```bash
# 1. clean, predictable state
rm -f .data/store.json
npm start                      # terminal 1

# 2. claim the store as the merchant handle (sandbox demo only — see README → Store ownership),
#    then settle the 1 Pi badge invoice so the ledger is not empty. inv_checkout_50 (50 Pi) stays
#    open on purpose: it is the invoice the camera payment uses, and paying it turns the badge on.
node --input-type=module -e '
const base = "http://127.0.0.1:3000";
const signIn = async (handle) => {
  const r = await fetch(base + "/api/session", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ accessToken: `sandbox.${handle}` }) });
  return r.headers.get("set-cookie").split(";")[0];
};
const post = (path, cookie, body) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) }).then((r) => r.json());
const merchant = await signIn("merchant");
console.log("store owner:", (await post("/api/merchant/claim", merchant, {})).owner);
const pioneer = await signIn("pioneer_demo");
const { intent } = await post("/api/intents", pioneer, { invoiceId: "inv_badge_30d" });
await post("/api/payments/authorize", pioneer, { intentId: intent.id, paymentId: "pi_pay_demo_1" });
await post("/api/payments/complete", pioneer, { intentId: intent.id, paymentId: "pi_pay_demo_1" });
console.log("seeded");
'

# 3. prove the build before you record
npm run verify                 # must print "123 checks passed, 0 failed"
```

Note: the replay button only appears after a payment has run, and it exists in the sandbox lane so a
judge can see idempotency without a second wallet session. The claim in step 2 works because this is
the sandbox lane; a live deployment never accepts a first-come claim and instead names its owner with
`PI_MERCHANT_UID` or `scripts/set-merchant.mjs` before it takes any traffic.

Screen setup:

- Browser at **1440×900**, zoom **100%**, one window, no other tabs, notifications off.
- Terminal window underneath, font size **16**, prompt clean, ready with the two commands below.
- Recording: 30 fps, cursor visible, no keystroke sounds, microphone clipped normal and tested.
- Have the receipt id of the seeded payment copied: `curl -s localhost:3000/api/receipts | head -c 200`.

## The three minutes

### 0:00 — Hook (15 s)

**Screen:** `/` landing page, hero visible.

> "A Pi payment callback is a message, not proof. Right now, if that message lies — wrong amount,
> wrong wallet, a replay — the store finds out after the money is gone. CoreGuard makes every payment
> end in a receipt that proves what actually happened."

Scroll just enough to show the three verdict cards.

> "Three answers only: ALLOW, BLOCK, UNKNOWN. There is no 'probably paid'."

### 0:15 — Pay once, leave with proof (45 s)

**Screen:** `/app.html`. Click **Sign in with Pi** (sandbox lane).

> "Sandbox lane — no real Pi moves, and the app says so in the header."

Click **Pay with Pi**. Let the timeline fill.

> "The amount never comes from the browser. The server reads it from the price book, approves, then
> the wallet opens. Completion re-reads the payment from the platform and compares amount, payee and
> transaction id to what was authorized."

**Now the retry moment — this is the differentiator.** When the receipt appears, press
**Replay the same callback** under the timeline:

> "Pi can deliver the same approval twice, and mobile networks duplicate requests. This re-sends the
exact same paymentId. Watch the receipt id: it does not change, the order is not charged twice, and
the server does not refuse its own payment as a replay."

Point at the note that appears under the button (`still ALLOW, same receipt …`) and at the unchanged
receipt id. That single check is what most Pi checkouts get wrong.

### 1:00 — Check it without trusting us (25 s)

**Screen:** `/verify.html`, paste the receipt JSON → **Verify pasted receipt** → `VALID`.

Then edit the amount inside the JSON (`1` instead of `50`) and verify again → `TAMPERED`.

> "The chain is rebuilt from the steps. Change one field and it breaks. And the seal is Ed25519 —
> the public half is at `/api/issuer-key`, so this does not require our server or our secret."

**Switch to terminal:**

```bash
curl -s http://127.0.0.1:3000/api/receipts/<id> | node scripts/verify-receipt.mjs
```

> "That is a standalone verifier: no account, no CoreGuard code. Exit code zero means it holds up."

### 1:25 — Break it (35 s)

**Screen:** `/attack.html`. Run three, in this order:

1. **Amount rewritten in flight** → `BLOCK` — "the chain moved 100, the price was 50".
2. **Replayed authorization** → `BLOCK` — "the nonce was already spent".
3. **Verification service unreachable** → `UNKNOWN` — "our verifier died, so we refuse to say paid.
   The order stays open and the receipt says why."

> "Seven scenarios, each with the receipt that refused it. A refused attempt costs a support ticket;
> a wrong ALLOW costs the store's trust."

### 2:00 — What the merchant sees (20 s)

**Screen:** `/merchant.html`.

> "Settled volume, refused attempts and unproven payments, in one ledger — and this ledger is the
> store owner's. A second Pioneer signing in gets the price book and nothing else: the ledger answers
> 403. Prices can only be written by that owner too, so a published price is a signature, not a form
> field."

Point at the badge:

> "The badge renders from settled receipts only. No proof, no badge — it fails closed."

### 2:20 — Three lines for a developer (25 s)

**Screen:** `/developers.html`.

> "A Pi developer replaces two handlers: `authorize` before the wallet opens, `complete` after. Both
> throw on BLOCK and on UNKNOWN, so an app that ignores errors cannot accidentally settle."

Scroll to the capability matrix:

> "Every capability is labelled with its literal state. Payments are SANDBOX until a registered app
> key exists; mainnet is PLAN_ONLY until the Core Team approves the incoming multisig wallet."

### 2:45 — Close (15 s)

**Screen:** back to `/`, hero.

> "CoreGuard Pi Verify: every Pi payment ends in evidence anyone can check. Testnet prototype,
> no mainnet or revenue claim — and when the evidence is missing, it says UNKNOWN. Never success."

Stop at 3:00 exactly.

## Recovery lines (use them, do not cut the take)

| What happens | Say this |
|---|---|
| Live Pi key is absent | "Sandbox lane: deterministic ledger, labelled in the header." |
| A payment returns `UNKNOWN` | "That is the product working — evidence is missing, so it refuses to call it paid." |
| The verifier rejects the receipt | "Then something was edited. That is the check doing its job — here is which check failed." |
| A request answers `429` | "That is the rate limit: the API refuses floods before they can write receipts. It says how long to wait — the demo can pause there." |
| Merchant publish says sign in | "Correct: reading is free, writing a price needs a signature." |

## Never say

- "secure", "safe", "guaranteed", "production ready", "partnership", "revenue", "customers".
- "verified" without pointing at the receipt that says so.
- Anything about mainnet other than: it is blocked on Pi Core Team approval.

## Arabic note (for the team)

الفيديو مبني على ثلاث نقاط بيع حقيقية: **إعادة المحاولة لا تخصم مرتين**، **الإيصال يُتحقق منه خارج
سيرفرنا**، و**UNKNOWN ليس نجاحًا**. لو أي سيناريو فشل أمام الكاميرا، اتركه يظهر — هذا هو المنتج.
