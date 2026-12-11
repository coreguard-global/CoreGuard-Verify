/* How BNPL works: the Pioneer path, the partner gateway, repayment controls,
 * the settlement model (buyers pay Pi only) and the honest limits.
 * Copy is local to this page so the global dictionary stays small. */

import React, { useEffect, useState } from 'react';
import { PageChrome } from '../components/Layout';
import { currentLang, onLangChange } from '../lib/i18n';

interface Step {
  t: string;
  s: string;
}
interface QA {
  q: string;
  a: string;
}
interface Copy {
  eyebrow: string;
  h1a: string;
  h1b: string;
  lede: string;
  pioneerCta: string;
  partnerCta: string;
  note: string;
  pioneers: {
    title: string;
    intro: string;
    steps: Step[];
    seeTitle: string;
    seePill: string;
    see: string[];
  };
  late: {
    title: string;
    intro: string;
    steps: string[];
    boxTitle: string;
    boxPill: string;
    box: string;
  };
  partners: {
    title: string;
    intro: string;
    settlement: Step[];
    activate: string;
    steps: Step[];
    why: string;
    whyPill: string;
    benefits: Array<[string, string]>;
  };
  guarantees: {
    title: string;
    intro: string;
    before: string;
    beforeItems: string[];
    after: string;
    afterItems: string[];
    close: string;
  };
  tech: {
    title: string;
    intro: string;
    cards: Step[];
  };
  faq: {
    title: string;
    items: QA[];
  };
  cta: {
    pill: string;
    title: string;
    body: string;
    apply: string;
    try: string;
  };
}

