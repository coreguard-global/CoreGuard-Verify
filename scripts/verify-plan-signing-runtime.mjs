// Test-only seed; no deployment secret is read or printed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'cg-quote-keys-'));
const run = (network, seed = 'a'.repeat(64)) => spawnSync(process.execPath, ['--input-type=module','-e',`
import {pqPlanPublicKeys,attestBnplPlan,verifyBnplPlanAttestation} from './server/pq-plan.mjs';
const plan={v:'test',valueUsd:'30'};
const pq=attestBnplPlan({plan});
console.log(JSON.stringify({key:pqPlanPublicKeys().ed25519PublicKeyHex,verdict:verifyBnplPlanAttestation({plan,attestation:pq}).decision}));
`], {cwd:root,env:{...process.env,VERCEL:'1',PI_DATA_DIR:dir,PI_NETWORK:network,PI_PQ_RECEIPT_SEED_HEX:seed,PI_BNPL_PLAN_SEED_HEX:''},encoding:'utf8'});
try {
 const a=run('mainnet'),b=run('mainnet'),c=run('testnet');
 for(const r of [a,b,c])assert.equal(r.status,0,r.stderr);
 const main=JSON.parse(a.stdout),again=JSON.parse(b.stdout),test=JSON.parse(c.stdout);
 assert.equal(main.verdict,'PASS');assert.equal(main.key,again.key);assert.notEqual(main.key,test.key);
 assert.equal(existsSync(join(dir,'pq-bnpl-keys.json')),false);
 assert.notEqual(run('mainnet','invalid').status,0);
 assert.notEqual(run('mainnet','').status,0);
 console.log('PASS: fresh serverless instances sign and verify without file writes; stable keys, separate networks and invalid/missing seeds fail closed');
}finally{rmSync(dir,{recursive:true,force:true});}
