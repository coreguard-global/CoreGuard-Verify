// @ts-nocheck — dictionaries are ported verbatim; a few keys repeat on
// purpose (last one wins, exactly as in the vanilla original).
/* i18n dictionaries ported verbatim from public/js/i18n.js (vanilla era).
   English is the source; Arabic overlays at runtime — see initI18n. */

export const AR: Record<string, string> = {
  /* ---------------------------------------------------------------- chrome */
  'CoreGuard Pi Verify — verifiable receipts for Pi payments': 'CoreGuard Pi Verify — إيصالات قابلة للتحقق لمدفوعات Pi',
  'Pay & Verify — CoreGuard Pi Verify': 'الدفع والتحقق — CoreGuard Pi Verify',
  'Attack Lab — CoreGuard Pi Verify': 'مختبر الهجمات — CoreGuard Pi Verify',
  'Merchant hub — CoreGuard Pi Verify': 'مركز التاجر — CoreGuard Pi Verify',
  'Verify a receipt — CoreGuard Pi Verify': 'التحقق من إيصال — CoreGuard Pi Verify',
  'Developer kit — CoreGuard Pi Verify': 'حزمة المطوّر — CoreGuard Pi Verify',
  'Privacy — CoreGuard Pi Verify': 'الخصوصية — CoreGuard Pi Verify',
  Home: 'الرئيسية',
  'Pay & Verify': 'الدفع والتحقق',
  Merchants: 'التجّار',
  'Attack Lab': 'مختبر الهجمات',
  'Attack lab': 'مختبر الهجمات',
  Verify: 'التحقق',
  Developers: 'المطوّرون',
  Product: 'المنتج',
  Build: 'البناء',
  'Pi Network': 'شبكة Pi',
  'Merchant hub': 'مركز التاجر',
  'Receipt verifier': 'مدقق الإيصالات',
  'Integration kit': 'حزمة التكامل',
  'SDK source': 'كود الـSDK',
  'API reference': 'مرجع الـAPI',
  'Pi docs': 'وثائق Pi',
  Privacy: 'الخصوصية',
  'Verify · Protect · Empower. Execution integrity for a smarter onchain future.':
    'تحقّق · احمِ · مكّن. سلامة التنفيذ لمستقبل أذكى على السلسلة.',
  '© 2026 CoreGuard Global · MIT code · Protected brand': '© 2026 CoreGuard Global · كود MIT · علامة محمية',
  'VERIFIED ≠ SAFE · UNKNOWN ≠ success': 'مُتحقَّق ≠ آمن · غير معروف ≠ نجاح',
  'Skip to content': 'تجاوز إلى المحتوى',
  Language: 'اللغة',

  /* ------------------------------------------------------------------ home */
  'Every Pi payment,': 'كل دفعة Pi،',
  'Run the attack lab': 'شغّل مختبر الهجمات',
  'Pay & verify a payment': 'ادفع وتحقق من دفعة',
  'Testnet prototype · no mainnet claim · no revenue, customers or partners claimed':
    'نموذج تجريبي على testnet · لا ادعاء mainnet · لا ادعاء بإيراد أو عملاء أو شركاء',
  'EXAMPLE RECEIPT': 'إيصال تجريبي',
  'Verified merchant badge (1 Pi)': 'شارة تاجر موثّق (1 Pi)',
  'ALLOW · 8/8 checks': 'ALLOW · 8/8 فحوص',
  'server · sandbox': 'الخادم · sandbox',
  '1.00 Pi to app wallet': '1.00 Pi إلى محفظة التطبيق',
  'verify independently →': 'تحقّق بنفسك ←',
  'Receipts issued': 'إيصالات صادرة',
  '01 intent': '01 النية',
  '02 authorization': '02 التفويض',
  '03 approval': '03 الموافقة',
  '04 execution': '04 التنفيذ',
  '05 settlement': '05 الاستقرار',
  'Badge embed snippet': 'مقتطف تضمين الشارة',
  'Three answers. Never a fourth.': 'ثلاث إجابات. ولا رابعة أبدًا.',
  'A verification layer that can be talked into saying "paid" is worse than no layer at all. So the vocabulary is closed.':
    'طبقة تحقق يمكن إقناعها بقول «مدفوع» أسوأ من عدم وجود طبقة أصلًا؛ لذلك المفردات مغلقة.',
  'Every check passed': 'كل الفحوص نجحت',
  'Amount, payee, nonce, expiry, duplicate ledger and the chain transaction all agree. The order may settle.':
    'المبلغ والمستفيد والـnonce والانتهاء وسجل التكرار ومعاملة السلسلة متوافقة. يمكن للطلب أن يستقر.',
  'Evidence contradicts the request': 'الدليل يخالف الطلب',
  'The receipt says exactly which check failed — amount, payee, replay, duplicate — and settlement never happens.':
    'الإيصال يحدّد الفحص الذي فشل بدقة — المبلغ، المستفيد، إعادة التشغيل، التكرار — ولا يحدث الاستقرار أبدًا.',
  'Truth is not established': 'الحقيقة غير مثبتة',
  'Pending, missing txid, unreachable verifier. The order stays open and the record says so. Unknown is never success.':
    'معلّق، أو txid مفقود، أو مدقق لا يمكن الوصول إليه. يبقى الطلب مفتوحًا والريكورد يقول ذلك. غير معروف ليس نجاحًا أبدًا.',
  'What actually happens to a payment': 'ما يحدث فعلًا للدفعة',
  'The server is the only place money is decided. The browser can start a flow; it cannot authorise one.':
    'الخادم هو المكان الوحيد الذي يُقرَّر فيه المال. المتصفح يبدأ التدفق ولا يفوّضه.',
  'Pioneer signs in with Pi': 'الرائد يسجّل الدخول بـPi',
  'access token verified server-side against GET /v2/me': 'يُتحقق من access token على الخادم عبر GET /v2/me',
  'Server issues an authorization intent': 'الخادم يصدر نية تفويض',
  'amount read from the price book · single-use nonce · 10 minute expiry':
    'المبلغ من قائمة الأسعار · nonce للاستخدام مرة واحدة · انتهاء بعد 10 دقائق',
  'Approval unlocks the wallet': 'الموافقة تفتح المحفظة',
  'only after ALLOW — POST /v2/payments/:id/approve with the Server API Key':
    'فقط بعد ALLOW — POST /v2/payments/:id/approve بمفتاح الخادم',
  'Execution is compared, not assumed': 'التنفيذ يُقارَن ولا يُفترض',
  'amount + payee + txid re-checked against the intent before completion':
    'المبلغ + المستفيد + txid تُراجع مقابل النية قبل الإكمال',
  'Receipt sealed, verifiable by anyone': 'الإيصال مختوم ويمكن لأي أحد التحقق منه',
  'hash chain + HMAC signature · no account needed to check it':
    'سلسلة hash + توقيع HMAC · لا حاجة لحساب للتحقق',
  'The attack lab': 'مختبر الهجمات',
  '7 attacks': '7 هجمات',
  'Rewrite the amount mid-flight, swap the payee, replay an authorization, kill the verifier. Each one produces a receipt that shows why it was refused.':
    'غيّر المبلغ أثناء الطريق، بدّل المستفيد، أعد تشغيل تفويض، أوقف المدقق. كل محاولة تُنتج إيصالًا يبيّن سبب رفضها.',
  'Open the attack lab': 'افتح مختبر الهجمات',
  'For developers': 'للمطوّرين',
  '3 lines': '3 أسطر',
  'What this is not.': 'ما ليس هذا.',
  'Not a mainnet product. Not revenue, not customers, not a partnership. The Pi app is registered on testnet; mainnet requires Pi Core Team approval for the incoming multisig wallet. Until that exists, every claim on this site is limited to a working testnet flow and reproducible evidence.':
    'ليس منتجًا على mainnet. لا إيراد، ولا عملاء، ولا شراكة. تطبيق Pi مسجّل على testnet؛ وmainnet يحتاج موافقة Pi Core Team على محفظة multisig الواردة. إلى أن يتحقق ذلك، كل ادعاء في هذا الموقع محدود بتدفق testnet عامل وأدلة قابلة للتكرار.',

  /* ------------------------------------------------------------------- pay */
  'Pay once. Leave with proof.': 'ادفع مرة. واخرج بالدليل.',
  'Choose a published invoice and pay with Pi. The server decides whether the payment is authorised; your browser only starts the flow. When it finishes you get a receipt you can hand to anyone.':
    'اختر فاتورة منشورة وادفع بـPi. الخادم يقرّر هل الدفعة مفوّضة؛ متصفحك يبدأ التدفق فقط. وعند الانتهاء تحصل على إيصال يمكنك تقديمه لأي أحد.',
  '1 · Identity': '1 · الهوية',
  'not signed in': 'غير مسجّل الدخول',
  'Sign in with Pi': 'سجّل الدخول بـPi',
  'Sign out': 'تسجيل الخروج',
  '2 · Invoice': '2 · الفاتورة',
  'prices come from the server': 'الأسعار تأتي من الخادم',
  Total: 'الإجمالي',
  'Pay with Pi': 'ادفع بـPi',
  'The amount is never sent from this page. It is read from the invoice id on the server.':
    'المبلغ لا يُرسَل من هذه الصفحة أبدًا؛ يُقرأ من معرّف الفاتورة على الخادم.',
  '3 · Execution': '3 · التنفيذ',
  idle: 'خامل',
  'Authorization intent': 'نية التفويض',
  waiting: 'بالانتظار',
  'Server approval': 'موافقة الخادم',
  'Execution check': 'فحص التنفيذ',
  Settlement: 'الاستقرار',
  Verdict: 'الحكم',
  'Nothing executed yet. Sign in and pay to produce a receipt.':
    'لم يُنفَّذ شيء بعد. سجّل الدخول وادفع لإنتاج إيصال.',
  'Evidence receipt': 'إيصال الدليل',
  'verifier →': 'المدقق ←',
  'No receipt yet.': 'لا إيصال بعد.',

  /* ---------------------------------------------------- page copy (sweep 2)
     Found by walking the rendered Arabic pages: strings the static sweep did not
     reach (generated panels, headings inside cards, list items). */
  'No password, no seed phrase, no wallet key ever reaches this app.':
    'لا كلمة مرور، ولا عبارة استرداد، ولا مفتاح محفظة يصل إلى هذا التطبيق أبدًا.',
  'Replay the same callback': 'أعد نفس الاستدعاء',
  'Amount rewritten in flight': 'المبلغ يُعاد كتابته أثناء الطريق',
  'Payee swapped to an attacker wallet': 'المستفيد مُستبدل بمحفظة مهاجم',
  'Duplicate payment for a settled invoice': 'دفعة مكررة لفاتورة مسوّاة',
  'Replayed authorization': 'تفويض مُعاد',
  'Platform still reports pending': 'المنصة ما تزال تُبلغ «قيد الانتظار»',
  'No transaction id in the result': 'لا معرّف معاملة في النتيجة',
  'Verification service unreachable': 'خدمة التحقق غير قابلة للوصول',
  'run →': 'تشغيل ←',
  'funds rerouted': 'تحويل الأموال',
  'double charge': 'خصم مزدوج',
  'stolen intent': 'نية مسروقة',
  'uncertain result': 'نتيجة غير مؤكدة',
  'incomplete evidence': 'أدلة ناقصة',
  'transport failure': 'فشل النقل',
  settled: 'مسوّاة',
  '{n}s ago': 'قبل {n} ث',
  '{n}m ago': 'قبل {n} د',
  '{n}h ago': 'قبل {n} س',
  '{n}d ago': 'قبل {n} ي',
  'Reading the price book needs no account. The payment ledger and every price-book write belong to the store owner — sign in to check whether that is you.':
    'قراءة دفتر الأسعار لا تحتاج حسابًا. سجل المدفوعات وكل كتابة في دفتر الأسعار ملك لصاحب المتجر — سجّل الدخول لتعرف إن كنت أنت.',
  'Rate limits.': 'حدود المعدل.',
  'Retry contract.': 'عقد إعادة المحاولة.',
  'Pi payments (U2A approve + complete)': 'مدفوعات Pi (موافقة U2A + إتمام)',
  'Evidence receipts (hash chain + seal)': 'إيصالات الدليل (سلسلة تجزئة + ختم)',
  'Replay + duplicate protection': 'حماية من الإعادة والتكرار',
  'Retry + resume an interrupted payment': 'إعادة المحاولة واستئناف دفعة منقطعة',
  'Adversarial attack lab': 'مختبر الهجمات العدائية',
  'PiNet hosting + domain proof': 'استضافة PiNet + إثبات النطاق',
  'PiNet subdomain registration': 'تسجيل نطاق فرعي في PiNet',
  'Mainnet settlement': 'التسوية على mainnet',
  'Non-Pioneers may browse; Pi SDK actions are only available inside Pi Browser.':
    'غير الـPioneers يمكنهم التصفح؛ إجراءات Pi SDK متاحة فقط داخل Pi Browser.',
  'No Pi protocol-level interception or protection.': 'لا اعتراض أو حماية على مستوى بروتوكول Pi.',
  'Your Pi password, passphrase, wallet private key or recovery phrase.':
    'كلمة مرور Pi أو عبارة الاسترداد أو المفتاح الخاص للمحفظة أو عبارة الاستعادة.',
  'Rendered from 1 settled receipt on {invoice}.': 'مُستخرجة من إيصال مسوّى واحد على {invoice}.',
  'Rendered from {n} settled receipts on {invoice}.': 'مُستخرجة من {n} إيصالات مسوّاة على {invoice}.',
  'Rendered from settled receipts on {invoice}.': 'مُستخرجة من إيصالات مسوّاة على {invoice}.',
  'Withheld: no settled receipt exists yet for {invoice}, so the badge renders nothing. Pay that invoice from Pay & Verify to turn it on.':
    'مُحتجزة: لا يوجد إيصال مسوّى لـ{invoice} بعد، لذلك لا تعرض الشارة شيئًا. ادفع تلك الفاتورة من «Pay & Verify» لتشغيلها.',
  'Sandbox notice.': 'ملاحظة sandbox.',
  'When no Pi credentials are configured, the app uses a deterministic local ledger and says so. No real Pi moves and nothing here is a mainnet claim.':
    'عندما لا تُضبط بيانات اعتماد Pi، يستخدم التطبيق سجلًا محليًا حتميًا ويقول ذلك. لا يتحرك Pi حقيقي، ولا شيء هنا ادعاء mainnet.',

  /* ----------------------------------------------------------------- attack */
  'Attack lab · sandbox lane': 'مختبر الهجمات · مسار sandbox',
  'Try to steal from the store.': 'حاول السرقة من المتجر.',
  'Each button runs a real attempt against the same policy engine the payment flow uses — rewritten amount, swapped payee, replayed authorization, dead verifier. Nothing here moves funds; the point is what the receipt says afterwards.':
    'كل زر ينفّذ محاولة حقيقية على نفس محرّك السياسات الذي يستخدمه تدفق الدفع — مبلغ معدّل، مستفيد مبدَّل، تفويض معاد، مدقق متوقف. لا شيء هنا يحرّك أموالًا؛ المهم ما سيقوله الإيصال بعدها.',
  'Loading scenarios…': 'جارٍ تحميل السيناريوهات…',
  Result: 'النتيجة',
  'Run an attack to see the verdict, the failing check and the sealed receipt it produces.':
    'شغّل هجومًا لترى الحكم والفحص الفاشل والإيصال المختوم الناتج عنه.',
  Attack: 'الهجوم',
  'Funds moved': 'الأموال تحركت',
  none: 'لا شيء',
  'Receipt produced by the attempt': 'الإيصال الناتج عن المحاولة',
  'Read this honestly.': 'اقرأ هذا بأمانة.',
  'These attacks run against the sandbox lane with injected faults. They prove the policy and receipt logic, not a live mainnet incident. Every result states which lane it came from.':
    'هذه الهجمات تُشغَّل على مسار sandbox بأعطال مُحقَنة. تُثبت منطق السياسة والإيصال، لا حادثة mainnet حقيقية. كل نتيجة تعلن المسار الذي جاءت منه.',

  /* --------------------------------------------------------------- merchant */
  'Merchant ·': 'التاجر ·',
  'Your store, with memory.': 'متجرك، بذاكرة.',
  'Every payment attempt is recorded — the settled ones, the refused ones and the ones we could not prove. That is what makes a dispute answerable instead of arguable.':
    'كل محاولة دفع تُسجَّل — المستقرة، والمرفوضة، والتي لم نستطع إثباتها. هذا ما يجعل النزاع قابلًا للإجابة بدل الجدال.',
  'Settled volume': 'الحجم المستقر',
  'Settled payments': 'المدفوعات المستقرة',
  'Refused attempts': 'المحاولات المرفوضة',
  Unproven: 'غير مثبت',
  'Price book': 'قائمة الأسعار',
  'server-side truth': 'حقيقة الخادم',
  Invoice: 'الفاتورة',
  Amount: 'المبلغ',
  Id: 'المعرّف',
  'loading…': 'جارٍ التحميل…',
  'New invoice label': 'اسم الفاتورة الجديدة',
  'Amount (Pi)': 'المبلغ (Pi)',
  'Publish invoice': 'انشر الفاتورة',
  'Claim this store': 'طالب بهذا المتجر',
  'Reading the price book needs no account. The payment ledger and every price-book write belong to the store owner — sign in to check whether that is you.':
    'قراءة قائمة الأسعار لا تحتاج حسابًا. سجل المدفوعات وكل كتابة في قائمة الأسعار تخص مالك المتجر — سجّل الدخول لتعرف إن كنت أنت.',
  'Payment ledger': 'سجل المدفوعات',
  'newest first': 'الأحدث أولًا',
  Payment: 'الدفعة',
  Status: 'الحالة',
  When: 'متى',
  'Verification badge': 'شارة التحقق',
  embed: 'تضمين',
  'Renders only from settled receipts and hides itself otherwise. If the store has no proven payment, the badge does not lie.':
    'تُعرض فقط من الإيصالات المستقرة وتخفي نفسها عدا ذلك. إن لم يكن للمتجر دفعة مثبتة، فالشارة لا تكذب.',
  'Copy this into any Pi app storefront': 'انسخ هذا في أي واجهة متجر Pi',
  'Copy snippet': 'انسخ المقتطف',
  'Recent activity': 'النشاط الأخير',
  'Why refuse instead of refund?': 'لماذا الرفض بدل الاسترداد؟',
  'A refused attempt costs a support ticket. A refund costs trust, float and time. Refusal happens before the wallet opens, so no funds ever move.':
    'المحاولة المرفوضة تكلّف تذكرة دعم. الاسترداد يكلّف ثقة وسيولة ووقتًا. الرفض يحدث قبل فتح المحفظة، فلا تتحرك أموال أبدًا.',

  /* ----------------------------------------------------------------- verify */
  'Receipt verifier · no account needed': 'مدقق الإيصالات · بلا حاجة لحساب',
  "Don't trust the receipt. Check it.": 'لا تثق بالإيصال. تحقّق منه.',
  'Paste a receipt id or the full receipt JSON. The verifier recomputes the hash chain and the issuer seal locally on the server — nothing about the merchant\'s word is taken into account.':
    'الصق معرّف الإيصال أو JSON الإيصال كاملًا. يعيد المدقق حساب سلسلة hash وختم المُصدر محليًا على الخادم — ولا يُؤخذ كلام التاجر في الحسبان.',
  'By receipt id': 'بمعرّف الإيصال',
  'uid is not required': 'uid غير مطلوب',
  'Or paste the receipt JSON': 'أو الصق JSON الإيصال',
  'Load latest': 'حمّل الأحدث',
  'Verify pasted receipt': 'تحقّق من الإيصال الملصوق',
  'Editing any step breaks the chain. That is the whole test.':
    'تعديل أي خطوة يكسر السلسلة. هذا هو الاختبار كله.',
  'Recent receipts': 'أحدث الإيصالات',
  'latest 12': 'آخر 12',
  Verification: 'التحقق',
  'Nothing verified yet.': 'لم يُتحقق من شيء بعد.',

  /* -------------------------------------------------------------- developers */
  'Integration kit ·': 'حزمة التكامل ·',
  'Add verified payments in three lines.': 'أضف مدفوعات موثقة في ثلاثة أسطر.',
  'You already have a Pi payment flow:': 'لديك بالفعل تدفق دفع Pi:',
  '1 · Install': '1 · التثبيت',
  'download SDK →': 'نزّل الـSDK ←',
  '2 · Wire your two handlers': '2 · اربط المعالجَين',
  'fail closed': 'فشل مغلق',
  'Both helpers throw on': 'كلا المساعدين يرمي استثناءً عند',
  '3 · API': '3 · الـAPI',
  'all amounts server-side': 'كل المبالغ على الخادم',
  Method: 'الطريقة',
  Path: 'المسار',
  Purpose: 'الغرض',
  'Published price book': 'قائمة أسعار منشورة',
  'Publish an invoice (label + amount) — store owner only': 'نشر فاتورة (اسم + مبلغ) — لمالك المتجر فقط',
  'Who owns the store (handle only), whether this session is that owner, and the ownership policy':
    'من يملك المتجر (المعرّف فقط)، وهل هذه الجلسة هي المالك، وسياسة الملكية',
  'Payment ledger and totals — store owner only (401 anonymous, 403 another Pioneer)':
    'سجل المدفوعات والإجماليات — لمالك المتجر فقط (401 لغير المسجل، 403 لرائد آخر)',
  'Sandbox demo only: claim an unowned store once. A live deployment configures its owner with':
    'عرض sandbox فقط: طالب بمتجر بلا مالك مرة واحدة. النشر الحقيقي يضبط مالكه بـ',
  'Create an authorization intent: amount, payee, nonce, expiry': 'إنشاء نية تفويض: المبلغ، المستفيد، nonce، الانتهاء',
  'Fetch a sealed receipt': 'جلب إيصال مختوم',
  'Stateless verification of any receipt': 'تحقق بلا حالة من أي إيصال',
  'Finish a payment Pi interrupted; idempotent, and UNKNOWN when it cannot be tied to an intent':
    'إكمال دفعة قاطعها Pi؛ آمن التكرار، وUNKNOWN عندما لا تُربط بنية',
  'Badge data, verified receipts only': 'بيانات الشارة، من الإيصالات المتحققة فقط',
  'Capability matrix': 'مصفوفة القدرات',
  'honest states': 'حالات صادقة',
  Capability: 'القدرة',
  State: 'الحالة',
  'Pi sign-in (server verified)': 'تسجيل الدخول بـPi (متحقَّق على الخادم)',
  'States are literal: LIVE, SANDBOX, BUILT, PLAN_ONLY. Nothing is upgraded for a screenshot.':
    'الحالات حرفية: LIVE، SANDBOX، BUILT، PLAN_ONLY. لا شيء يُرقّى من أجل لقطة شاشة.',
  'Sandbox faults': 'أعطال sandbox',
  'The lab can inject': 'يمكن للمختبر حقن',
  'Open the lab': 'افتح المختبر',
  'checking…': 'جارٍ الفحص…',
  'PiNet publishes a Pi app at': 'ينشر PiNet تطبيق Pi على',
  'reading status…': 'جارٍ قراءة الحالة…',
  Boundaries: 'الحدود',
  'Secrets live in server env only:': 'الأسرار في بيئة الخادم فقط:',
  'Mainnet needs Pi Core Team approval for the incoming multisig wallet.':
    'mainnet يحتاج موافقة Pi Core Team على محفظة multisig الواردة.',
  'MIT code, protected brand, no revenue claim.': 'كود MIT، علامة محمية، بلا ادعاء إيراد.',

  /* ---------------------------------------------------------------- privacy */
  'Privacy policy': 'سياسة الخصوصية',
  'What we store, and what we never touch.': 'ما نخزّنه، وما لا نلمسه أبدًا.',
  'Last updated 4 December 2026 · testnet prototype': 'آخر تحديث 4 ديسمبر 2026 · نموذج testnet',
  'We store': 'ما نخزّنه',
  'We never receive': 'ما لا نستقبله أبدًا',
  'The invoice, the authorization intent (amount, nonce, expiry), the payment id and the transaction id.':
    'الفاتورة، ونية التفويض (المبلغ، nonce، الانتهاء)، ومعرّف الدفعة، ومعرّف المعاملة.',
  'The evidence receipt: the ordered steps, the policy checks and their outcomes.':
    'إيصال الدليل: الخطوات المرتّبة، وفحوص السياسة ونتائجها.',
  'An in-memory session cookie signed with a server key, valid for eight hours.':
    'كوكي جلسة في الذاكرة موقّع بمفتاح خادم، صالح لثماني ساعات.',
  'Your KYC documents, phone number or email address.': 'مستندات KYC أو رقم هاتفك أو بريدك الإلكتروني.',
  'Any ability to move funds: the app approves and completes payments; the Pioneer signs them in the Pi wallet.':
    'أي قدرة على تحريك الأموال: التطبيق يوافق ويكمل المدفوعات؛ والرائد يوقّعها في محفظة Pi.',
  'Retention and deletion': 'الاحتفاظ والحذف',
  'Receipts are kept so a payment can be audited later. In this prototype the ledger is a local file that an operator can delete at any time. A production deployment would publish a retention window and an export endpoint before going live.':
    'تُحفظ الإيصالات ليُراجَع الدفع لاحقًا. في هذا النموذج السجل ملف محلي يمكن للمشغّل حذفه في أي وقت. النشر الإنتاجي سينشر مدة احتفاظ ونقطة تصدير قبل التشغيل.',
  'Third parties': 'الأطراف الثالثة',
  "Pi Network's Platform API receives the access token used to verify a session and the payment ids used to approve and complete payments. No other third party receives data from this prototype.":
    'تستقبل منصة Pi الـaccess token المستخدم للتحقق من الجلسة ومعرّفات الدفعات المستخدمة للموافقة والإكمال. لا طرف ثالث آخر يستقبل بيانات من هذا النموذج.',
  Contact: 'التواصل',
  'CoreGuard Global — the contact address published in the Pi Developer Portal entry for this app.':
    'CoreGuard Global — عنوان التواصل المنشور في مدخل Pi Developer Portal لهذا التطبيق.',

  /* ------------------------------------------- dynamic UI (rendered by JS)
     Status labels, empty states and the panels the page scripts build. The
     MutationObserver looks these up as nodes are inserted. Sentences that the
     page scripts build around <code> tags stay English on purpose: splicing a
     translation into generated markup would reorder the code sample. */
  'VALID — chain and seal match': 'VALID — السلسلة والختم متطابقان',
  'TAMPERED — contents changed after sealing': 'TAMPERED — تغيّر المحتوى بعد الختم',
  'INCOMPLETE — not enough evidence to decide': 'INCOMPLETE — الأدلة لا تكفي للحكم',
  'no checks recorded': 'لا فحوص مسجلة',
  UNCHECKED: 'غير مفحوص',
  'Evidence receipt · after execution': 'إيصال الدليل · بعد التنفيذ',
  'PIAR/1 authorization · before the wallet opened': 'تفويض PIAR/1 · قبل فتح المحفظة',
  Layer: 'الطبقة',
  Network: 'الشبكة',
  'Authorized up to': 'مفوَّض حتى',
  Payee: 'المستفيد',
  Window: 'النافذة',
  'Issuer key': 'مفتاح المُصدر',
  'Receipt digest': 'بصمة الإيصال',
  'Linked from': 'مربوط من',
  LINKED: 'مربوط',
  'LINK BROKEN': 'الربط مكسور',
  'NO LINK STEP': 'لا خطوة ربط',
  Checks: 'الفحوص',
  'Why it matters': 'لماذا يهم',
  'verify this receipt independently →': 'تحقّق من هذا الإيصال بنفسك ←',
  'refused before the wallet opens': 'مرفوضة قبل فتح المحفظة',
  'refused during execution': 'مرفوضة أثناء التنفيذ',
  'No payments yet.': 'لا مدفوعات بعد.',
  'Loading the badge preview…': 'جارٍ تحميل معاينة الشارة…',
  'The badge preview could not load here, so nothing is drawn.': 'تعذّر تحميل معاينة الشارة هنا، لذلك لا يُرسم شيء.',
  'The badge preview could not load here, so nothing is drawn. The snippet below still works in a storefront that can reach this server.':
    'تعذّر تحميل معاينة الشارة هنا، لذلك لا يُرسم شيء. المقتطف أدناه يعمل في واجهة متجر تصل إلى هذا الخادم.',
  'Latest receipt loaded': 'تم تحميل أحدث إيصال',
  'Verifying…': 'جارٍ التحقق…',
  'Loading…': 'جارٍ التحميل…',
  'Attack run failed': 'فشل تشغيل الهجوم',
  'Replay returned the same sealed receipt': 'أعادت الإعادة نفس الإيصال المختوم',
  'Nothing executed yet. Sign in and pay to produce a receipt.': 'لم يُنفَّذ شيء بعد. سجّل الدخول وادفع لإنتاج إيصال.',
  'No receipt yet.': 'لا إيصال بعد.',

  /* ---------------------------------------------------- page copy (sweep 2)
     Found by walking the rendered Arabic pages: strings the static sweep did not
     reach (generated panels, headings inside cards, list items). */
  'No password, no seed phrase, no wallet key ever reaches this app.':
    'لا كلمة مرور، ولا عبارة استرداد، ولا مفتاح محفظة يصل إلى هذا التطبيق أبدًا.',
  'Replay the same callback': 'أعد نفس الاستدعاء',
  'Amount rewritten in flight': 'المبلغ يُعاد كتابته أثناء الطريق',
  'Payee swapped to an attacker wallet': 'المستفيد مُستبدل بمحفظة مهاجم',
  'Duplicate payment for a settled invoice': 'دفعة مكررة لفاتورة مسوّاة',
  'Replayed authorization': 'تفويض مُعاد',
  'Platform still reports pending': 'المنصة ما تزال تُبلغ «قيد الانتظار»',
  'No transaction id in the result': 'لا معرّف معاملة في النتيجة',
  'Verification service unreachable': 'خدمة التحقق غير قابلة للوصول',
  'run →': 'تشغيل ←',
  'funds rerouted': 'تحويل الأموال',
  'double charge': 'خصم مزدوج',
  'stolen intent': 'نية مسروقة',
  'uncertain result': 'نتيجة غير مؤكدة',
  'incomplete evidence': 'أدلة ناقصة',
  'transport failure': 'فشل النقل',
  settled: 'مسوّاة',
  '{n}s ago': 'قبل {n} ث',
  '{n}m ago': 'قبل {n} د',
  '{n}h ago': 'قبل {n} س',
  '{n}d ago': 'قبل {n} ي',
  'Reading the price book needs no account. The payment ledger and every price-book write belong to the store owner — sign in to check whether that is you.':
    'قراءة دفتر الأسعار لا تحتاج حسابًا. سجل المدفوعات وكل كتابة في دفتر الأسعار ملك لصاحب المتجر — سجّل الدخول لتعرف إن كنت أنت.',
  'Rate limits.': 'حدود المعدل.',
  'Retry contract.': 'عقد إعادة المحاولة.',
  'Pi payments (U2A approve + complete)': 'مدفوعات Pi (موافقة U2A + إتمام)',
  'Evidence receipts (hash chain + seal)': 'إيصالات الدليل (سلسلة تجزئة + ختم)',
  'Replay + duplicate protection': 'حماية من الإعادة والتكرار',
  'Retry + resume an interrupted payment': 'إعادة المحاولة واستئناف دفعة منقطعة',
  'Adversarial attack lab': 'مختبر الهجمات العدائية',
  'PiNet hosting + domain proof': 'استضافة PiNet + إثبات النطاق',
  'PiNet subdomain registration': 'تسجيل نطاق فرعي في PiNet',
  'Mainnet settlement': 'التسوية على mainnet',
  'Non-Pioneers may browse; Pi SDK actions are only available inside Pi Browser.':
    'غير الـPioneers يمكنهم التصفح؛ إجراءات Pi SDK متاحة فقط داخل Pi Browser.',
  'No Pi protocol-level interception or protection.': 'لا اعتراض أو حماية على مستوى بروتوكول Pi.',
  'Your Pi password, passphrase, wallet private key or recovery phrase.':
    'كلمة مرور Pi أو عبارة الاسترداد أو المفتاح الخاص للمحفظة أو عبارة الاستعادة.',
  'Rendered from 1 settled receipt on {invoice}.': 'مُستخرجة من إيصال مسوّى واحد على {invoice}.',
  'Rendered from {n} settled receipts on {invoice}.': 'مُستخرجة من {n} إيصالات مسوّاة على {invoice}.',
  'Rendered from settled receipts on {invoice}.': 'مُستخرجة من إيصالات مسوّاة على {invoice}.',
  'Withheld: no settled receipt exists yet for {invoice}, so the badge renders nothing. Pay that invoice from Pay & Verify to turn it on.':
    'مُحتجزة: لا يوجد إيصال مسوّى لـ{invoice} بعد، لذلك لا تعرض الشارة شيئًا. ادفع تلك الفاتورة من «Pay & Verify» لتشغيلها.',

  /* React-era leaf strings surfaced by the TSX prose gate (check-p5). */
  'sha256 chain · HMAC-SHA256': 'سلسلة sha256 · HMAC-SHA256',
  'CoreGuard — Verify · Protect · Empower. Execution Integrity for a Smarter Onchain Future':
    'CoreGuard — تحقّق · احمِ · مكّن. سلامة التنفيذ لمستقبل أذكى على السلسلة.',
  'official brand identity': 'الهوية البصرية الرسمية',
  'No open invoices left — the store owner has to publish a price.':
    'لا فواتير مفتوحة متبقية — على مالك المتجر نشر سعر.',
  'Retry verification': 'إعادة التحقق',
  'Safe to press: the server re-reads the payment and returns the same receipt. It never charges twice.':
    'آمن الضغط عليه: يعيد الخادم قراءة الدفعة ويرجع نفس الإيصال. لا يخصم مرتين أبدًا.',
  'open in verifier →': 'افتح في المدقق ←',
  'steps sealed': 'خطوات مختومة',
  '· received': '· المستلم',
  'WITHOUT THIS LAYER': 'بدون هذه الطبقة',
  'The price book is empty.': 'قائمة الأسعار فارغة.',
  'Verified checkout — 30 days': 'دفع موثّق — 30 يومًا',
  'Run one from Pay & Verify →': 'شغّل واحدة من الدفع والتحقق ←',
  'no activity yet': 'لا نشاط بعد',
  'Verification is stateless: the chain is recomputed from the steps you supplied and the seal is checked with the issuer key. A different server could do the same with the published verification key.':
    'التحقق بلا حالة: تُعاد حسابات السلسلة من الخطوات التي قدمتها ويُفحص الختم بمفتاح المُصدر. يستطيع خادم آخر فعل الشيء نفسه بالمفتاح المنشور.',
  'A PASS proves authorization for this exact intent, never that money moved — execution stays on the evidence receipt.':
    'الـPASS يثبت التفويض لهذه النية بالذات، ولا يثبت أبدًا أن الأموال تحركت — التنفيذ يبقى على إيصال الأدلة.',
  'Run a payment': 'شغّل دفعة',
  'an attack': 'هجومًا',
  'validation key': 'مفتاح التحقق',
  'pinet url': 'رابط pinet',
  'Before paying: unlock your Pi wallet with biometrics if you can, then pay right away — the signing screen that follows belongs to Pi itself, its approval window expires within minutes, and a 24-word passphrase asked for there never reaches this app.':
    'قبل الدفع: افتح محفظة Pi بالبصمة إن أمكن ثم ادفع فورًا — شاشة التوقيع التالية تخص Pi نفسه، ونافذة موافقته تنتهي بعد دقائق، وعبارة الـ24 كلمة التي يطلبها هناك لا تصل إلينا أبدًا.',

  /* Storefront leaves. */
  'Store': 'المتجر',
  'Pioneer store': 'متجر البايونيرز',
  'Share payment proof': 'شارك إثبات الدفع',
  'Copy verifier link': 'انسخ رابط المدقق',
  'Unlocked content': 'المحتوى المفتوح',
  'Copy content': 'انسخ المحتوى',
  'Your digital store in a minute': 'متجرك الرقمي في دقيقة',
  'Sell something': 'بيع حاجة',
  'Publish item': 'انشر العنصر',
  'Your items & sales': 'عناصري ومبيعاتي',
  'Copy buy link': 'انسخ رابط الشراء',
  'Buy with Pi': 'اشترِ بـPi',
  'From Pioneers': 'من البايونيرز',
  'No items yet — publish the first one above.': 'لسه مفيش عناصر — انشر أول واحد فوق.',
  'Be the first to sell here — publish an item on the left.': 'كن أول من يبيع هنا — انشر عنصرًا على الشمال.',
  'Sign in with Pi first — your name goes on the item': 'سجّل دخول بـPi الأول — اسمك سيظهر على العنصر.',
  'Item published — share your buy link': 'تم نشر العنصر — شارك رابط الشراء.',

  /* Sanad / profile / charity leaves. */
  'Sanad': 'سَنَد',
  'Sanad promises': 'سندات ووعود موثقة',
  'Charity box': 'صندوق الصدقة',
  'Trust profile': 'الملف الموثّق',
  'Lent Pi to a Pioneer? Put it on a sanad.': 'سلّفت بايونير Pi؟ حطّه في سَنَد.',
  'My sanads': 'سنداتي',
  'New sanad': 'سَنَد جديد',
  'Create sanad': 'أنشئ السند',
  'Accept sanad': 'اقبل السند',
  'Repay': 'سدّد',
  'Waiting for the borrower to accept': 'بانتظار قبول المدين',
  'Open — repayment pending': 'مفتوح — السداد معلّق',
  'Overdue': 'متأخر',
  'Repaid': 'تم السداد',
  'Cancelled': 'ملغي',
  'A reputation nobody can fake.': 'سمعة محدش يقدر يزورها.',
  'View profile': 'اعرض الملف',
  'Share this profile': 'شارك هذا الملف',
  'Volume settled': 'الحجم المستوي (Pi)',
  'Promises kept on time': 'وعود أوفيت في ميعادها',
  'New — no settled history yet': 'جديد — لا تاريخ مستوي بعد',
  'Settled — real payments on record': 'مستقر — مدفوعات حقيقية مسجلة',
  'Trusted — settled history, promises kept on time': 'موثّق — تاريخ مستوي ووعود أوفيت في ميعادها',
  'Give where everyone can verify.': 'اتبرع حيث يستطيع الجميع التحقق.',
  'Donate with Pi': 'تبرع بـPi',
  'Open a campaign': 'افتح حملة',
  'Open campaign': 'افتح الحملة',
  'donors': 'متبرعين',
  'raised': 'اتجمع',

  /* Sanad-first face + installments + partner leaves. */
  'سلّفت حد Pi؟ خُد سَنَد.': 'سلّفت حد Pi؟ خُد سَنَد.',
  'رجّعهولك؟ السند يتقفل بإيصال': 'رجّعهولك؟ السند يتقفل بإيصال',
  'SANAD · by CoreGuard': 'سَنَد · من CoreGuard',
  'Create a sanad': 'أنشئ سَنَد',
  'See trust profiles': 'شوف ملفات السمعة',
  'One promise layer. Every Pioneer product.': 'طبقة وعود واحدة. منتجات كل بايونير.',
  'Sanad leads; the store, the charity box and trust profiles run on the same receipts.': 'سَنَد يتقدم؛ والمتجر وصندوق الصدقة وملفات السمعة يشتغلوا على نفس الإيصالات.',
  'Documented promises, repaid in Pi': 'وعود موثقة تُسدد بـPi',
  'Open Sanad': 'افتح سَنَد',
  'Visit the store': 'زور المتجر',
  'Open the charity box': 'افتح صندوق الصدقة',
  'Repay in installments': 'السداد على أقساط',
  'One payment': 'دفعة واحدة',
  'installments': 'أقساط',
  'Between installments': 'بين الأقساط',
  'Weekly': 'أسبوعي',
  'Every two weeks': 'كل أسبوعين',
  'Monthly': 'شهري',
  'Documentation limits': 'حدود التوثيق',
  'Active as lender': 'نشط كمُقرض',
  'Active as borrower': 'نشط كمُدين',
  'Open exposure': 'المكشوف المفتوح',
  'Buy in installments': 'اشترِ بالتقسيط',
  'Installment plans': 'خطط التقسيط',
  'settled receipts mark each installment': 'الإيصالات المستوية تعلّم كل قسط',
  'Partner with Sanad': 'شارك سَنَد',
  'Apply to partner': 'قدّم للشراكة',
  'Company / team': 'الشركة / الفريق',
  'Merchant / mall / service': 'تاجر / مول / خدمة',
  'Licensed finance partner': 'شريك تمويل مرخّص',
  'Charity / foundation': 'جمعية خيرية / مؤسسة',
  'Creator / educator': 'صانع محتوى / معلم',
  'Contact email (optional)': 'بريد التواصل (اختياري)',
  'What do you want to pilot?': 'تحب تجرّب إيه؟',
  'Pay installment': 'ادفع القسط',
  'waiting': 'في الانتظار',
  'overdue': 'متأخر',

  'Sanad is the documented promise between Pioneers: who owes what, by when — acknowledged by both Pi identities, repaid in Pi, and closed only by a sealed receipt. No screenshots, no "I never received it". Underneath sits the same CoreGuard engine: authorization before the wallet opens, fail-closed verdicts, receipts anyone can replay.': 'سَنَد هو الوعد الموثق بين البايونيرز: مين مديون بكام، وإمتى — باعتراف الهويتين، وسداد بـPi، وإغلاق بإيصال مختوم فقط. لا سكرين شوت ولا «ما استلمتش». وتحته نفس محرك CoreGuard: تفويض قبل فتح المحفظة، وأحكام مغلقة الفشل، وإيصالات قابلة لإعادة التحقق.',
  'Lending between Pioneers, in one payment or in installments — acknowledged by both identities, closed only by settled receipts.': 'إقراض بين البايونيرز، بدفعة واحدة أو أقساط — باعتراف الهويتين، ويُغلق فقط بإيصالات مستوية.',
  'Pioneer storefront': 'متجر البايونيرز',
  "Sell digital items for Pi — unlock only for the buyer who paid, or spread the purchase across installments inside the seller's own plan.": 'بيع عناصر رقمية بـPi — تُفتح للمشتري الدافع فقط، أو قسّط الشراء داخل خطة البائع نفسها.',
  'Donations settle as receipts; the public ledger is recomputed from them on every view. Nobody edits the total.': 'التبرعات تُسوّى بإيصالات؛ والسجل العام يُعاد حسابه منها عند كل عرض. لا أحد يحرر الرقم.',
  'Partner type': 'نوع الشريك',
  'Applications are recorded under your verified Pi identity. No partnership, funding or guarantee is promised by applying.': 'الطلبات تُسجل بهويتك الموثقة من Pi. لا شراكة ولا تمويل ولا ضمان يُوعَد به بمجرد التقديم.',

  /* Partners, late terms, circles leaves. */
  'القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر': 'القيمة الحقيقية في الاستخدام اليومي المستدام، وليست في السعر',
  'For merchants, malls, apps and companies — inside Pi’s ecosystem or beyond it: your customers become Pioneers who pay, borrow on sanads, save in circles and donate, all denominated in Pi and all proven by receipts. Partners keep the sale; CoreGuard keeps the record.': 'للتجار والمولات والتطبيقات والشركات — داخل منظومة Pi أو خارجها: عملاؤك يبقوا بايونيرز يدفعوا ويستلفوا بسندات ويحوشوا في جمعيات ويتبرعوا، كل ده بالـPi وكل ده مثبت بالإيصالات. الشركاء يحتفظوا بالبيع؛ وCoreGuard تحتفظ بالسجل.',
  'Real value is sustainable daily use, not price. Pioneers pay, borrow on sanads, save in circles and donate — all in Pi, all receipt-proven. Your customers, our record.': 'القيمة الحقيقية في الاستخدام اليومي المستدام لا في السعر. البايونيرز يدفعوا ويستلفوا بسندات ويحوشوا ويتبرعوا — كل ده بـPi وكل ده مثبت بالإيصالات. عملاؤك، وسجلنا.',
  'Late charge agreed between you (%)': 'رسم التأخير المتفق عليه بينكم (%)',
  'Late charge starts after': 'رسم التأخير يبدأ بعد',
  '7 days': '7 أيام',
  '1 month (no late fee inside the month)': 'شهر (بدون رسم تأخير داخل الشهر)',
  '2 months': 'شهرين',
  '3 months': '3 شهور',
  '6 months': '6 شهور',
  '1 year': 'سنة',
  '2 years': 'سنتين',
  '3 years': '3 سنين',
  'Digital acknowledgment': 'الإقرار الرقمي',
  'Copy acknowledgment': 'انسخ الإقرار',
  'Daily': 'يوميًا',
  'Savings circles': 'جمعيات التحويش',
  'Open commitments — documentary, not a wallet': 'الالتزامات المفتوحة — توثيقية، مش محفظة',
  'Owes on open sanads': 'مديون به في سندات مفتوحة',
  'Owed to them on sanads': 'المستحق له في سندات',
  'Start a circle': 'ابدأ جمعية',
  'Create circle': 'أنشئ الجمعية',
  'My circles': 'جمعياتي',
  'Round': 'الجولة',
  'Open round': 'افتح الجولة',
  'Circle name': 'اسم الجمعية',
  'Members — Pi usernames, one per line': 'الأعضاء — أسماء Pi، كل اسم في سطر',
  'Contribution per round (Pi)': 'المساهمة في كل جولة (Pi)',
  'Rounds (leave empty = one per member)': 'الجولات (اتركها فارغة = جولة لكل عضو)',
  'Round interval': 'فاصل الجولات',

  /* Partner plan table leaves. */
  'Short': 'قصير',
  'Medium': 'متوسط',
  'Long': 'طويل',
  'Group savings': 'جمعية تحويش',
  'Length': 'المدة',
  'Cost shape': 'شكل التكلفة',
  '7 / 14 / 30 days': '7 / 14 / 30 يومًا',
  'Small fixed service fee, shown before signing': 'رسم خدمة ثابت صغير، يظهر قبل التوقيع',
  '7 days – 2 months': '7 أيام – شهرين',
  '0% inside the window, or a fixed fee — disclosed upfront': '0% داخل النافذة أو رسم ثابت — مُفصح عنه مقدمًا',
  '3 / 6 months': '3 / 6 شهور',
  'Fixed service fee, total cost shown before signing': 'رسم خدمة ثابت، والتكلفة الكلية تظهر قبل التوقيع',
  '1 / 2 / 3 years': '1 / 2 / 3 سنوات',
  'Higher fee and more security (collateral / guarantor / reserve)': 'رسم أعلى وأمان أكبر (ضمان / كفيل / احتياطي)',
  '6 / 12 / 24 / 36 months': '6 / 12 / 24 / 36 شهرًا',
  'Fixed contribution, payout order fixed in the record': 'مساهمة ثابتة وترتيب صرف مثبت في السجل',
  'Two models, never mixed: merchant-funded plans (the merchant carries the credit risk; CoreGuard documents, schedules and records) start here. Platform-funded credit only ever runs through a licensed partner with capital and reserves. No default is ever promised to be zero — security means collateral, limits, reminders and enforceable records, stated plainly.': 'نموذجان لا يختلطان: خطط يموّلها التاجر (التاجر يتحمل مخاطر الائتمان؛ وCoreGuard توثّق وتجدول وتسجل) تبدأ هنا. والائتمان المموّل من المنصة لا يعمل إلا عبر شريك مرخّص برأس مال واحتياطيات. لا نَعِد أبدًا بانعدام التعثر — الأمان يعني ضمانات وحدودًا وتذكيرات وسجلات قابلة للإنفاذ، بصورة صريحة.',

  /* Platform revenue leaves. */
  "For merchants, malls, apps and companies — inside Pi's ecosystem or beyond it: your customers become Pioneers who pay, borrow on sanads, save in circles and donate, all denominated in Pi and all proven by receipts. Partners keep the sale; CoreGuard keeps the record.": 'للتجار والمولات والتطبيقات والشركات — داخل منظومة Pi أو خارجها: عملاؤك يبقوا بايونيرز يدفعوا ويستلفوا بسندات ويحوشوا في جمعيات ويتبرعوا، كل ده بالـPi وكل ده مثبت بالإيصالات. الشركاء يحتفظوا بالبيع؛ وCoreGuard تحتفظ بالسجل.',
  'Platform revenue': 'إيرادات المنصة',
  'owner only': 'للمالك فقط',
  'Service fees in Pi — store commission': 'رسوم خدمة بـPi — عمولة المتجر',
  '% on settled sales, sanad issuance': '% على المبيعات المستوية، وإصدار السند',
  'per accepted promise. Charity donations are always fee-free. Accruals become cash only when the debtor pays the settlement invoice.': 'لكل وعد مقبول. تبرعات الصدقة دائمًا بدون رسوم. والتراكمات لا تصير نقدًا إلا عندما يدفع المدين فاتورة التسوية.',
  'Accrued (unsettled)': 'المتراكم (غير مسوّى)',
  'Settled in Pi': 'المسوّى بـPi',
  'Username whose fees to settle': 'اسم المستخدم المطلوب تسوية رسومه',
  'Pioneer username to settle': 'اسم بايونير لتسوية رسومه',
  'Create settlement invoice': 'أنشئ فاتورة التسوية',

  /* Receipt-Backed Security leaves. */
  'Accept Pi. Offer a payment plan. Get settled in Pi.': 'اقبل Pi. اعرض خطة دفع. واستلم بالـPi.',
  'Buy what you need today. Pay in Pi over time.': 'اشترِ احتياجك اليوم. وادفع بالـPi على مهل.',
  'Plans your customers can actually finish': 'خطط عملاؤك يقدروا يخلصوها فعلًا',
  'Installment calculator': 'حاسبة الأقساط',
  'Purchase amount (Pi)': 'مبلغ الشراء (Pi)',
  'Plan length': 'مدة الخطة',
  'total cost stays': 'التكلفة الكلية تفضل',
  'Receipt-Backed Security': 'ضمان الإيصالات',
  'Security stack — how partners are protected': 'منظومة الأمان — كيف يُحمى الشركاء',
  'Purpose': 'الغرض',
  'Personal loan between Pioneers': 'سلفة بين بايونيرين',
  'Study fees': 'رسوم دراسة',
  'Vehicle': 'سيارة',
  'Guarantor Pi username (required above 500 Pi, and for study / vehicle)': 'اسم كفيل Pi (إلزامي فوق 500 Pi، وللدراسة/السيارة)',
  'Governing law for the arbitration clause (optional)': 'القانون الحاكم لبند التحكيم (اختياري)',
  'Accept as guarantor': 'اقبل ككفيل',
  'Record reminder': 'سجّل تذكير',
  'Pay collateral deposit': 'ادفع وديعة الضمان',
  'Guarantee fund': 'صندوق الضمان',
  'Cover a missed share from the fund': 'غطِّ حصة فائتة من الصندوق',
  'Pay guarantee deposit': 'ادفع وديعة الضمان',
  'Daily · 7 days': 'يومي · 7 أيام',
  'Daily · 14 days': 'يومي · 14 يومًا',
  'Daily · 30 days': 'يومي · 30 يومًا',
  'Short · 1 month, 0% window': 'قصير · شهر، نافذة 0%',
  'Short · 2 months': 'قصير · شهرين',
  'Medium · 3 months': 'متوسط · 3 شهور',
  'Medium · 6 months': 'متوسط · 6 شهور',
  'Long · 1 year': 'طويل · سنة',
  'Long · 2 years': 'طويل · سنتين',
  'Long · 3 years': 'طويل · 3 سنين',

  /* Phase 2-3 leaves. */
  'Reserve allocation': 'تخصيص الاحتياطي',
  'Eligibility preview': 'معاينة الأهلية',
  'indicative · not an approval': 'إرشادي · ليس موافقة',
  'Check indicative limit': 'افحص الحد الإرشادي',
  'Within indicative limit': 'داخل الحد الإرشادي',
  'Not eligible yet': 'غير مؤهل بعد',
  'Pilot metrics': 'مقاييس التجريبي',
  'Facility — study, vehicle, or a bigger purchase': 'تسهيل — دراسة أو سيارة أو شراء أكبر',
  'Open facility': 'افتح التسهيل',
  'Pay tranche': 'ادفع الشريحة',
  'tranches': 'شرائح',
  'Purchase from a merchant': 'شراء من تاجر',
  'Your legal name (optional, for the acknowledgment)': 'اسمك القانوني (اختياري، للإقرار)',
  'Security agreed (optional)': 'الضمان المتفق عليه (اختياري)',
  'Close': 'إغلاق',
  '% of settled fees =': '% من الرسوم المسوّاة =',
  '— informational; real reserves are partner-held.': '— معلوماتي؛ الاحتياطيات الحقيقية لدى الشريك.',
};

