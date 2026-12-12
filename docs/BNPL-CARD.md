# The actual BNPL card — always visible in this repo

This is the real embeddable payment-method card partners mount at
checkout (`/sdk/cg-bnpl-widget.js`). English is the default render;
Arabic renders when the host page language is Arabic (or when `lang`
is passed at mount). Both previews below are the card's two language
renders — the live, interactive widget runs on
https://coreguard-verify.vercel.app/bnpl.html and on every partner
site that mounts it.

## English render (default)

<p align="center"><img src="assets/bnpl-card.svg" alt="CoreGuard BNPL card — Pay with Pi through CoreGuard. Buy Now, Pay Later, installments in Pi only." width="100%"></p>

## Arabic render (host language Arabic)

<p align="center"><img src="assets/bnpl-card-ar.svg" alt="كارت CoreGuard BNPL بالعربية — ادفع بـPi من خلال CoreGuard. اشترِ الآن وادفع لاحقًا." width="100%"></p>

## Embed (one snippet, any stack)

Web2 store, Web3 app, Pi-ecosystem app, or another chain's checkout —
the host mounts one card; the binding plan is issued server-side
after official Pi SDK sign-in in Pi Browser, and installments always
settle in Pi through CoreGuard. The merchant's own settlement
preference (Pi wallet, or fiat/USDT/cash via a licensed partner) is
recorded per tenant at registration — see `docs/PI-BNPL.md`
(dual-rail settlement switch) and the machine-readable contract in
`/llms.txt` + `/api/openapi.json` for AI-agent integration.

```html
<div id="bnpl-slot"></div>
<script src="https://coreguard-verify.vercel.app/sdk/cg-bnpl-widget.js"></script>
<script>
  CoreGuardBNPL.mount({
    element: '#bnpl-slot',
    amountUsd: '100',
    tranches: 4,
    // lang: 'ar',            // optional — defaults to host page language, then English
    // mallId: 'grand-mall',  // optional — your mall/app id
    // merchantId: 'shop-1',  // optional — the tenant selling this item
  });
</script>
```

Preview only: the widget never collects keys or payments. The
customer confirms inside CoreGuard in Pi Browser (official Pi
consent), sees every installment and date in one schedule, and can
settle early at any time with **zero early-settlement fee** — the
same agreed terms, plus the standard early-repay credit.
