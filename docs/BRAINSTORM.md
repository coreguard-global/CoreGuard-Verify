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

**Title:** Buy Now, Pay Later for Pi — installment commerce where nobody
eats the volatility

**One-liner:** Any mall, merchant, app, company or factory — inside Pi or
beyond it — can offer "Buy Now, Pay Later" settling only in Pi: the
customer pays value-denominated tranches whose Pi amount floats inside a
±20% collar around the purchase-day price, the seller is floored at 80%
of tranche value by a fee-funded Volatility Reserve, and moon surpluses
refill that reserve. Every settlement closes with a sealed receipt
anyone can verify.

**Problem.** Pi-denominated credit breaks on volatility: fix the Pi
amount and a crash wipes the seller; fix the fiat value and a crash
multiplies the buyer's Pi debt. Existing BNPL rails are fiat-only;
existing crypto lending is over-collateralized and unusable for everyday
purchases by ordinary Pioneers.

**Solution (working today on testnet):**

- Embeddable merchant widget (two lines): a branded "Pay with Pi
  through CoreGuard" card that computes the same collar plan the server
  issues — English by default, Arabic on Arabic hosts.
- Buyer confirms inside the CoreGuard app in Pi Browser: official Pi
  SDK sign-in (native Pi consent), server-issued binding plan, credit
  line explained in plain terms (limit/tier/reasons from settled
  evidence), every tranche settled in Pi and receipt-sealed.
- Sellers are paid at origination by the lending partner; installments
  flow back in Pi; what the partner does afterwards is their private
  off-platform choice. Partner fees step down with settled Pi volume
  (250 → 120 bps) and consumer cashback pulls demand toward Pi-accepting
  stores.
- Companion standards work in review: PiRC3 BNPL Escrow proposal
  (PiNetwork/PiRC#416) and the reference Soroban contract
  (PiNetwork/SmartContracts#19), implementing the identical collar math.

**Utility for Pi.** Turns 60M+ Pioneers from holders into spenders
across the whole ecosystem — every participating store, app and factory
becomes a place Pi is spent, repeatedly, in installments, with evidence.

**Arabic summary (ملخص):** اشترِ الآن وادفع لاحقًا بالـPi فقط — أقساط
مقوّمة بالقيمة داخل طوق تقلّب ±20%، المشتري يعرف أقصى Pi ممكن يدفعه من
يوم الشراء، والبائع مضمون له حد أدنى من احتياطي تقلّب مموّل من الرسوم،
وكل تسوية تُختم بإيصال قابل للتحقق من أي حد دون خادمنا.

**Status:** testnet live (https://coreguard-verify.vercel.app),
mainnet demo pending Core Team multisig approval path — guidance
welcome on the Pi NEXT registration and mainnet-demo criteria.
