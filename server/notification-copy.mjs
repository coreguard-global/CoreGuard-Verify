// Fixed, consent-selected notification text in every supported language.
const words = {
 en: ['Your installment is due soon','Your installment is due today','Your installment is overdue','An installment is due to you soon','An installment is due to you today','An installment owed to you is overdue','Installment purchase','Open My installments for the current amount. No automatic payment or late fee.'],
 ar: ['تذكير بموعد قسطك','تذكير: قسطك مستحق النهارده','تذكير: قسطك متأخر','دفعة قسط هتوصلك قريبًا','دفعة قسط مستحقة ليك النهارده','دفعة قسط ليك متأخرة','عملية تقسيط','افتح أقساطي للمبلغ الحالي. مفيش دفع تلقائي ولا رسم تأخير.'],
 fr: ['Votre échéance approche','Votre échéance est due aujourd’hui','Votre échéance est en retard','Une échéance vous sera due bientôt','Une échéance vous est due aujourd’hui','Une échéance qui vous est due est en retard','Achat échelonné','Ouvrez Mes échéances pour le montant actuel. Aucun paiement automatique ni frais de retard.'],
 es: ['Tu cuota vence pronto','Tu cuota vence hoy','Tu cuota está atrasada','Una cuota a tu favor vence pronto','Una cuota a tu favor vence hoy','Una cuota a tu favor está atrasada','Compra a plazos','Abre Mis cuotas para ver el importe actual. Sin pago automático ni cargo por retraso.'],
 pt: ['Sua parcela vence em breve','Sua parcela vence hoje','Sua parcela está atrasada','Uma parcela a receber vence em breve','Uma parcela a receber vence hoje','Uma parcela a receber está atrasada','Compra parcelada','Abra Minhas parcelas para o valor atual. Sem pagamento automático nem multa por atraso.'],
 id: ['Cicilan Anda segera jatuh tempo','Cicilan Anda jatuh tempo hari ini','Cicilan Anda terlambat','Cicilan untuk Anda segera jatuh tempo','Cicilan untuk Anda jatuh tempo hari ini','Cicilan untuk Anda terlambat','Pembelian cicilan','Buka Cicilan saya untuk jumlah terkini. Tidak ada pembayaran otomatis atau biaya keterlambatan.'],
 hi: ['आपकी किस्त जल्द देय है','आपकी किस्त आज देय है','आपकी किस्त अतिदेय है','आपको मिलने वाली किस्त जल्द देय है','आपको मिलने वाली किस्त आज देय है','आपको मिलने वाली किस्त अतिदेय है','किस्तों में खरीद','वर्तमान राशि के लिए मेरी किस्तें खोलें। कोई स्वचालित भुगतान या विलंब शुल्क नहीं।'],
};
export const reminderLanguages = Object.keys(words);
export function reminderCopy(language, direction, kind) {
 const w = words[language] || words.en;
 const index = ({DUE_SOON:0,DUE:1,OVERDUE:2})[kind];
 return { title:w[index + (direction === 'OWED' ? 3 : 0)], fallback:w[6], footer:w[7] };
}
const testWords={en:['CoreGuard test notification','This is one consented test. No payment, debt or late fee was created.'],ar:['تنبيه CoreGuard تجريبي','دي تجربة واحدة بموافقتك. مفيش دفع أو دين أو رسم تأخير اتعمل.'],fr:['Notification de test CoreGuard','Un seul test autorisé. Aucun paiement, dette ou frais de retard créé.'],es:['Notificación de prueba CoreGuard','Una prueba consentida. No se creó ningún pago, deuda ni cargo por retraso.'],pt:['Notificação de teste CoreGuard','Um teste autorizado. Nenhum pagamento, dívida ou multa foi criado.'],id:['Notifikasi uji CoreGuard','Satu uji yang disetujui. Tidak ada pembayaran, utang, atau denda dibuat.'],hi:['CoreGuard परीक्षण सूचना','यह एक सहमत परीक्षण है। कोई भुगतान, ऋण या विलंब शुल्क नहीं बना।']};
export function testNotificationCopy(language){const w=testWords[language]||testWords.en;return {title:w[0],body:w[1],subroute:'/installments'};}