const EN: Copy = {
  eyebrow: 'INSTALLMENTS IN PI · END TO END',
  h1a: 'From sign-in to settled.',
  h1b: 'One plan, one record.',
  lede: 'A plain guide for Pioneers who want to pay over time, and for partners who want to add the installment gateway without becoming a bank.',
  pioneerCta: 'I am a Pioneer',
  partnerCta: 'I am a partner',
  note: 'Testnet prototype · no revenue, customers or partners claimed',
  pioneers: {
    title: 'For Pioneers: buy now, pay in Pi',
    intro:
      'You need a Pi account and Pi Browser. You do not need a card, a bank account or a credit history with us. The plan itself is the commitment.',
    steps: [
      {
        t: 'Activate with Pi',
        s: 'Open the app in Pi Browser and sign in with the official Pi SDK. Your Pi identity is the account. There is no separate password and no card.',
      },
      {
        t: 'Pick the item and the plan',
        s: 'At any partner checkout with the widget, choose 2, 4, 6 or 12 payments. The card shows the total, the service fee and the most Pi each tranche can ever cost.',
      },
      {
        t: 'Confirm one binding plan',
        s: 'The server issues the schedule, not the browser. One purchase, one plan, one receipt chain. The partner delivers the item or service.',
      },
      {
        t: 'Pay the tranches in Pi',
        s: 'Each payment settles in Pi and is sealed in a receipt. Reminders arrive before the due date. Your passport records every settled tranche.',
      },
    ],
    seeTitle: 'What you see before you sign',
    seePill: 'NO SURPRISES',
    see: [
      'Total cost, service fee, number of tranches and due dates.',
      'The worst-case Pi amount per tranche at the floor price.',
      'The partner, the item and the refund route.',
      'The late-charge term and the grace window, in writing.',
    ],
  },
  late: {
    title: 'If a payment is late, or someone tries to evade',
    intro: 'Evasion has no return. The controls are boring on purpose, and every step is recorded.',
    steps: [
      'A reminder goes out before the due date. A short grace window is written into the plan.',
      'The plan freezes. No new installment plan opens while anything is overdue.',
      'A fixed share of every verified sale at a partner is intercepted and pays the debt first.',
      'The named guarantor covers the first loss before the platform does.',
      'Past the grace window, contradictory evidence can produce DEFAULT_EVIDENCED. Missing evidence stays UNKNOWN_HOLD, never a default.',
      'The portable passport carries the record to every lender, offline. Disputes have a recorded path.',
    ],
    boxTitle: 'What we do not guarantee',
    boxPill: 'NOT GUARANTEED',
    box: 'We do not promise that every borrower repays, a fixed fiat value for Pi, payment in a systemic collapse, lending by CoreGuard, mainnet, an audit, revenue or partners.',
  },
  partners: {
    title: 'For partners: add installments, keep your currency',
    intro:
      'You bring the product or service. We bring Pi buyers, the plan engine, the repayment controls and the receipts. When a licensed partner is live, it brings the capital.',
    settlement: [
      {
        t: 'The buyer pays Pi only',
        s: 'Every installment is denominated and settled in Pi. This is not optional and not converted at checkout.',
      },
      {
        t: 'Designed to be paid at origination',
        s: 'When a licensed partner is live, the partner is designed to be paid at origination. The partner does not wait months for the buyer, and does not carry Pi price risk.',
      },
      {
        t: 'Settlement is in your currency',
        s: 'The partner can settle in Pi, cash or a local currency. Accepting Pi directly is welcome, but it is not required to use the gateway.',
      },
    ],
    activate: 'Activate the gateway in five steps',
    steps: [
      {
        t: 'Apply and verify the business',
        s: 'Company name, beneficial owner, country and sanctions attestation. Merchant and finance partners go through KYB before a pilot.',
      },
      {
        t: 'Agree the commercial terms',
        s: 'Settlement currency, merchant discount, plan presets, refund and dispute rules. The total buyer cost is disclosed before signing.',
      },
      {
        t: 'Test in the sandbox',
        s: 'Use the sandbox key to mount the widget and the quote API. Run a plan, a repayment and a refusal before real money is involved.',
      },
      {
        t: 'Embed one snippet',
        s: 'Add the script and one div. Set brandName, brandColor and logoUrl. No keys and no custody in the browser widget.',
      },
      {
        t: 'Go live with the checklist',
        s: 'Publish the disclosures, support route, refund policy and, when a licensed partner is live, the licensed partner for your country. Then enable the checkout.',
      },
    ],
    why: 'Why a partner adds the gateway',
    whyPill: 'PARTNER CASE',
    benefits: [
      ['More completed checkouts', 'Installments remove the “not this month” objection without discounting the item.'],
      ['No Pi price risk', 'When a licensed partner is live, you are designed to be paid at origination. The collar and reserve absorb normal volatility.'],
      ['White-label surface', 'Your name, colour and logo on the card. CoreGuard stays the proof layer.'],
      ['One integration', 'One snippet for a site or app, plus an API for custom checkouts and ERPs.'],
      ['Receipts, not promises', 'Every plan and payment is evidence a third party can verify without trusting us.'],
      ['A pilot, not a leap', 'Start with one checkout, one market and measured repayment before scaling.'],
    ],
  },
  guarantees: {
    title: 'How the partner gets paid, and how repayment is enforced',
         intro:
      'The partner is designed to be paid at origination when a licensed partner is live. CoreGuard does not lend and does not hold customer Pi.',
    before: 'Before origination',
    beforeItems: [
      'Business verification and sanctions attestation.',
      'Collateral or deposit where the risk model requires one.',
      'Limits set by settled history, not by claims.',
      'First-loss reserve and, where claimed, real insurance in writing.',
    ],
    after: 'After origination',
    afterItems: [
      'Revenue intercept on every verified sale.',
      'Guarantor first loss and a named reserve holder.',
      'Freeze, no new plans and a portable default record.',
      'Origination pauses when the reserve is thin.',
    ],
    close:
      'This is protection, not a zero-loss promise. A systemic collapse can exhaust the reserve. Any residual is reported to the micro-unit, and the partner sees the limit before the plan opens.',
  },
  tech: {
    title: 'The technology, without the fog',
    intro: 'Four pieces do the work. Each one can be checked.',
    cards: [
      {
        t: 'Value-denominated plan',
        s: 'The debt is value, not a fixed Pi number. A 20% collar sets the floor and cap. The buyer sees the maximum Pi per tranche at signing.',
      },
      {
        t: 'One shared plan engine',
        s: 'The server quote and the widget preview call the same function. The number on the card is the number the server issues.',
      },
      {
        t: 'Evidence receipts',
        s: 'Plans, payments and refusals are chained and sealed. A stranger can verify a receipt without an account or our server.',
      },
      {
        t: 'Soroban escrow, testnet',
        s: 'The same collar runs as a Soroban contract: value plans, reserve top-ups, evident default and batch processing. It is a testnet build, not an audited mainnet deployment.',
      },
    ],
  },
  faq: {
    title: 'Straight answers',
    items: [
      {
        q: 'Is BNPL live on mainnet?',
        a: 'No. It is a testnet prototype. Disbursement needs a licensed partner in the launch country, and mainnet needs Pi Core Team approval. Plans are indicative until that partner disburses.',
      },
      {
        q: 'Do buyers need to accept Pi as a merchant?',
        a: 'Buyers always pay their installments in Pi. The partner does not need to accept Pi directly: settlement can be in cash or a local currency through the licensed partner. If the partner wants to accept Pi too, that works.',
      },
      {
        q: 'What if Pi crashes during the plan?',
        a: 'Inside the 20% band the Pi amount floats. Below the floor the buyer pays no more than the maximum shown at signing, and the reserve tops the seller up. A systemic collapse can still leave a loss; that residual is reported, not hidden.',
      },
      {
        q: 'What happens if a buyer never pays?',
        a: 'The plan freezes, new credit stops, revenue is intercepted, the guarantor covers first loss and the passport records the default. When a licensed partner is live, the partner was funded at origination. No system can promise zero loss.',
      },
      {
        q: 'How is this different from Sanad?',
        a: 'Sanad records a promise between two people, such as a loan to a friend. BNPL is an installment plan at a partner checkout. They share the receipt engine, but they are different products.',
      },
    ],
  },
  cta: {
    pill: 'START SMALL',
    title: 'One checkout. One market. One measured pilot.',
    body: 'Bring a product or a store. We will test the plan, the repayment and the receipts with you.',
    apply: 'Apply as a partner',
    try: 'Try the widget',
  },
};

