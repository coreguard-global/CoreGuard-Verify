<div dir="rtl">

# PIAR/1 — إيصال تخويل الدفع في Pi

النسخة: `PIAR/1`
الحالة: مسوّدة تنفيذ، الاختبار على الشبكة التجريبية أولًا.
الملف التعريفي القانوني: `PIAR/1` فقط. لا تخلط البايتات مع PEP/1 أو أي ملف تعريف آخر.

> ترجمة عربية للوثيقة `PIAR-1.md`. المعرّفات وأسماء الحقول والأكواد تبقى كما هي بالإنجليزية، والأصل الإنجليزي هو المرجع عند أي اختلاف.

## أي إيصال هذا؟

يجيب PIAR/1 عن سؤال واحد: **هل تم تخويل نيّة الدفع هذه تحديدًا بمفتاح مثبَّت قبل أن يتحرك أي شيء؟** وهو ليس إيصال الأدلة الذي يسجّل ما فعله المنتج بعد ذلك.

| ما لديك | تتحقق منه بـ | الأحكام |
| --- | --- | --- |
| إيصال PIAR/1 والنيّة الدقيقة (أو XDR) التي يربطها | `verifyReceipt()` هنا، أو `POST /api/piar1/verify` في المنتج | `PASS` / `BLOCK` |
| إيصال أدلة `cg-pi-receipt/1` | `scripts/verify-receipt.mjs` في المنتج | `ALLOW` / `BLOCK` / `UNKNOWN` |

يقابل `PASS` القيمة `ALLOW` في المنتج (نجح التخويل لهذه النيّة تحديدًا)، ويقابل `BLOCK` القيمة `BLOCK`، أما `UNKNOWN` فليس له مقابل في PIAR/1: النتيجة غير المُثبتة يجب ألا تُصاغ أبدًا في صورة نجاح. `PASS != SAFE` و`PASS != executed`. جدول القرار الكامل موجود في `docs/RECEIPTS.md` في جذر المستودع.

## 1. النطاق

PIAR/1 كائن تخويل موقَّع لفعل دفع واحد في Pi. يربط:

- شبكة (`pinet:testnet` أو `pinet:mainnet`)؛
- بصمة نيّة الدفع، أو بصمة مغلّف XDR الدقيق؛
- سياسة دفع مغلقة؛
- مفتاح عام Ed25519 للمُصدِر؛
- نافذة تخويل.

وهو ليس معاملة، ولا توقيع محفظة، ولا إثبات تسوية، ولا إيصالًا بأن الدفع قد نُفِّذ. أدلة التنفيذ قراءة منفصلة من Horizon.

## 2. JSON القانوني (canonical)

تستخدم كل الكائنات الموقَّعة مُرمِّزًا واحدًا:

- مفاتيح الكائن مرتبة ترتيبًا معجميًا حسب وحدة كود UTF-16؛
- بلا مسافات؛
- خرج UTF-8؛
- فقط `null` و`true` و`false` والنصوص والمصفوفات والكائنات البسيطة؛
- الأرقام فقط عندما تكون أعدادًا صحيحة آمنة غير سالبة (بلا كسور، بلا `-0`، بلا `NaN`، بلا `Infinity`)؛
- بلا `undefined`، وبلا `Date`، وبلا `Map`، وبلا `BigInt`؛
- المبالغ وحدود TTL نصوص، وليست أعداد JavaScript أبدًا.

الدالة `canonicalJson(value)` في `packages/core/src/canonical.js` هي المرجع المعياري.

تجزئة مفصولة بالنطاق (domain-separated hash):

```
H(domain, value) = SHA-256( UTF-8(domain) || 0x00 || UTF-8(canonicalJson(value)) )
```

بايت NUL يجعل الفصل بين النطاق والبيانات غير قابل للالتباس.

النطاقات التي يستخدمها PIAR/1:

| النطاق | الغرض |
| --- | --- |
| `PIAR/1:RECEIPT` | معرّف إيصال ثابت على الإيصال كاملًا |
| `PIAR/1:PAYMENT-INTENT` | بصمة النيّة المستخدمة في ربط PAYMENT |
| `PIAR/1:POLICY` | بصمة السياسة (متاحة للمدقّقين) |
| `PIAR/1:BINDING` | بصمة الربط (متاحة للمدقّقين) |

## 3. نيّة الدفع

حقول محددة، بلا إضافات:

```json
{
  "v": "PIAR/1",
  "network": "pinet:testnet",
  "paymentId": "pay_123",
  "amount": "1.5",
  "asset": "PI",
  "destination": "G...56 chars...",
  "memo": "order-1"
}
```

القواعد:

