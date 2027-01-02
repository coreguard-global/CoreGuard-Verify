#!/usr/bin/env node
// Offline regression tests: sandbox identities, test-only reserve and no Pi transfers.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPiPriceUsd, resetPiPriceCache } from '../server/pi-price.mjs';
import { evaluateOrigination, fundedReserveUsd, planBnpl, priceInstallments } from '../server/pi-bnpl.mjs';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sources = [{ id: 'TEST', url: 'test:price', parse: j => j.price }];
const offline = async () => { throw Error('offline'); };
resetPiPriceCache();
await getPiPriceUsd({ now: 1000, sources, fetchImpl: async () => ({ ok: true, json: async () => ({price:'1'}) }) });
assert.equal((await getPiPriceUsd({now:30999,sources,fetchImpl:offline})).stale,false);
await assert.rejects(()=>getPiPriceUsd({now:31000,sources,fetchImpl:offline}), e=>e.code==='PRICE_UNAVAILABLE');
await assert.rejects(()=>getPiPriceUsd({now:1000+30*86400000,sources,fetchImpl:offline}),e=>e.code==='PRICE_UNAVAILABLE');
console.log('PASS: prices older than 30 seconds fail closed, including a 30-day-old price');
assert.equal(evaluateOrigination({reserveUsd:'0',newValueUsd:'30'}).acceptsNewOriginations,false);
assert.equal(evaluateOrigination({reserveUsd:'1.49',newValueUsd:'30'}).acceptsNewOriginations,false);
assert.equal(evaluateOrigination({reserveUsd:'1.5',newValueUsd:'30'}).acceptsNewOriginations,true);
assert.equal(evaluateOrigination({reserveUsd:'5',openValueUsd:'100',newValueUsd:'1'}).acceptsNewOriginations,false);
assert.equal(fundedReserveUsd({reserveUsd:'0.225',facilities:[{bnplPlan:{totals:{reserveContributionUsd:'0.225'}},tranches:[{status:'pending'},{status:'pending'},{status:'pending'}]}]}),'0');
console.log('PASS: no empty-book bypass, proposed exposure is included, 5% boundary and unpaid fees excluded');
const plan = planBnpl({amountUsd:'30',tranches:3,referencePriceUsd:'1'});
const facility = {bnplPlan:plan};
const tranches = plan.tranches.map(t=>({...t,status:'pending',amountPi:10}));
for (const [price,expected] of [['0.5',37.5],['1',30],['2',25.0000002]]) {
 const all=priceInstallments({facility,tranches,priceNowUsd:price,reserveBalanceUsd:'100'});
 const amounts=tranches.map(t=>priceInstallments({facility,tranches:[t],priceNowUsd:price}).totalPi);
 assert.equal(all.totalPi,expected);assert.equal(Math.round(amounts.reduce((a,b)=>a+b,0)*1e7)/1e7,expected);
}
console.log('PASS: pay-all equals each installment at falling, unchanged and rising prices, to one Pi stroop');
const data=mkdtempSync(join(tmpdir(),'cg-financial-'));
const port=4800+(process.pid%200);const BASE=`http://127.0.0.1:${port}`;let server;let logs='';
async function start(price='1') {
 logs='';server=spawn(process.execPath,[join(ROOT,'server/index.mjs')],{cwd:ROOT,env:{...process.env,PI_API_KEY:'',PI_MERCHANT_UID:'',DATABASE_URL:'',PI_DATABASE_URL:'',PI_STORE:'json',PI_DATA_DIR:data,PORT:String(port),HOST:'127.0.0.1',PI_BNPL_REFERENCE_PRICE_USD:price},stdio:['ignore','pipe','pipe']});
 server.stdout.on('data',x=>logs+=x);server.stderr.on('data',x=>logs+=x);
 for(let i=0;i<80;i++){if(await fetch(BASE+'/api/health').then(r=>r.ok,()=>false))return;await new Promise(r=>setTimeout(r,100));}
 throw Error('Server did not start: '+logs);
}
async function stop(){if(!server||server.exitCode!==null)return;const done=new Promise(r=>server.once('exit',r));server.kill();await done;}
async function req(path,body,cookie){const r=await fetch(BASE+path,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{})},body:body?JSON.stringify(body):undefined});return {status:r.status,json:await r.json(),headers:r.headers};}
const login=async name=>(await req('/api/session',{accessToken:`sandbox.${name}`})).headers.get('set-cookie').split(';')[0];
const quote=async cookie=>(await req('/api/bnpl/quote',{amountUsd:'30',tranches:3},cookie)).json;
const create=(q,cookie)=>req('/api/finance/facilities',{purpose:'purchase',amountPi:30,tranches:3,bnplValueUsd:'30',quote:q.plan,pq:q.pq},cookie);
let paymentN=0;
async function pay(invoiceId,cookie){const intent=(await req('/api/intents',{invoiceId},cookie)).json.intent;assert.ok(intent);const body={intentId:intent.id,paymentId:`sbx_guard_${++paymentN}`};const auth=await req('/api/payments/authorize',body,cookie);assert.equal(auth.json.verdict,'ALLOW',JSON.stringify(auth.json));const done=await req('/api/payments/complete',body,cookie);assert.equal(done.json.verdict,'ALLOW',JSON.stringify(done.json));return {intent,body,done};}
try {
 await start();let cookie=await login('financial_buyer');let q=await quote(cookie);
 assert.equal((await create(q,cookie)).json.code,'ORIGINATION_PAUSED');
 assert.equal((await req('/api/finance/mine',undefined,cookie)).json.facilities.length,0);
 console.log('PASS: empty reserve rejects actual plan creation with no facility written');
 await stop();const state=JSON.parse(readFileSync(join(data,'store.json')));state.bnplReserveUsd='100';writeFileSync(join(data,'store.json'),JSON.stringify(state));await start();cookie=await login('financial_buyer');q=await quote(cookie);
 // Sign an expired quote with the sandbox keys; modifying a quote without re-signing would only test tampering.
 const oldPlan={...q.plan,priceFetchedAt:new Date(Date.now()-60000).toISOString(),expiresAt:new Date(Date.now()-30000).toISOString()};
 const seal=spawnSync(process.execPath,['--input-type=module','-e',`import {attestBnplPlan} from './server/pq-plan.mjs';console.log(JSON.stringify(attestBnplPlan({plan:JSON.parse(process.env.TEST_PLAN),subject:JSON.parse(process.env.TEST_SUBJECT)})));`],{cwd:ROOT,env:{...process.env,PI_DATA_DIR:data,TEST_PLAN:JSON.stringify(oldPlan),TEST_SUBJECT:JSON.stringify(q.pq.subject)},encoding:'utf8'});
 assert.equal(seal.status,0,seal.stderr);assert.equal((await create({plan:oldPlan,pq:JSON.parse(seal.stdout)},cookie)).json.code,'QUOTE_EXPIRED');
 console.log('PASS: an authentic but expired sealed quote is refused at acceptance');
 let made=await create(q,cookie);assert.equal(made.status,201,JSON.stringify(made.json));const f=made.json.facility;
 await stop();await start('0.5');cookie=await login('financial_buyer');
 const all=await req('/api/bnpl/early-settle',{facilityId:f.id,mode:'all'},cookie);assert.equal(all.json.amountPi,37.5);
 const one=await req('/api/intents',{invoiceId:f.tranches[0].invoiceId},cookie);assert.equal(one.json.intent.amountPi,12.5);
 const full=await req('/api/intents',{invoiceId:all.json.payoffInvoiceId},cookie);assert.equal(full.json.intent.amountPi,37.5);
 console.log('PASS: actual pay-all route and payment intent use 37.5 Pi, matching three 12.5 Pi installments');
 const oldBody={intentId:full.json.intent.id,paymentId:'sbx_guard_old'};await req('/api/payments/authorize',oldBody,cookie);
 await pay(f.tranches[0].invoiceId,cookie);
 assert.notEqual((await req('/api/payments/complete',oldBody,cookie)).json.verdict,'ALLOW');
 const remaining=await req('/api/bnpl/early-settle',{facilityId:f.id,mode:'all'},cookie);assert.equal(remaining.json.amountPi,25);
 const settled=await pay(remaining.json.payoffInvoiceId,cookie);
 const current=(await req('/api/finance/mine',undefined,cookie)).json.facilities.find(x=>x.id===f.id);
 assert.equal(current.paidCount,3);assert.equal(current.status,'complete');assert.equal(current.tranches[1].amountPi,12.5);
 assert.equal(settled.done.json.receipt.steps.filter(x=>x.kind==='collar').length,2);
 assert.equal((await req('/api/intents',{invoiceId:f.tranches[1].invoiceId},cookie)).status,409);
 console.log('PASS: stale approved payoff blocked; remainder settles with two collar receipts and no repeat payment');
 // Seed a legacy direct-deal invoice to test the same paid/history assumption.
 await stop();const st=JSON.parse(readFileSync(join(data,'store.json')));const direct=structuredClone(st.facilities.find(x=>x.id===f.id));direct.id='facility_test_direct';direct.status='active';delete direct.bnplPlan;delete direct.bnplTranches;direct.tranches=[{seq:1,amountPi:10,status:'pending',invoiceId:'inv_test_direct',dueDate:new Date().toISOString()}];st.facilities.push(direct);st.invoices.push({id:'inv_test_direct',kind:'direct-deal-tranche',label:'Sandbox direct deal',amountPi:10,active:true,facilityId:direct.id,tenantId:st.tenants[0].id});writeFileSync(join(data,'store.json'),JSON.stringify(st));await start();cookie=await login('financial_buyer');await pay('inv_test_direct',cookie);
 assert.equal((await req('/api/finance/mine',undefined,cookie)).json.facilities.find(x=>x.id===direct.id).paidCount,1);
 assert.equal((await req('/api/intents',{invoiceId:'inv_test_direct'},cookie)).status,409);
 console.log('PASS: direct-deal paid history and duplicate guard follow the same rules');
} catch(e){console.error(logs.slice(-1200));throw e;} finally {await stop();rmSync(data,{recursive:true,force:true});}
console.log('ALL FINANCIAL GUARD TESTS PASSED — no real Pi transferred');