const AR: Copy = {
  eyebrow: 'تقسيط بالـPi · من البداية إلى النهاية',
  h1a: 'من تسجيل الدخول إلى السداد.',
  h1b: 'خطة واحدة، سجل واحد.',
  lede: 'دليل واضح للرواد الذين يريدون الدفع على أقساط، وللشركاء الذين يريدون إضافة بوابة التقسيط دون أن يصبحوا بنكًا.',
  pioneerCta: 'أنا رائد',
  partnerCta: 'أنا شريك',
  note: 'نموذج تجريبي على testnet · لا ندّعي إيرادًا أو عملاء أو شركاء',
  pioneers: {
    title: 'للرواد: اشترِ الآن، وادفع بالـPi',
    intro:
      'تحتاج حساب Pi ومتصفح Pi. لا تحتاج بطاقة أو حسابًا بنكيًا أو سجلًا ائتمانيًا عندنا. الخطة نفسها هي الالتزام.',
    steps: [
      {
        t: 'فعّل بحساب Pi',
        s: 'افتح التطبيق في متصفح Pi وسجّل الدخول عبر SDK Pi الرسمي. هوية Pi هي الحساب. لا كلمة مرور منفصلة ولا بطاقة.',
      },
      {
        t: 'اختر المنتج والخطة',
        s: 'عند أي شريك فيه الودجت، اختر 2 أو 4 أو 6 أو 12 دفعة. تعرض البطاقة الإجمالي ورسوم الخدمة وأقصى Pi لكل قسط.',
      },
      {
        t: 'أكّد خطة واحدة ملزمة',
        s: 'الخادم يصدر الجدول، لا المتصفح. شراء واحد، خطة واحدة، سلسلة إيصالات واحدة. والشريك يسلّم المنتج أو الخدمة.',
      },
      {
        t: 'ادفع الأقساط بالـPi',
        s: 'كل دفعة تُسوّى بالـPi وتُختم بإيصال. تصلك تذكيرات قبل موعد الاستحقاق. وجواز السداد يسجل كل قسط مسدد.',
      },
    ],
    seeTitle: 'ما تراه قبل التوقيع',
    seePill: 'بلا مفاجآت',
    see: [
      'التكلفة الإجمالية ورسوم الخدمة وعدد الأقساط ومواعيدها.',
      'أقصى مبلغ Pi لكل قسط عند سعر الأرضية.',
      'الشريك والمنتج وطريق الاسترداد.',
      'شرط التأخير ومهلة السماح، مكتوبين.',
    ],
  },
  late: {
    title: 'إذا تأخر الدفع أو حاول أحد الهروب',
    intro: 'الهروب لا مردود له. الضوابط واضحة عمدًا، وكل خطوة مسجلة.',
    steps: [
      'يُرسل تذكير قبل موعد الاستحقاق. ومهلة سماح قصيرة مكتوبة في الخطة.',
      'تُجمّد الخطة. لا تُفتح خطة تقسيط جديدة ما دام هناك تأخير.',
      'تُعترض نسبة ثابتة من كل بيع موثق عند الشريك وتُسدد الدين أولًا.',
      'الضامن المسمى يغطي الخسارة الأولى قبل المنصة.',
      'بعد مهلة السماح، يمكن للأدلة المتناقضة أن تنتج DEFAULT_EVIDENCED. غياب الدليل يبقى UNKNOWN_HOLD، وليس تعثرًا.',
      'جواز السداد المحمول ينقل السجل إلى كل ممول، دون اتصال. وللنزاعات مسار مسجل.',
    ],
    boxTitle: 'ما لا نضمنه',
    boxPill: 'غير مضمون',
    box: 'لا نعد بأن كل مقترض سيسدد، ولا بقيمة نقدية ثابتة للـPi، ولا بالدفع عند انهيار شامل، ولا بالإقراض من CoreGuard، ولا بالشبكة الرئيسية أو التدقيق أو الإيراد أو الشركاء.',
  },
  partners: {
    title: 'للشركاء: أضف التقسيط واحتفظ بعملتك',
    intro:
      'أنت تجلب المنتج أو الخدمة. نحن نجلب مشتري Pi ومحرك الخطة وضوابط السداد والإيصالات. وعند وجود شريك مرخّص، يجلب رأس المال.',
    settlement: [
      {
        t: 'المشتري يدفع Pi فقط',
        s: 'كل قسط مقوّم ومسوّى بالـPi. هذا ليس اختياريًا ولا يُحوَّل عند الدفع.',
      },
      {
        t: 'مصمّم للدفع عند الإنشاء',
        s: 'عند وجود شريك مرخّص، يكون الشريك مصمّمًا للدفع عند الإنشاء. لا ينتظر الشريك أشهرًا، ولا يحمل مخاطر سعر Pi.',
      },
      {
        t: 'التسوية بعملتك',
        s: 'يمكن للشريك التسوية بالـPi أو الكاش أو عملة محلية. قبول Pi مباشرة مرحب به، لكنه ليس شرطًا.',
      },
    ],
    activate: 'فعّل البوابة في خمس خطوات',
    steps: [
      {
        t: 'تقدّم وتحقق من النشاط',
        s: 'اسم الشركة، المالك المستفيد، البلد، وإقرار العقوبات. شركاء التجارة والتمويل يمرون بـKYB قبل التجربة.',
      },
      {
        t: 'اتفق على الشروط التجارية',
        s: 'عملة التسوية، خصم التاجر، قوالب الخطط، الاسترداد والنزاعات. تكلفة المشتري الكاملة تُعلن قبل التوقيع.',
      },
      {
        t: 'اختبر في بيئة الاختبار',
        s: 'استخدم مفتاح الاختبار لتركيب الودجت وواجهة الاقتباس. جرّب خطة وسدادًا ورفضًا قبل أي مال حقيقي.',
      },
      {
        t: 'ركّب مقتطفًا واحدًا',
        s: 'أضف السكربت وعنصر div واحدًا. اضبط brandName وbrandColor وlogoUrl. لا مفاتيح ولا حفظ أموال في المتصفح.',
      },
      {
        t: 'انطلق بقائمة التحقق',
        s: 'انشر الإفصاحات ومسار الدعم وسياسة الاسترداد، وعند وجود شريك مرخّص، الشريك المرخّص لبلدك. ثم فعّل الدفع.',
      },
    ],
    why: 'لماذا يضيف الشريك البوابة',
    whyPill: 'حالة شريك',
    benefits: [
      ['مزيد من عمليات الشراء المكتملة', 'التقسيط يزيل عائق «ليس هذا الشهر» دون خصم على المنتج.'],
      ['لا مخاطر سعر Pi', 'عند وجود شريك مرخّص، تكون مصمّمًا للدفع عند الإنشاء. نطاق التقلب والاحتياطي يمتصان التقلب الطبيعي.'],
      ['واجهة بعلامتك', 'اسمك ولونك وشعارك على البطاقة. وCoreGuard يبقى طبقة الإثبات.'],
      ['تكامل واحد', 'مقتطف واحد لموقع أو تطبيق، وواجهة API لصناديق الدفع المخصصة وأنظمة ERP.'],
      ['إيصالات لا وعود', 'كل خطة ودفعة دليل يمكن لطرف ثالث التحقق منه دون الثقة بنا.'],
      ['تجربة صغيرة لا قفزة', 'ابدأ بعملية شراء واحدة وسوق واحد وسجل سداد مقاس قبل التوسع.'],
    ],
  },
  guarantees: {
    title: 'كيف يُدفع للشريك، وكيف يُفرض السداد',
    intro: 'الشريك مصمم ليُدفع عند الإنشاء عندما يكون شريك مرخّص متاحًا. CoreGuard لا يقرض ولا يحتفظ بـPi العملاء.',
    before: 'قبل الإنشاء',
    beforeItems: [
      'التحقق من النشاط وإقرار العقوبات.',
      'ضمان أو وديعة حيث يتطلب نموذج المخاطر.',
      'حدود من السجل المسدد، لا من الادعاءات.',
      'احتياطي خسارة أولى، وتأمين حقيقي مكتوب حيث يُدّعى.',
    ],
    after: 'بعد الإنشاء',
    afterItems: [
      'اعتراض الإيراد في كل بيع موثق.',
      'ضامن للخسارة الأولى واحتياطي باسم حامل محدد.',
      'تجميد، ومنع خطط جديدة، وسجل تعثر محمول.',
      'يتوقف الإنشاء عندما ينخفض الاحتياطي.',
    ],
    close:
      'هذه حماية، وليست وعدًا بانعدام الخسارة. الانهيار الشامل قد يستنفد الاحتياطي. أي خسارة متبقية تُبلَّغ بدقة الوحدة الدقيقة، ويرى الشريك الحد قبل فتح الخطة.',
  },
  tech: {
    title: 'التقنية، بلا ضباب',
    intro: 'أربع قطع تقوم بالعمل. كل واحدة قابلة للفحص.',
    cards: [
      {
        t: 'خطة مقومة بالقيمة',
        s: 'الدين قيمة، لا رقم Pi ثابت. نطاق 20% يحدد الأرضية والسقف. يرى المشتري أقصى Pi لكل قسط عند التوقيع.',
      },
      {
        t: 'محرك خطة واحد',
        s: 'اقتباس الخادم ومعاينة الودجت يستدعيان الدالة نفسها. الرقم على البطاقة هو الرقم الذي يصدره الخادم.',
      },
      {
        t: 'إيصالات إثبات',
        s: 'الخطط والمدفوعات والرفض مسلسلة ومختومة. يمكن لغريب التحقق من الإيصال دون حساب أو خادمنا.',
      },
      {
        t: 'ضمان Soroban على testnet',
        s: 'نفس النطاق يعمل كعقد Soroban: خطط بالقيمة، تعويض الاحتياطي، تعثر مثبت، ومعالجة دفعية. إنه بناء testnet، لا نشر mainnet مدقق.',
      },
    ],
  },
  faq: {
    title: 'إجابات صريحة',
    items: [
      {
        q: 'هل التقسيط يعمل على mainnet؟',
        a: 'لا. إنه نموذج تجريبي على testnet. الصرف يحتاج شريكًا مرخّصًا في بلد الإطلاق، وmainnet يحتاج موافقة فريق Pi الأساسي. الخطط إرشادية حتى يصرف ذلك الشريك.',
      },
      {
        q: 'هل يحتاج المشتري أن يقبل التاجر Pi؟',
        a: 'المشتري يدفع أقساطه بالـPi دائمًا. لا يحتاج الشريك لقبول Pi مباشرة: يمكن التسوية بالكاش أو عملة محلية عبر الشريك المرخّص. وإذا أراد الشريك قبول Pi أيضًا، فهذا ممكن.',
      },
      {
        q: 'ماذا لو انهار سعر Pi أثناء الخطة؟',
        a: 'داخل نطاق 20% يطفو مبلغ Pi. تحت الأرضية لا يدفع المشتري أكثر من الحد الأقصى عند التوقيع، ويرفع الاحتياطي نصيب البائع. الانهيار الشامل قد يترك خسارة؛ تُبلَّغ ولا تُخفى.',
      },
      {
        q: 'ماذا لو لم يدفع المشتري أبدًا؟',
        a: 'تُجمّد الخطة، ويتوقف الائتمان الجديد، ويُعترض الإيراد، ويغطي الضامن الخسارة الأولى، ويسجل الجواز التعثر. عند وجود شريك مرخّص، يكون الشريك مُموَّلًا عند الإنشاء. لا نظام يعد بانعدام الخسارة.',
      },
      {
        q: 'كيف يختلف هذا عن سند؟',
        a: 'سند يسجل وعدًا بين شخصين، مثل قرض لصديق. التقسيط خطة أقساط عند شريك. يشتركان في محرك الإيصالات، لكنهما منتجان مختلفان.',
      },
    ],
  },
  cta: {
    pill: 'ابدأ صغيرًا',
    title: 'عملية شراء واحدة. سوق واحد. تجربة مقاسة.',
    body: 'أحضر منتجًا أو متجرًا. سنختبر الخطة والسداد والإيصالات معك.',
    apply: 'تقدّم كشريك',
    try: 'جرّب الودجت',
  },
};

