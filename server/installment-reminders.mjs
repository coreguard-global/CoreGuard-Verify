import { reminderCopy } from './notification-copy.mjs';
// Descriptive snapshots and consent-bound reminder planning; never moves money.
export const productName = (value) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) || null : null;
export const notificationUsername = (s) => String(s || '').trim().replace(/^@/, '').toLowerCase();
const norm = notificationUsername;
const settled = (s) => ['paid', 'covered', 'cancelled', 'repaid'].includes(s);
export const notificationKey = (e, network = e.network) => [network, norm(e.recipientUsername), e.source, e.refId, e.seq, e.kind, e.dueAt].join('|');
export function installmentSchedule(state, { username = null, network = process.env.PI_NETWORK || 'testnet' } = {}) {
  const entries = [];
  function add(source, record, list, buyer, seller, name) {
    if (['cancelled','repaid','completed'].includes(record.status) || (source === 'sanad' && record.status === 'pending')) return;
    for (const row of list || []) {
      if (settled(row.status) || !Number.isFinite(Date.parse(row.dueDate))) continue;
      for (const [who, direction] of [[buyer, 'OWE'], [seller, 'OWED']]) {
        const key = norm(who); const consent = state.notificationConsents?.[key];
        if (!key || (username && norm(username) !== key) || !consent?.enabled || !consent.uid) continue;
        const hours = [14,24,48,72].includes(consent.leadHours) ? consent.leadHours : 14;
        const dueAt = new Date(row.dueDate).toISOString();
        for (const [kind, delay] of [['DUE_SOON', -hours*3600000], ['DUE', 0], ['OVERDUE', 86400000]]) {
          if (kind !== 'DUE_SOON' && consent.consentVersion !== 'due-overdue-v1') continue;
          const copy = reminderCopy(consent.language, direction, kind);
          const itemTitle = productName(name) || copy.fallback;
          entries.push({ source, refId: record.id, seq: row.seq || 1, kind, direction, recipientUsername: key, userUid: consent.uid, network,
            itemTitle, amountPi: String(row.amountPi), dueAt, notifyAt: new Date(Date.parse(dueAt)+delay).toISOString(), windowHours: hours,
            title: copy.title, body: `${itemTitle} · ${row.seq || 1} · ${row.amountPi} Pi · ${dueAt.slice(0,10)}. ${copy.footer}`,
            subroute: `/installments?view=${direction === 'OWED' ? 'owed' : 'owe'}` });
        }
      }
    }
  }
  for (const f of state.facilities || []) {
    const profile = (state.settlementProfiles || []).find((p) => f.settlementInstruction?.tenantKey ? p.tenantKey === f.settlementInstruction.tenantKey : p.merchantId === f.merchantId);
    const deal = (state.directDeals || []).find((d) => d.id === f.directDealId);
    add('facility', f, f.tranches, f.borrowerUsername, profile?.ownerUsername, f.itemTitle || deal?.item || f.subscriptionRail?.serviceName);
  }
  for (const s of state.sanads || []) add('sanad', s, s.installments?.length ? s.installments : [{ seq:1, amountPi:s.amountPi, dueDate:s.dueDate, status:s.status }], s.borrowerUsername, s.lenderUsername, s.note);
  for (const p of state.plans || []) add('plan', p, p.installments, p.buyerUsername, p.sellerUsername, p.itemTitle || (state.storeItems || []).find((i) => i.id === p.itemId)?.title);
  return entries.sort((a,b) => a.notifyAt.localeCompare(b.notifyAt));
}
export function dueNotifications(entries, delivery = {}, now = Date.now()) {
  return entries.filter((e) => {
    const due = Date.parse(e.dueAt);
    if (Date.parse(e.notifyAt) > now) return false;
    if (e.kind === 'DUE_SOON' && due <= now) return false;
    if (e.kind === 'DUE' && (now < due || now >= due + 86400000)) return false;
    if (e.kind === 'OVERDUE' && now < due + 86400000) return false;
    const prior = delivery[notificationKey(e)];
    // Unknown transport failures may already have delivered: do not resend them.
    if (!prior) return true;
    return prior.status === 'NOT_DELIVERED' && (prior.attempts || 0) < 3 && now-Date.parse(prior.plannedAt) >= 30*60000;
  });
}