- يجب أن يُحلّ `network` إلى شبكة Pi معروفة.
- `paymentId` من 1 إلى 128 حرفًا من `[A-Za-z0-9._:-]`.
- `amount` نص عشري، بلا أصفار بادئة، بحد أقصى 7 أرقام كسرية، مُطبَّع إلى أبسط صورة (`1.5000000` ← `1.5`)، وأكبر من الصفر تمامًا.
- `asset` هو `PI` فقط.
- `destination` عنوان عام Pi/Stellar من نوع StrKey (`G` + 55 حرفًا من base32).
- `memo` بحد أقصى 28 بايت UTF-8، ويجب ألا يحتوي محارف تحكم.
- يجوز أن يكون `memo` فارغًا، لكنه موجود دائمًا.

`paymentIntentHash = H("PIAR/1:PAYMENT-INTENT", intent)`.

## 4. سياسة الدفع

حقول محددة، بلا إضافات:

```json
{
  "v": "PIAR/1",
  "purpose": "PAYMENT",
  "asset": "PI",
  "amountMax": "2",
  "destination": "G... or *",
  "maxTtlSeconds": "600"
}
```

القواعد:

- `purpose` هو `PAYMENT` فقط.
- `asset` هو `PI` فقط.
- `amountMax` يتبع قواعد المبلغ، وأكبر من الصفر.
- `destination` إما `*` (أي جهة) أو عنوان Pi عام.
- `maxTtlSeconds` نص عشري قانوني، أكبر من الصفر وبحد أقصى `86400`.

التقييم حتمي وله ثلاث قواعد فقط: `ASSET` و`AMOUNT_MAX` و`DESTINATION`. ويجب أن تحقق نيّة الدفع القواعد الثلاث كلها متى استخدم الإيصال ربط PAYMENT.

## 5. الإيصال

حقول محددة، بلا إضافات:

```json
{
  "v": "PIAR/1",
  "scope": "PI_PAYMENT_AUTHORIZATION",
  "network": "pinet:testnet",
  "binding": { "...": "..." },
  "policy": { "...": "..." },
  "issuedAt": 1800000000,
  "expiresAt": 1800000600,
  "issuer": "<64 lowercase hex>",
  "digest": "<64 lowercase hex>",
  "signature": "<128 lowercase hex>"
}
```

**النواة (core)** هي الحقول الثمانية الأولى، في هذه المجموعة تحديدًا:

```
v, scope, network, binding, policy, issuedAt, expiresAt, issuer
```

```
digest = SHA-256( canonicalJson(core) )
signature = Ed25519(issuer private key, UTF-8(canonicalJson(core)))
receiptId = H("PIAR/1:RECEIPT", full receipt)
```

`issuedAt` و`expiresAt` بالثواني منذ حقبة Unix، أعداد صحيحة آمنة غير سالبة، مع `expiresAt > issuedAt`. مدة الصلاحية الفعلية هي `expiresAt - issuedAt`، ويجب ألا تتجاوز كلا من `policy.maxTtlSeconds` و86,400 ثانية، وألا تتجاوز أي حد يضعه مدقّق خارجي.

## 6. الربط (binding)

### 6.1 PAYMENT

```json
{
  "kind": "PAYMENT",
  "paymentId": "pay_123",
  "intentHash": "<64 lowercase hex>"
}
```

يربط الربط بالنيّة المُطبَّعة، بما فيها المبلغ والأصل والجهة والـ memo. والسياسة قابلة للملاحظة: يعيد المدقّق تقييمها.

### 6.2 XDR

```json
{
  "kind": "XDR",
  "xdrFingerprint": "<64 lowercase hex>"
}
```

```
xdrFingerprint = SHA-256( UTF-8(exact envelope string) )
```

يجب أن يكون المغلّف نصًا غير فارغ بطول أقصى 100,000 محرف. والبصمة على النص الدقيق، لا على صورة مُحلَّلة أو مُطبَّعة. تغيير محرف واحد يُبطل الإيصال.

إيصالات XDR **للربط فقط**: لا يحلّل PIAR/1 صيغة XDR، لذلك تُعلَن السياسة وتُوقَّع لكن `policyEnforcement` تكون `NOT_OBSERVABLE`. والملف `xdr.js` يجري فحصًا بنيويًا سريعًا فقط (base64 قياسي، حجم معقول، قرص اتحاد المغلّف 2 أو 5) قبل الإصدار في خادم العرض؛ أما الإيصال نفسه فيبقى مرتبطًا بالنص الدقيق.

## 7. خوارزمية التحقق

المدخلات: الإيصال، والسياق، ومفتاح/مفاتيح المُصدِر المثبَّتة، والوقت الحالي.

