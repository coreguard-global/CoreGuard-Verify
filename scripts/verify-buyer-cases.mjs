import assert from 'node:assert/strict';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const from='G'+'A'.repeat(55),to='G'+'B'.repeat(55);let sendCount=0,confirmed=false,last=null;
const fake=http.createServer(async(req,res)=>{if(req.url.startsWith('/me')||req.url.startsWith('/payments'))req.url='/v2'+req.url;let body='';for await(const c of req)body+=c;res.setHeader('Content-Type','application/json');
 if(req.url==='/v2/me'){const user=req.headers.authorization?.split(' ')[1];return res.end(JSON.stringify({uid:user+'-uid',username:user,wallet_address:to}));}
 if(req.url==='/v2/in_app_notifications/notify'){sendCount++;const b=JSON.parse(body);return res.end(JSON.stringify({delivered_notifications:[{user_uid:b.notifications[0].user_uid}]}));}
 if(req.method==='POST'&&req.url==='/v2/payments'){last=JSON.parse(body).payment;return res.end(JSON.stringify({identifier:'outgoing'}));}
 if(req.url==='/v2/payments/paid'){return res.end(JSON.stringify({from_address:to}));}
 if(req.url==='/v2/payments/outgoing'){return res.end(JSON.stringify({identifier:'outgoing',user_uid:last.uid,amount:last.amount,network:'Pi Testnet',direction:'app_to_user',from_address:from,to_address:to,status:{developer_completed:confirmed,transaction_verified:confirmed},transaction:{txid:'confirmed_txid_123',verified:confirmed}}));}
 res.statusCode=404;res.end('{}');});await new Promise(r=>fake.listen(0,'127.0.0.1',r));
