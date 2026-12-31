import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
async function freePort(){const s=http.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
let calls=0;
const provider=http.createServer(async(req,res)=>{let text='';for await(const c of req)text+=c;assert.equal(req.url,'/v2/in_app_notifications/notify');const data=JSON.parse(text);calls++;assert.equal(data.notifications[0].user_uid,'buyer-uid');assert(data.notifications[0].body.includes('Snapshot phone'));res.setHeader('Content-Type','application/json');res.end(JSON.stringify({delivered_notifications:[{user_uid:'buyer-uid'}]}));});
await new Promise(r=>provider.listen(0,'127.0.0.1',r));
try {
 for(const network of ['testnet','mainnet']){
  const dir=mkdtempSync(join(tmpdir(),'cg-reminder-'));const port=await freePort();const base=`http://127.0.0.1:${port}`;const secret='offline-scheduler-test';
  const data={createdAt:new Date().toISOString(),invoices:[],payments:[],events:[],facilities:[{id:'f',status:'active',itemTitle:'Snapshot phone',borrowerUid:'buyer-uid',borrowerUsername:'buyer',tranches:[{seq:1,status:'pending',amountPi:'1.1234567',dueDate:new Date(Date.now()+12*3600000).toISOString()}]}],notificationConsents:{buyer:{enabled:true,uid:'buyer-uid',leadHours:24,language:'en'}}};
  writeFileSync(join(dir,'store.json'),JSON.stringify(data));
  let logs='';const child=spawn(process.execPath,[join(root,'server/index.mjs')],{env:{...process.env,PORT:String(port),HOST:'127.0.0.1',PI_DATA_DIR:dir,PI_STORE:'json',PI_API_KEY:'offline-test-only',PI_PLATFORM_BASE:`http://127.0.0.1:${provider.address().port}`,PI_NETWORK:network,CRON_SECRET:secret,PI_INSTALLMENT_SCHEDULER_ENABLED:'1',PI_INSTALLMENT_DELIVERY_TESTED:'1',VERCEL:'',PI_MERCHANT_UID:''},stdio:['ignore','pipe','pipe']});
  child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
  try{
   let ready=false;for(let i=0;i<80;i++){try{ready=(await fetch(base+'/api/health')).ok;if(ready)break;}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready,'scratch server startup: '+logs);
   const path=base+'/api/cron/installment-reminders';assert.equal((await fetch(path)).status,401);
   const first=await fetch(path,{headers:{Authorization:`Bearer ${secret}`}});const a=await first.json();assert.equal(first.status,200);assert.equal(a.attempted,1);assert.equal(a.sent,1);
   const second=await fetch(path,{headers:{Authorization:`Bearer ${secret}`}});assert.equal((await second.json()).attempted,0);
   const saved=JSON.parse(readFileSync(join(dir,'store.json'),'utf8'));const entries=Object.values(saved.installmentNotificationDelivery);assert.equal(entries.length,1);assert.equal(entries[0].status,'SENT');assert.equal(entries[0].network,network);assert.deepEqual(saved.facilities,data.facilities);assert.equal(saved.payments.length,0);
   assert.equal((await fetch(base+'/api/bnpl/notifications/mine')).status,401);
   console.log('PASS',network,'protected cron / consent UID / persisted delivery / exactly one offline Pi notification across two runs / no payment changes');
  } finally {child.kill('SIGTERM');await new Promise(r=>child.once('exit',r));rmSync(dir,{recursive:true,force:true});}
 }
 assert.equal(calls,2);
} finally {await new Promise(r=>provider.close(r));}