/* Blocks whose English HTML mixes prose with inline <code> / <strong>. Kept as
   HTML because translating the text nodes separately would move the markup. */
export const AR_HTML: Record<string, string> = {
  'home.hero.title': 'كل دفعة Pi،<br><span class="accent">بإيصال يثبت<br>نفسه.</span>',
  'home.lede':
    'يقف CoreGuard Verify بين الرائد ومحفظة التاجر. يوافق الخادم على الدفعة مقابل قائمة أسعار منشورة، وتستقرها السلسلة، ويُختَم التسلسل كله في <strong>إيصال دليل</strong> — يستطيع أي أحد إعادة التحقق منه دون الثقة بنا.',
  'home.statement':
    '<strong>ما ليس هذا.</strong> ليس منتجًا على mainnet. لا إيراد، ولا عملاء، ولا شراكة. تطبيق Pi مسجّل على testnet؛ وmainnet يحتاج موافقة Pi Core Team على محفظة multisig الواردة. إلى أن يتحقق ذلك، كل ادعاء في هذا الموقع محدود بتدفق testnet عامل وأدلة قابلة للتكرار.',
  'pay.identity':
    'الخادم يقرّر من أنت. فقط <code class="mono">uid</code> واسم مستخدم محدودان بالتطبيق يدخلان الجلسة — لا مفتاح محفظة ولا عبارة استرداد.',
  'pay.sandbox':
    '<strong>ملاحظة sandbox.</strong> عندما لا تُضبط بيانات اعتماد Pi، يستخدم التطبيق سجلًا محليًا حتميًا ويقول ذلك. لا يتحرك Pi حقيقي، ولا شيء هنا ادعاء mainnet.',
  'attack.note':
    'اقرأ هذا بأمانة. هذه الهجمات تُشغَّل على مسار sandbox بأعطال مُحقَنة. تُثبت منطق السياسة والإيصال، لا حادثة mainnet حقيقية. كل نتيجة تعلن المسار الذي جاءت منه.',
  'pay.replay':
    'عرض sandbox: يعيد إرسال نفس <code>paymentId</code> لإثبات أن الإعادة لا تخصم ولا ترفض مرتين.',
  'developers.session':
    'استبدل access token من Pi بجلسة متحقَّقة (يستدعي الخادم <code>GET /v2/me</code>)',
  'developers.authorize': 'قرار السياسة، ثم <code>/v2/payments/:id/approve</code> عند ALLOW',
  'developers.complete': 'أعد قراءة الدفعة وقارنها بالنية، ثم <code>/v2/payments/:id/complete</code>',
  'developers.intro':
    'لديك بالفعل تدفق دفع Pi: <code class="mono">onReadyForServerApproval</code> يصل إلى خادمك، ثم <code class="mono">onReadyForServerCompletion</code> يفعل ذلك. يستبدل CoreGuard جسم هذين المعالجين. لا يتغير شيء آخر في تطبيقك.',
  'developers.failclosed':
    'كلا المساعدين يرمي استثناءً عند <strong>BLOCK</strong> وعند <strong>UNKNOWN</strong>. تطبيق ينسى معالجة الاستثناء لا يمكن أن يستقر بالخطأ.',
  'merchant.refuse':
    '<strong>لماذا الرفض بدل الاسترداد؟</strong> المحاولة المرفوضة تكلّف تذكرة دعم. الاسترداد يكلّف ثقة وسيولة ووقتًا. الرفض يحدث قبل فتح المحفظة، فلا تتحرك أموال أبدًا.',
  'privacy.weStore':
    'معرّف Pi المحدود بالتطبيق <code class="mono">uid</code> واسم المستخدم، كما تعيدهما واجهة منصة Pi.',
};

