# Pi Brainstorm submissions

Two ideas, prepared for [Pi Brainstorm](https://brainstorm.pinet.com).
The first is already posted; the second is submission-ready below —
post it at brainstorm.pinet.com and add its project link here.

## Idea 1 — CoreGuard Verify (posted)

**Link:** https://brainstorm.pinet.com/project/6b16fffed95cfa6b6a791af3

Independent, fail-closed verification for Pi payments and promises:
server-side authorization before the wallet opens, sealed evidence
receipts anyone can replay offline, and a portable repayment passport.
Live on testnet: https://coreguard-verify.vercel.app

## Idea 2 — CoreGuard BNPL (prepared, ready to submit)

Filled to the live Brainstorm form fields on 2026-12-12 — paste
verbatim, then add the published project link under Idea 1's pattern
above.

**Project name** (37/80)

CoreGuard — Buy Now, Pay Later for Pi

**Project summary** (136/140)

BNPL in Pi only: value-denominated installments in a volatility collar, dual-rail settlement, sealed receipts — no side eats a Pi swing.

**Project description**

CoreGuard is Buy Now, Pay Later settled entirely in Pi. A shopper picks a plan at any mall, merchant, Web2/Web3 app or Pi-ecosystem store (one embeddable card), confirms inside CoreGuard after official Pi SDK sign-in in Pi Browser, and pays value-denominated installments in Pi — with every step sealed in a receipt anyone can verify offline.

Our collar is the innovation. A $100 plan at $1/Pi is four $25 tranches. Each tranche settles in Pi at a spot price clamped to a ±20% band around a live four-venue median reference price (OKX, MEXC, Gate, Kraken's official PI/USD pair; 5% outlier rejection; fail-closed). If Pi crashes to $0.05, the buyer's Pi per tranche is capped at signing and a fee-funded Volatility Reserve tops the seller up to a guaranteed floor; if Pi moons to $10, the seller still receives exactly $100 of value and the surplus refunds the reserve. Neither side — nor the intermediary — eats the swing alone, and any residual beyond the reserve is reported to the micro-unit, never hidden.

Settlement is dual-rail per merchant inside any mall or app: platform-funded instant payout (80/20 hybrid default via a licensed funder) or merchant-funded tranches paid to the seller. Terms are governed up to 36 months with mall ceilings that override tenant choices. Early settlement is always free — next installment or full payoff at identical terms, unlike incumbent BNPL early-payoff penalties. Two known Pioneers can also deal directly through the same rails.

Anti-evasion is structural, not promised: complete lock on overdue plans, revenue intercept, guarantor first loss, freeze, and a portable repayment passport, plus sealed receipts for every settlement. Reference price, credit limit and fees are all computed server-side from settled evidence and explained to the Pioneer before signing.

Standardization companions are in review: the PiRC3 BNPL escrow spec (PiNetwork/PiRC#416, summarized in PiRC#417) and the reference Soroban contract (PiNetwork/SmartContracts#19) implementing the identical collar math in `open_plan` and `open_plan_funded` (11/11 tests; built and tested, not yet deployed — deployment awaits core-team review). Our planned Cube Energy (CUBE) ecosystem token targets the official Pi Launchpad in H2 2027 — fixed 200,100,000 supply, exclusively on Pi forever — rewarding merchants who finance customers directly.

Live testnet demo: https://coreguard-verify.vercel.app/bnpl.html
Integration contract for developers and AI agents: https://coreguard-verify.vercel.app/llms.txt

**Presentation video (optional)**

(Leave blank for now — record a ~60s demo later. Do not paste the
sample link shown in the form.)

**Github Repo (optional)**

https://github.com/coreguard-global/CoreGuard-Verify

**Tags** (5 non-special tags, each ≤25 chars)

Buy Now Pay Later, Pi Payments, Installments, Merchant Finance, Web3 Fintech

**What type of app is this project?**

Type 1: App with a business model
(disclosed merchant-discount / engine / direct-deal fees)

**Will you publish the project on Pi Open Source (PiOS) Software License?**

Yes

**Will you build this Pi App project?**

Yes

**Acknowledgement checkbox:** ticked — the idea is public, may be
copied or worked on by others, and contains nothing confidential.

**Arabic summary (ملخص):** اشترِ الآن وادفع لاحقًا بالـPi فقط — أقساط
مقوّمة بالقيمة داخل طوق تقلّب ±20%، المشتري يعرف أقصى Pi ممكن يدفعه من
يوم الشراء، والبائع مضمون له حد أدنى من احتياطي تقلّب مموّل من الرسوم،
وكل تسوية تُختم بإيصال قابل للتحقق من أي حد دون خادمنا. والتسوية
ثنائية السكة لكل تاجر (فوري مموّل أو تمويل ذاتي)، والسداد المعجّل مجاني
دائمًا.

**Status:** testnet live (https://coreguard-verify.vercel.app),
Soroban escrow built and tested but not deployed (PiRC#416 +
PiRC#417, PiNetwork/SmartContracts#19 in review) — guidance welcome
on the Pi NEXT registration and mainnet-demo criteria.