1. الإيصال كائن بسيط، ومجموعة حقوله هي حقول الإيصال العشرة تحديدًا.
2. `v == "PIAR/1"` و`scope == "PI_PAYMENT_AUTHORIZATION"`.
3. تُحلّ الشبكة، وتُطبَّع السياسة، ويُطبَّع الربط.
4. حقول الوقت أعداد صحيحة آمنة، و`expiresAt > issuedAt`.
5. للمُصدِر والبصمة والتوقيع الشكل السداسي الصحيح.
6. البصمة المُعاد حسابها تساوي `receipt.digest` ← وإلا `BAD_DIGEST`.
7. التحقق من توقيع Ed25519 على النواة القانونية ← وإلا `BAD_SIGNATURE`.
8. مجموعة المفاتيح المثبَّتة غير فارغة ← وإلا `ISSUER_KEY_NOT_PINNED`.
9. مُصدِر الإيصال ضمن المجموعة المثبَّتة ← وإلا `ISSUER_MISMATCH`.
10. السياق هو أحد الشكلين تحديدًا: `{network,intent}` أو `{network,xdr}`.
11. شبكة السياق تساوي شبكة الإيصال ← وإلا `NETWORK_MISMATCH`.
12. الربط المتوقع يساوي ربط الإيصال ← وإلا `BINDING_MISMATCH`.
13. إذا كانت هناك سياسة خارجية مثبَّتة، فإنها تساوي السياسة الموقَّعة ← وإلا `POLICY_MISMATCH`.
14. مدة الصلاحية ضمن الحدود ← وإلا `TTL_TOO_LONG`.
15. `now >= issuedAt - skew` ← وإلا `NOT_YET_VALID`.
16. `now <= expiresAt + skew` ← وإلا `RECEIPT_EXPIRED`.
17. لربط PAYMENT فقط: النيّة تحقق السياسة ← وإلا `POLICY_VIOLATION`.

انحراف الساعة الافتراضي 30 ثانية. ولا توجد ساعة افتراضية: المستدعي يمرّر `nowSeconds`.

## 8. كائن النتيجة

```json
{
  "decision": "PASS | BLOCK",
  "code": null,
  "reasons": [],
  "executionProof": "NOT_INCLUDED",
  "receiptId": "<hex|null>",
  "checkedAtSeconds": 1800000010,
  "bindingKind": "PAYMENT | XDR | null",
  "policyEnforcement": "OBSERVABLE | NOT_OBSERVABLE | null",
  "checks": [{ "id": "BAD_DIGEST", "ok": true, "detail": "..." }],
  "reason": "..."
}
```

التحقق دون اتصال يُبلِغ دائمًا بـ `executionProof: "NOT_INCLUDED"`.

رموز الرفض:

```
MALFORMED_RECEIPT   MALFORMED_INPUT     BAD_DIGEST
BAD_SIGNATURE       ISSUER_MISMATCH     ISSUER_KEY_NOT_PINNED
NETWORK_MISMATCH    BINDING_MISMATCH    POLICY_MISMATCH
POLICY_VIOLATION    NOT_YET_VALID       RECEIPT_EXPIRED
TTL_TOO_LONG        VERIFIER_ERROR
```

## 9. نتيجة التنفيذ

تضيف `verifyExecution` أدلة السجل (ledger)، وتُرجع واحدًا مما يلي:

- `PASS` مع `executionProof: "HORIZON_TX"`؛
- `BLOCK` (إيصال غير صالح، أو معاملة خاطئة، أو تنفيذ فاشل، أو XDR خاطئ، أو دفعة خاطئة، أو عدم تطابق الـ memo، أو خارج النافذة)؛
- `HOLD` عندما لا يستطيع السجل التأكيد بعد (`EXECUTION_NOT_FOUND`، `HORIZON_UNAVAILABLE`، `ENVELOPE_NOT_OBSERVED`، `PAYMENT_NOT_OBSERVED`، `EXECUTION_TIME_UNKNOWN`).

`HOLD` ليس نجاحًا أبدًا.

## 10. الحزمة (`#v1.`)

حزمة المشاركة كائن JSON:

```json
{
  "v": "PIAR/1-BUNDLE",
  "receipt": { "...": "..." },
  "context": { "network": "pinet:testnet", "intent": { "...": "..." } },
  "issuerPublicKey": "<optional 64 hex>"
}
```

تُرمَّز كـ JSON بترميز UTF-8 ← base64url بلا حشو ← تُسبَق بـ `v1.` وتوضع في جزء الرابط (URL fragment). الحد الأقصى لحجم الحزمة المُرمَّزة 65,536 بايت.

`issuerPublicKey` تلميح للتيسير فقط. والتحقق يستخدم مفاتيح المدقّق المثبَّتة. وإذا لم يكن هناك مفتاح مثبَّت، فالنتيجة `ISSUER_KEY_NOT_PINNED` حتى لو حملت الحزمة مفتاحًا.

## 11. التوافق والإصدارات

- يجب على المدقّق أن يرفض أي `v` غير معروف للإيصال، وأي `v` غير معروف للحزمة، وأي نوع ربط غير معروف، وأي حقول غير معروفة.
- أي حقل موقَّع جديد يتطلب نسخة جديدة؛ ولا يمكن إضافته بصمت.
- لا يتفاوض PIAR/1 على الخوارزميات. خوارزمية المُصدِر هي Ed25519.
- بايتات PIAR/1 القانونية غير قابلة للتبادل مع أي ملف تعريف آخر.

</div>