const STORAGE_KEY = 'cg_lang';
export const SUPPORTED = ['en', 'ar'] as const;
export type Lang = (typeof SUPPORTED)[number];
const RTL = new Set<string>(['ar']);

const norm = (text: unknown): string => String(text ?? '').replace(/\s+/g, ' ').trim();
// `.receipt` is a monospace artifact; translating it produces a bidi jumble,
// so it stays LTR English like `pre` and `.mono` (unchanged from the vanilla port).
const SKIP = 'pre, code, script, style, textarea, .mono, .receipt, [data-no-i18n]';
const ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

interface Original { text?: string; attrs: Record<string, string> }
const originals = new Map<Element, Original>();
let observer: MutationObserver | null = null;
let applying = false;
let lang: Lang = 'en';

export const currentLang = (): Lang => lang;
export const t = (text: string): string => (lang === 'ar' ? AR[norm(text)] || text : text);
export const tf = (key: string, vars: Record<string, string | number> = {}): string => {
  const template = lang === 'ar' ? AR[norm(key)] || key : key;
  return template.replace(/\{(\w+)\}/g, (all, name: string) => String(vars[name] ?? all));
};

function saveOriginal(el: Element): Original {
  let entry = originals.get(el);
  if (entry) return entry;
  entry = { attrs: {} };
  if (!el.hasAttribute('data-i18n-html')) entry.text = el.textContent ?? undefined;
  for (const name of ATTRS) {
    const v = el.getAttribute(name);
    if (v !== null) entry.attrs[name] = v;
  }
  originals.set(el, entry);
  return entry;
}

