import assert from 'node:assert/strict';
import { notificationUsername, productName, installmentSchedule, dueNotifications, notificationKey } from '../server/installment-reminders.mjs';
import { dispatchPiNotifications } from '../server/pi-notifications.mjs';
assert.notEqual(notificationUsername('a_b'), notificationUsername('ab'));
const now = Date.parse('2026-12-18T12:00:00Z');
const due = new Date(now+12*3600000).toISOString();
assert.equal(productName('  Phone\nPro  '),'Phone Pro');
assert.equal(productName(''),null);
assert.equal(productName('x'.repeat(121)).length,120);
const row = {seq:1,amountPi:'0.1234567',status:'pending',dueDate:due};
const state = { notificationConsents:{buyer:{enabled:true,consentVersion:'due-overdue-v1',uid:'buyer-uid',leadHours:24,language:'ar'},seller:{enabled:true,consentVersion:'due-overdue-v1',uid:'seller-uid'}},
 facilities:[{id:'f',itemTitle:'Snapshot phone',merchantId:'m',borrowerUsername:'buyer',tranches:[row,{...row,seq:2,status:'covered'},{...row,seq:3,dueDate:'invalid'}]}],
 settlementProfiles:[{merchantId:'m',ownerUsername:'seller'}],
 plans:[{id:'p',itemId:'item',itemTitle:'Original title',buyerUsername:'buyer',sellerUsername:'seller',installments:[row]},{id:'cancelled',status:'cancelled',buyerUsername:'buyer',installments:[row]}],
 storeItems:[{id:'item',title:'Edited title'}], sanads:[{id:'s',borrowerUsername:'buyer',lenderUsername:'seller',amountPi:'1',dueDate:due,status:'open'}]};
assert.equal(installmentSchedule({ ...state, facilities:[], plans:[], sanads:[{ ...state.sanads[0], status:'pending' }] }).length,0);
const all=installmentSchedule(state,{network:'mainnet'});assert.equal(all.length,18);
const mine=installmentSchedule(state,{username:'@Buyer',network:'mainnet'});assert.equal(mine.length,9);
assert(mine.every((e)=>e.recipientUsername==='buyer'&&e.userUid==='buyer-uid'&&e.windowHours===24));
assert.equal(mine.find((e)=>e.source==='plan').itemTitle,'Original title');
assert(mine.every((e)=> e.title.includes('تذكير') && e.subroute.startsWith('/installments')));
assert.equal(installmentSchedule(state,{username:'stranger'}).length,0);
assert.equal(installmentSchedule({...state,notificationConsents:{} }).length,0);
assert.equal(dueNotifications(mine,{},now).length,3);
assert.equal(dueNotifications(mine,{},now-48*3600000).length,0);
assert.equal(dueNotifications(mine,{},now+24*3600000).length,3);
const key=notificationKey(mine[0]);assert.notEqual(key,notificationKey({...mine[0],network:'testnet'}));
for (const status of ['SENT','SENDING','FAILED','SIMULATED']) assert.equal(dueNotifications([mine[0]],{[key]:{status,plannedAt:new Date(now-3600000).toISOString()}},now).length,0);
assert.equal(dueNotifications([mine[0]],{[key]:{status:'NOT_DELIVERED',attempts:3,plannedAt:new Date(now-3600000).toISOString()}},now).length,0);
assert.equal(dueNotifications([mine[0]],{[key]:{status:'NOT_DELIVERED',attempts:1,plannedAt:new Date(now-3600000).toISOString()}},now).length,1);
let calls=0;
const fake=async (_url,opts)=>{calls++;const data=JSON.parse(opts.body);assert.equal(data.notifications[0].user_uid,'buyer-uid');return {ok:true,status:200,json:async()=>({delivered_notifications:[{user_uid:'buyer-uid'}]})};};
const delivered=await dispatchPiNotifications({entries:[mine[0]],consents:{buyer:true},apiKey:'offline-test-only',fetchImpl:fake,now});
assert.equal(delivered[0].status,'SENT');assert.equal(calls,1);
const disabled=await dispatchPiNotifications({entries:[mine[0]],consents:{},apiKey:'offline-test-only',fetchImpl:fake,now});assert.equal(disabled[0].status,'SIMULATED');assert.equal(calls,1);
assert.equal(dueNotifications(mine,{},now+48*3600000).filter(e=>e.kind==='OVERDUE').length,3);
assert.equal(dueNotifications(installmentSchedule({...state,notificationConsents:{} }),{},now+48*3600000).length,0);
console.log('PASS: snapshots, all three sources, consent, ownership, lead time, Arabic, network-key isolation, cancelled/settled exclusion, deduplication and offline Pi acknowledgement');