const scratch=mkdtempSync(join(tmpdir(),'cg-buyer-test-'));const port=3600+process.pid%300,base='http://127.0.0.1:'+port;
writeFileSync(join(scratch,'store.json'),JSON.stringify({wallet:from,createdAt:new Date().toISOString(),invoices:[{id:'i',amountPi:2,tenantId:'tnt_default',facilityId:'f'}],payments:[{id:'paid',invoiceId:'i',uid:'buyer-uid',amountPi:'2',status:'PAID',tenantId:'tnt_default'}],facilities:[{id:'f',settlementInstruction:{model:'MERCHANT_FUNDED',payoutAsset:'PI',payoutDestination:to,tenantKey:'seller'}}],settlementProfiles:[{tenantKey:'seller',ownerUid:'seller-uid'}],events:[],intents:[],merchant:{uid:'owner-uid'}}));
let logs='';const child=spawn(process.execPath,[join(root,'server/index.mjs')],{env:{...process.env,PI_DATA_DIR:scratch,PI_STORE:'json',PI_API_KEY:'offline-test-only',PI_PLATFORM_BASE:'http://127.0.0.1:'+fake.address().port,PI_NETWORK:'testnet',PI_APP_WALLET:from,PI_A2U_ENABLED:'1',PI_MERCHANT_UID:'owner-uid',PORT:String(port),HOST:'127.0.0.1',VERCEL:'',PI_INSTALLMENT_SCHEDULER_ENABLED:'0'},stdio:['ignore','pipe','pipe']});child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
async function call(path,body,cookie){const r=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json(),headers:r.headers};}
const login=async name=>{const r=await call('/api/session',{accessToken:name});assert.equal(r.status,200,JSON.stringify(r.data));assert.ok(r.headers.get('set-cookie'),JSON.stringify(r.data));return r.headers.get('set-cookie').split(';')[0];};
try{
 let ready=false;for(let i=0;i<100;i++){try{ready=(await fetch(base+'/api/health')).ok;if(ready)break;}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready,logs);
 const buyer=await login('buyer'),stranger=await login('stranger'),owner=await login('owner');
 assert.equal((await call('/api/buyer/cases')).status,401);
 assert.equal((await call('/api/buyer/cases',{kind:'DISPUTE',paymentId:'paid',reason:'not delivered'},stranger)).status,404);
 const dispute=await call('/api/buyer/cases',{kind:'DISPUTE',paymentId:'paid',reason:'not delivered'},buyer);assert.equal(dispute.status,201);
 assert.equal((await call('/api/buyer/cases',{kind:'DISPUTE',paymentId:'paid',reason:'duplicate'},buyer)).status,409);
 const refund=await call('/api/buyer/cases',{kind:'REFUND',paymentId:'paid',amountPi:'1',reason:'return',requestKey:'refund_12345'},buyer);assert.equal(refund.status,201);assert.equal(refund.data.refund.status,'REQUESTED');
 const retry=await call('/api/buyer/cases',{kind:'REFUND',paymentId:'paid',amountPi:'1',reason:'return',requestKey:'refund_12345'},buyer);assert.equal(retry.status,200);assert.equal(retry.data.refund.id,refund.data.refund.id);
 assert.equal((await call('/api/buyer/cases',{kind:'REFUND',paymentId:'paid',amountPi:'2',reason:'excess',requestKey:'refund_67890'},buyer)).status,409);
 assert.equal((await call('/api/buyer/cases',null,stranger)).data.refunds.length,0);
 assert.equal((await call('/api/bnpl/notifications/opt-in',{enabled:true},buyer)).status,422);
 const preview=await call('/api/bnpl/notifications/preview',{language:'ar'},buyer);assert.equal(preview.data.sent,0);assert.equal(preview.data.consentSaved,false);assert.equal(sendCount,0);
 const test=await call('/api/bnpl/notifications/test',{consentExplained:true,language:'ar'},buyer);assert.equal(test.data.test.status,'SENT');assert.equal(sendCount,1);
 await call('/api/bnpl/notifications/test',{consentExplained:true},buyer);assert.equal(sendCount,1);
 assert.equal((await call('/api/bnpl/notifications/check',{},buyer)).data.activationPending,true);
 assert.equal((await call('/api/bnpl/funding-pool/contribute',{amountUsd:'1000'},owner)).data.code,'VERIFIED_CAPITAL_REQUIRED');
 assert.equal((await call('/api/transfers/seller-allocation',{paymentId:'paid',netPi:'1',feePi:'1',reservePi:'1',confirmReconciled:true},owner)).status,422);
 assert.equal((await call('/api/transfers/seller-allocation',{paymentId:'paid',netPi:'0.75',feePi:'0.15',reservePi:'0.1',confirmReconciled:true},owner)).status,200);
 assert.equal((await call('/api/transfers',{kind:'SELLER',paymentId:'paid',amountPi:'0.8',requestKey:'seller_over1'},owner)).data.code,'SELLER_AMOUNT_EXCEEDS_AVAILABLE');
 const approved=await call('/api/refunds/'+refund.data.refund.id+'/approve',{},owner);assert.equal(approved.data.refund.status,'AWAITING_TRANSFER');
 assert.equal((await call('/api/transfers',{kind:'REFUND',paymentId:'paid',refundId:refund.data.refund.id,requestKey:'transfer_1234'},buyer)).status,403);
 const transfer=await call('/api/transfers',{kind:'REFUND',paymentId:'paid',refundId:refund.data.refund.id,requestKey:'transfer_1234'},owner);assert.equal(transfer.status,202);assert.equal(transfer.data.transfer.status,'AWAITING_CHAIN');
 const route='/api/transfers/'+transfer.data.transfer.id+'/confirm';assert.equal((await call(route,{},owner)).status,409);
 assert.equal((await call('/api/buyer/cases',null,buyer)).data.refunds[0].status,'AWAITING_TRANSFER');
 confirmed=true;assert.equal((await call(route,{},owner)).data.transfer.status,'CONFIRMED');assert.equal((await call('/api/buyer/cases',null,buyer)).data.refunds[0].settlement,'PI_TRANSFER_CONFIRMED');
 const final=JSON.parse(readFileSync(join(scratch,'store.json')));assert.equal(final.payments.length,1);assert.equal(final.payments[0].amountPi,'2');
 console.log('PASS: private buyer cases, duplicate dispute/refund prevention, refund cap, rehearsal no send, one test notification, schedule stays off, pending A2U != transfer, strict confirmation and unchanged original payment. Offline fake Pi only.');
}finally{child.kill();await new Promise(r=>child.once('exit',r));await new Promise(r=>fake.close(r));rmSync(scratch,{recursive:true,force:true});}