function translateElement(el: Element): void {
  if (el.closest(SKIP)) return;
  if (!el.hasAttribute('data-i18n-html') && el.closest('[data-i18n-html]')) return;

  const htmlKey = el.getAttribute('data-i18n-html');
  if (htmlKey) {
    if (!AR_HTML[htmlKey]) return;
    saveOriginal(el);
    if (el.innerHTML !== AR_HTML[htmlKey]) el.innerHTML = AR_HTML[htmlKey];
    return;
  }

  for (const name of ATTRS) {
    const attr = el.getAttribute(name);
    if (attr === null) continue;
    const key = norm(attr);
    if (!AR[key]) continue;
    saveOriginal(el);
    el.setAttribute(name, AR[key]);
  }

  if (el.children.length > 0) return;
  const raw = el.textContent ?? '';
  const key = norm(raw);
  if (!key || !AR[key]) return;
  saveOriginal(el);
  if (raw !== AR[key]) el.textContent = AR[key];
}

function translateTree(root: Element): void {
  applying = true;
  try {
    translateElement(root);
    for (const el of root.querySelectorAll('*')) translateElement(el);
  } finally {
    applying = false;
  }
}

function observe(): void {
  if (observer) return;
  observer = new MutationObserver((records) => {
    if (applying || lang !== 'ar') return;
    applying = true;
    try {
      for (const record of records) {
        if (record.type === 'characterData') {
          const el = record.target.parentElement;
          if (el && !el.closest(SKIP)) translateElement(el);
          continue;
        }
        for (const node of record.addedNodes) {
          if (node.nodeType === 3) {
            const el = node.parentElement;
            if (el && !el.closest(SKIP)) translateElement(el);
          } else if (node.nodeType === 1) {
            const el = node as Element;
            if (el.closest(SKIP)) continue;
            translateElement(el);
            for (const child of el.querySelectorAll('*')) translateElement(child);
          }
        }
      }
    } finally {
      applying = false;
    }
  });
  if (document.body) observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

/** Persist and reload: reload lets React re-render in the new language. */
export function setLang(next: string): void {
  const value: Lang = (SUPPORTED as readonly string[]).includes(next) ? (next as Lang) : 'en';
  try { localStorage.setItem(STORAGE_KEY, value); } catch { /* private mode */ }
  const url = new URL(location.href);
  url.searchParams.delete('lang');
  location.href = url.pathname + url.search + url.hash;
}

function detect(): Lang {
  let fromQuery: string | null = null;
  let stored: string | null = null;
  try { fromQuery = new URLSearchParams(location.search).get('lang'); } catch { fromQuery = null; }
  try { stored = localStorage.getItem(STORAGE_KEY); } catch { stored = null; }
  const picked = String(fromQuery || stored || 'en').toLowerCase();
  return (SUPPORTED as readonly string[]).includes(picked) ? (picked as Lang) : 'en';
}

/**
 * Called once after the React root mounts. Arabic is layered over the
 * rendered DOM exactly as the vanilla build did; React re-renders write
 * fresh English text nodes, which the observer re-translates.
 */
export function initI18n(): Lang {
  lang = detect();
  document.documentElement.lang = lang;
  document.documentElement.dir = RTL.has(lang) ? 'rtl' : 'ltr';
  if (lang === 'ar' && document.body) {
    translateTree(document.body);
    observe();
  }
  return lang;
}