export default function HowItWorksPage() {
  const [lang, setLangState] = useState(currentLang);
  useEffect(() => {
    setLangState(currentLang());
    return onLangChange((l) => setLangState(l));
  }, []);
  const c = lang === 'ar' ? AR : EN;

  return (
    <PageChrome footer="full">
      <main id="main" className="page">
        <section className="hero" style={{ paddingTop: 18 }}>
          <div className="wrap" style={{ textAlign: 'center' }}>
            <span className="eyebrow" style={{ justifyContent: 'center' }}>
              <span className="dot" /> {c.eyebrow}
            </span>
            <h1 className="display" style={{ fontSize: 'clamp(34px,6vw,60px)' }}>
              {c.h1a}
              <br />
              <span className="accent">{c.h1b}</span>
            </h1>
            <p className="lede" style={{ margin: '18px auto 0', maxWidth: '64ch' }}>
              {c.lede}
            </p>
            <div className="hero-actions" style={{ justifyContent: 'center' }}>
              <a className="btn btn-primary btn-lg" href="#pioneers">
                {c.pioneerCta}
              </a>
              <a className="btn btn-ghost btn-lg" href="#partners">
                {c.partnerCta}
              </a>
            </div>
            <p className="hero-note">{c.note}</p>
          </div>
        </section>

        <section className="section" id="pioneers" style={{ paddingTop: 12 }}>
          <div className="wrap">
            <div className="section-hd">
              <h2>{c.pioneers.title}</h2>
              <p>{c.pioneers.intro}</p>
            </div>
            <div className="grid grid-2">
              {c.pioneers.steps.map((s, i) => (
                <div className="card" key={s.t}>
                  <span className="eyebrow">{String(i + 1).padStart(2, '0')}</span>
                  <h3 style={{ fontSize: 17, marginTop: 12 }}>{s.t}</h3>
                  <p className="small muted mt-8">{s.s}</p>
                </div>
              ))}
            </div>
            <div className="card mt-14">
              <div className="card-hd">
                <h3>{c.pioneers.seeTitle}</h3>
                <span className="pill pill-orange">{c.pioneers.seePill}</span>
              </div>
              <ul className="small muted" style={{ margin: 0, paddingInlineStart: 18 }}>
                {c.pioneers.see.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap">
            <div className="section-hd">
              <h2>{c.late.title}</h2>
              <p>{c.late.intro}</p>
            </div>
            <div className="card">
              <ol className="small muted" style={{ margin: 0, paddingInlineStart: 20, display: 'grid', gap: 8 }}>
                {c.late.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
            <div className="card mt-14" style={{ borderColor: 'var(--orange)', background: 'rgba(255,138,0,0.06)' }}>
              <div className="card-hd">
                <h3>{c.late.boxTitle}</h3>
                <span className="pill pill-unknown">{c.late.boxPill}</span>
              </div>
              <p className="small muted" style={{ marginBottom: 0 }}>
                {c.late.box}
              </p>
            </div>
          </div>
        </section>

        <section className="section" id="partners">
          <div className="wrap">
            <div className="section-hd">
              <h2>{c.partners.title}</h2>
              <p>{c.partners.intro}</p>
            </div>
            <div className="grid grid-3">
              {c.partners.settlement.map((s) => (
                <div className="card" key={s.t}>
                  <h3 style={{ fontSize: 16 }}>{s.t}</h3>
                  <p className="small muted mt-8">{s.s}</p>
                </div>
              ))}
            </div>

            <div className="section-hd mt-14" style={{ marginTop: 34 }}>
              <h2 style={{ fontSize: 22 }}>{c.partners.activate}</h2>
            </div>
            <div className="grid grid-2">
              {c.partners.steps.map((s, i) => (
                <div className="card" key={s.t}>
                  <span className="eyebrow">{String(i + 1).padStart(2, '0')}</span>
                  <h3 style={{ fontSize: 16, marginTop: 12 }}>{s.t}</h3>
                  <p className="small muted mt-8">{s.s}</p>
                </div>
              ))}
            </div>

            <div className="card mt-14">
              <div className="card-hd">
                <h3>{c.partners.why}</h3>
                <span className="pill pill-orange">{c.partners.whyPill}</span>
              </div>
              <div className="grid grid-2">
                {c.partners.benefits.map(([t, s]) => (
                  <div key={t}>
                    <strong style={{ fontSize: 13.5 }}>{t}</strong>
                    <p className="small muted" style={{ margin: '4px 0 10px' }}>
                      {s}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <section className="section" id="guarantees">
          <div className="wrap">
            <div className="section-hd">
              <h2>{c.guarantees.title}</h2>
              <p>{c.guarantees.intro}</p>
            </div>
            <div className="grid grid-2">
              <div className="card">
                <h3 style={{ fontSize: 16 }}>{c.guarantees.before}</h3>
                <ul className="small muted" style={{ margin: '8px 0 0', paddingInlineStart: 18 }}>
                  {c.guarantees.beforeItems.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
              <div className="card">
                <h3 style={{ fontSize: 16 }}>{c.guarantees.after}</h3>
                <ul className="small muted" style={{ margin: '8px 0 0', paddingInlineStart: 18 }}>
                  {c.guarantees.afterItems.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
            </div>
            <p className="small muted mt-14">{c.guarantees.close}</p>
          </div>
        </section>

        <section className="section" id="technology">
          <div className="wrap">
            <div className="section-hd">
              <h2>{c.tech.title}</h2>
              <p>{c.tech.intro}</p>
            </div>
            <div className="grid grid-2">
              {c.tech.cards.map((s) => (
                <div className="card" key={s.t}>
                  <h3 style={{ fontSize: 16 }}>{s.t}</h3>
                  <p className="small muted mt-8">{s.s}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="section" id="faq">
          <div className="wrap wrap-narrow">
            <div className="section-hd">
              <h2>{c.faq.title}</h2>
            </div>
            <div className="grid" style={{ gap: 10 }}>
              {c.faq.items.map((f) => (
                <details className="card" key={f.q} style={{ padding: '16px 18px' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{f.q}</summary>
                  <p className="small muted" style={{ margin: '10px 0 0' }}>
                    {f.a}
                  </p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="section">
          <div className="wrap wrap-narrow">
            <div className="card" style={{ textAlign: 'center', padding: 30 }}>
              <span className="pill pill-orange">{c.cta.pill}</span>
              <h2 style={{ marginTop: 14 }}>{c.cta.title}</h2>
              <p className="small muted mt-8">{c.cta.body}</p>
              <div className="hero-actions" style={{ justifyContent: 'center' }}>
                <a className="btn btn-primary btn-lg" href="/partner.html">
                  {c.cta.apply}
                </a>
                <a className="btn btn-ghost btn-lg" href="/bnpl.html">
                  {c.cta.try}
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>
    </PageChrome>
  );
}
