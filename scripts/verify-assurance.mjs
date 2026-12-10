#!/usr/bin/env node
// Adversarial acceptance suite for cg-assurance/1.
//
//   node scripts/verify-assurance.mjs
//
// It implements the twelve scenarios from the review as executable checks,
// plus the happy path, the proof backend and the independent verifiers. Any
// disagreement exits non-zero.
//
// Child mode is used for the true-concurrency test: two processes race for the
// same actor nonce against one SQLite store.

import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ASSURANCE_VERSION,
  STATE,
  VERDICT,
  authorizeCase,
  commitIntent,
  executeCase,
  settleCase,
  verifyAssuranceCase,
} from '../server/assurance.mjs';
import { createMemoryAssuranceStore, createSqliteAssuranceStore } from '../server/assurance-store.mjs';
import { createPiPaymentAdapter } from '../server/pi-adapter.mjs';
import { buildEvidenceProof, verifyEvidenceProof } from '../server/proof-backend.mjs';
import { createPiTransport } from '../server/pi.mjs';
import { buildReceipt as buildEvidenceReceipt, verifyReceipt } from '../server/receipts.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WALLET = 'G' + 'A'.repeat(55);
const OTHER = 'G' + 'B'.repeat(55);

/* ---------------------------------------------------------------- child mode */

if (process.argv[2] === '--nonce-child') {
  const spec = JSON.parse(process.argv[3]);
  const store = createSqliteAssuranceStore({ path: spec.path });
  while (Date.now() < spec.startAt) await new Promise((resolve) => setTimeout(resolve, 4));
  try {
    await authorizeCase({
      actor: { uid: spec.uid, username: spec.uid, kind: 'human' },
      intent: makeIntent({ paymentId: 'race_pay', amount: spec.amount }),
      policy: allowPolicy(),
      nonce: spec.nonce,
      signer: makeSigner(),
      store,
    });
    console.log('OK');
    process.exit(0);
  } catch (err) {
    console.log(`CONFLICT:${err.code || err.message}`);
    process.exit(0);
  }
}

/* ------------------------------------------------------------------ helpers */

let pass = 0;
const failures = [];

function ok(name, condition, detail = '') {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(title) {
  console.log(`\n${title}`);
}

async function rejectsWith(promise, code) {
  try {
    await promise;
    return { rejected: false, code: null, error: null };
  } catch (err) {
    return { rejected: true, code: err.code || err.name, error: err };
  }
}

function makeSigner() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    sign: (bytes) => cryptoSign(null, Buffer.from(bytes), privateKey),
  };
}

function makeIntent({ paymentId = 'pay_1', amount = '5', destination = WALLET, memo = 'inv_1' } = {}) {
  return { v: 'PIAR/1', network: 'pinet:testnet', paymentId, amount, asset: 'PI', destination, memo };
}

function allowPolicy(extra = []) {
  return {
    verdict: VERDICT.ALLOW,
    reason: 'authorization and evidence match',
    code: 'OK',
    checks: [
      { id: 'session', label: 'Session verified', pass: true, detail: 'uid' },
      { id: 'price', label: 'Amount equals the price book', pass: true, detail: '5 Pi' },
      ...extra,
    ],
  };
}

function blockPolicy(id = 'price') {
  return {
    verdict: VERDICT.BLOCK,
    reason: 'the request was tampered with',
    code: 'CONTRADICTED',
    checks: [{ id, label: 'Authorization check', pass: false, detail: 'mismatch' }],
  };
}

const sandbox = () => createPiTransport({ PI_API_KEY: '', PI_NETWORK: 'testnet', PI_PLATFORM_BASE: 'http://127.0.0.1:9' });

function countingAdapter(adapter) {
  let calls = 0;
  return {
    name: adapter.name,
    execute: async (input) => {
      calls += 1;
      return adapter.execute(input);
    },
    settle: (input) => adapter.settle(input),
    observe: (input) => adapter.observe(input),
    get calls() {
      return calls;
    },
  };
}

const settleNow = (caseDoc, observation, signer, store) =>
  settleCase({ caseDoc, observation, signer, now: new Date().toISOString(), store });

/* -------------------------------------------------------------- happy path */

section('Happy path: authorize → execute → settle → independent verdict');
const issuer = makeSigner();
const issuerKeys = [issuer.publicKey];
const memory = createMemoryAssuranceStore();
const happyIntent = makeIntent({ paymentId: 'pay_happy', amount: '5' });
const authorized = (await authorizeCase({
  actor: { uid: 'uid_1', username: 'pioneer_1', kind: 'human' },
  intent: happyIntent,
  policy: allowPolicy(),
  nonce: '1',
  idempotencyKey: 'happy:pay_happy',
  signer: issuer,
  store: memory,
}));
const happyCase = authorized.case;
ok('an ALLOW authorization seals intent, policy and nonce', happyCase.state === STATE.AUTHORIZED && /^[0-9a-f]{64}$/.test(happyCase.authorization_proof.proof));
const happyReplay = (await authorizeCase({
  actor: { uid: 'uid_1', username: 'pioneer_1', kind: 'human' },
  intent: happyIntent,
  policy: allowPolicy(),
  nonce: '1',
  idempotencyKey: 'happy:pay_happy',
  signer: issuer,
  store: memory,
}));
ok('the authorization is idempotent for the same key and case', happyReplay.replay === true);

const happyAdapter = countingAdapter(createPiPaymentAdapter({ transport: sandbox(), appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' }));
const executed = await executeCase({
  caseDoc: happyCase,
  input: happyIntent,
  adapter: happyAdapter,
  issuerPublicKeys: issuerKeys,
  store: memory,
});
ok('the approved input executes exactly once', executed.executed === true && happyAdapter.calls === 1 && happyCase.state === STATE.EXECUTED);
ok('execution is bound to the authorization proof', happyCase.execution_commitment.authorizationProof === happyCase.authorization_proof.proof);
const observation = happyCase.execution_commitment.result.observation;
const completion = await happyAdapter.settle({ caseId: happyCase.caseId, intent: happyIntent, txid: observation.txid });
const settled = await settleNow(happyCase, completion.observation, issuer, memory);
ok('matching settlement evidence produces ALLOW and SETTLED', settled.verdict === VERDICT.ALLOW && happyCase.state === STATE.SETTLED);
const verified = verifyAssuranceCase(happyCase, { issuerPublicKeys: issuerKeys });
ok('the whole case verifies with the pinned key', verified.valid === true && verified.settled === true, JSON.stringify(verified.failures));
const settledProof = happyCase.verification_result.proof;
const duplicateSettle = await settleNow(happyCase, observation, issuer, memory);
ok(
  're-settling a SETTLED case is a replay, not a new verdict',
  duplicateSettle.replay === true && duplicateSettle.settled === true && happyCase.verification_result.proof === settledProof
);
ok('the case exposes the five linked elements', Boolean(
  happyCase.intentCommitment &&
    happyCase.authorization_proof.proof &&
    happyCase.execution_commitment.commitment &&
    happyCase.settlement_evidence.commitment &&
    happyCase.verification_result.proof
));

/* -------------------------------------------------- 1. amount after approval */

section('1. Changing the amount after approval');
const amountStore = createMemoryAssuranceStore();
const amountCase = (await authorizeCase({
  actor: { uid: 'uid_2', username: 'pioneer_2', kind: 'human' },
  intent: makeIntent({ paymentId: 'pay_amount', amount: '5' }),
  policy: allowPolicy(),
  nonce: '2',
  signer: issuer,
  store: amountStore,
})).case;
const amountAdapter = countingAdapter(createPiPaymentAdapter({ transport: sandbox(), appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' }));
const amountAttack = await rejectsWith(
  executeCase({
    caseDoc: amountCase,
    input: makeIntent({ paymentId: 'pay_amount', amount: '6' }),
    adapter: amountAdapter,
    issuerPublicKeys: issuerKeys,
    store: amountStore,
  }),
  'INPUT_MISMATCH'
);
ok('a changed amount is refused before the adapter runs', amountAttack.code === 'INPUT_MISMATCH' && amountAdapter.calls === 0);
ok('the case stays AUTHORIZED after the refused input', amountCase.state === STATE.AUTHORIZED);

/* --------------------------------------------------- 2. payee after approval */

section('2. Changing the recipient after approval');
const payeeAttack = await rejectsWith(
  executeCase({
    caseDoc: amountCase,
    input: makeIntent({ paymentId: 'pay_amount', amount: '5', destination: OTHER }),
    adapter: amountAdapter,
    issuerPublicKeys: issuerKeys,
    store: amountStore,
  }),
  'INPUT_MISMATCH'
);
ok('a changed destination is refused before the adapter runs', payeeAttack.code === 'INPUT_MISMATCH' && amountAdapter.calls === 0);

/* --------------------------------------------------- 3. forged approval */

section('3. Forged approval from the frontend');
const forgedCase = JSON.parse(JSON.stringify(amountCase));
forgedCase.authorization_proof.decision.reason = 'edited after signing';
forgedCase.authorization_proof.policy.reason = 'edited after signing';
forgedCase.state = STATE.AUTHORIZED;
ok('an edited decision breaks the authorization proof', verifyAssuranceCase(forgedCase, { issuerPublicKeys: issuerKeys }).valid === false);
const attacker = makeSigner();
const attackerCase = (await authorizeCase({
  actor: { uid: 'uid_3', username: 'attacker', kind: 'human' },
  intent: makeIntent({ paymentId: 'pay_forged', amount: '5' }),
  policy: allowPolicy(),
  nonce: '3',
  signer: attacker,
  store: createMemoryAssuranceStore(),
})).case;
const forgedSeal = verifyAssuranceCase(attackerCase, { issuerPublicKeys: issuerKeys });
ok('a proof signed by an unpinned key is refused', forgedSeal.valid === false && forgedSeal.failures.some((f) => /seal/.test(f)));
const forgedExec = await rejectsWith(
  executeCase({
    caseDoc: attackerCase,
    input: attackerCase.intent,
    adapter: amountAdapter,
    issuerPublicKeys: issuerKeys,
    store: createMemoryAssuranceStore(),
  }),
  'AUTHORIZATION_INVALID'
);
ok('execution refuses an unpinned authorization seal', forgedExec.code === 'AUTHORIZATION_INVALID');

/* --------------------------------------------------- 4. replay */

section('4. Reusing the same authorization or transaction');
const replayStore = createMemoryAssuranceStore();
const replayIntent = makeIntent({ paymentId: 'pay_replay', amount: '5' });
const replayCase = (await authorizeCase({
  actor: { uid: 'uid_4', username: 'pioneer_4', kind: 'human' },
  intent: replayIntent,
  policy: allowPolicy(),
  nonce: '4',
  signer: issuer,
  store: replayStore,
})).case;
const replayAdapter = countingAdapter(createPiPaymentAdapter({ transport: sandbox(), appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' }));
await executeCase({ caseDoc: replayCase, input: replayIntent, adapter: replayAdapter, issuerPublicKeys: issuerKeys, store: replayStore });
const secondExecute = await executeCase({
  caseDoc: replayCase,
  input: replayIntent,
  adapter: replayAdapter,
  issuerPublicKeys: issuerKeys,
  store: replayStore,
});
ok('a repeated execution is a replay, not a second effect', secondExecute.replay === true && replayAdapter.calls === 1);
const nonceReplay = await rejectsWith(
  Promise.resolve().then(() =>
    authorizeCase({
      actor: { uid: 'uid_4', username: 'pioneer_4', kind: 'human' },
      intent: makeIntent({ paymentId: 'pay_other', amount: '5' }),
      policy: allowPolicy(),
      nonce: '4',
      signer: issuer,
      store: replayStore,
    })
  ),
  'NONCE_REUSED'
);
ok('a used nonce cannot authorize a different case', nonceReplay.code === 'NONCE_REUSED');

/* --------------------------------------------------- 5. concurrent nonce */

section('5. Two concurrent processes with the same nonce');
const raceDir = mkdtempSync(join(tmpdir(), 'cg-assurance-race-'));
const racePath = join(raceDir, 'assurance.db');
const startAt = Date.now() + 900;
const race = (amount) =>
  spawn(process.execPath, [
    fileURLToPath(import.meta.url),
    '--nonce-child',
    JSON.stringify({ path: racePath, startAt, uid: 'uid_race', nonce: 'race-1', amount }),
  ], { encoding: 'utf8' });
const childA = race('5');
const childB = race('6');
const outputs = await Promise.all(
  [[childA, 'A'], [childB, 'B']].map(
    ([child, label]) =>
      new Promise((resolve) => {
        let text = '';
        child.stdout.on('data', (chunk) => (text += chunk));
        child.stderr.on('data', (chunk) => (text += chunk));
        child.on('close', () => {
          const line = text.split('\n').map((l) => l.trim()).find((l) => l === 'OK' || l.startsWith('CONFLICT:'));
          resolve({ label, text: line || text.trim() });
        });
      })
  )
);
const wins = outputs.filter((o) => o.text === 'OK');
const conflicts = outputs.filter((o) => o.text.startsWith('CONFLICT:NONCE_REUSED'));
ok('exactly one concurrent writer wins the nonce', wins.length === 1 && conflicts.length === 1, JSON.stringify(outputs));
const raceStore = createSqliteAssuranceStore({ path: racePath });
ok('the database holds exactly one case for that nonce', raceStore.list().length === 1, String(raceStore.list().length));
raceStore.close();
rmSync(raceDir, { recursive: true, force: true });

/* --------------------------------------------------- 6. duplicate/forged callback */

section('6. Duplicate and forged settlement callbacks');
const callbackIntent = makeIntent({ paymentId: 'pay_callback', amount: '5' });
const callbackCase = (await authorizeCase({
  actor: { uid: 'uid_6', username: 'pioneer_6', kind: 'human' },
  intent: callbackIntent,
  policy: allowPolicy(),
  nonce: '6',
  signer: issuer,
  store: createMemoryAssuranceStore(),
})).case;
const callbackAdapter = createPiPaymentAdapter({ transport: sandbox(), appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' });
await executeCase({ caseDoc: callbackCase, input: callbackIntent, adapter: callbackAdapter, issuerPublicKeys: issuerKeys });
const firstCallback = await callbackAdapter.settle({ caseId: callbackCase.caseId, intent: callbackIntent, txid: callbackCase.execution_commitment.result.observation.txid });
const duplicateCallback = await callbackAdapter.settle({ caseId: callbackCase.caseId, intent: callbackIntent, txid: firstCallback.observation.txid });
ok('the same callback twice is idempotent, not a second settlement', duplicateCallback.duplicate === true);
const forgedCallback = await rejectsWith(
  callbackAdapter.settle({ caseId: callbackCase.caseId, intent: callbackIntent, txid: 'f'.repeat(64) }),
  'TXID_MISMATCH'
);
ok('a forged callback txid is refused', forgedCallback.code === 'TXID_MISMATCH');

/* --------------------------------------------------- 7. settlement changed after simulation */

section('7. Settlement state changed after the simulation');
const simulationIntent = makeIntent({ paymentId: 'pay_sim', amount: '5' });
const simulationCase = (await authorizeCase({
  actor: { uid: 'uid_7', username: 'pioneer_7', kind: 'human' },
  intent: simulationIntent,
  policy: allowPolicy(),
  nonce: '7',
  signer: issuer,
  store: createMemoryAssuranceStore(),
})).case;
const simulationAdapter = createPiPaymentAdapter({ transport: sandbox(), appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' });
await executeCase({ caseDoc: simulationCase, input: simulationIntent, adapter: simulationAdapter, issuerPublicKeys: issuerKeys });
const changedSettlement = await settleNow(
  simulationCase,
  { identifier: 'pay_sim', amount: '50', payee: WALLET, invoiceId: 'inv_1', txid: 'a'.repeat(64), verified: true, status: 'completed' },
  issuer
);
ok('a settlement that moved more than approved is BLOCK', changedSettlement.verdict === VERDICT.BLOCK && simulationCase.state === STATE.BLOCKED);
ok('a BLOCK is never reported as settled', changedSettlement.settled === false && verifyAssuranceCase(simulationCase, { issuerPublicKeys: issuerKeys }).settled === false);
const blockedResettle = await rejectsWith(
  Promise.resolve().then(() =>
    settleNow(
      simulationCase,
      { identifier: 'pay_sim', amount: '5', payee: WALLET, invoiceId: 'inv_1', txid: 'a'.repeat(64), verified: true, status: 'completed' },
      issuer
    )
  ),
  'CASE_BLOCKED'
);
ok('a BLOCKED case cannot be re-settled into success', blockedResettle.code === 'CASE_BLOCKED' && simulationCase.state === STATE.BLOCKED);

/* --------------------------------------------------- 8. transport failure */

section('8. Connection failure during confirmation');
const downTransport = {
  mode: 'sandbox',
  approve: async () => {
    const err = new Error('platform unreachable');
    err.code = 'TRANSPORT_DOWN';
    throw err;
  },
  getPayment: async () => ({}),
  complete: async () => ({}),
};
const downIntent = makeIntent({ paymentId: 'pay_down', amount: '5' });
const downCase = (await authorizeCase({
  actor: { uid: 'uid_8', username: 'pioneer_8', kind: 'human' },
  intent: downIntent,
  policy: allowPolicy(),
  nonce: '8',
  signer: issuer,
  store: createMemoryAssuranceStore(),
})).case;
const downAdapter = createPiPaymentAdapter({ transport: downTransport, appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' });
const downExec = await executeCase({ caseDoc: downCase, input: downIntent, adapter: downAdapter, issuerPublicKeys: issuerKeys });
ok('a transport failure leaves the case pending, never authorized-success', downExec.pending === true && downCase.state === STATE.PENDING_RECONCILIATION);
const downSettle = await settleNow(downCase, {}, issuer);
ok('reconciling without evidence stays UNKNOWN and pending', downSettle.verdict === VERDICT.UNKNOWN && downCase.state === STATE.PENDING_RECONCILIATION && downSettle.settled === false);

/* --------------------------------------------------- 9. UNKNOWN is not success */

section('9. UNKNOWN instead of SUCCESS');
const unknownIntent = makeIntent({ paymentId: 'pay_unknown', amount: '5' });
const unknownCase = (await authorizeCase({
  actor: { uid: 'uid_9', username: 'pioneer_9', kind: 'human' },
  intent: unknownIntent,
  policy: allowPolicy(),
  nonce: '9',
  signer: issuer,
  store: createMemoryAssuranceStore(),
})).case;
const unknownAdapter = createPiPaymentAdapter({ transport: sandbox(), appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' });
await executeCase({ caseDoc: unknownCase, input: unknownIntent, adapter: unknownAdapter, issuerPublicKeys: issuerKeys });
const unknownSettle = await settleNow(
  unknownCase,
  { identifier: 'pay_unknown', amount: '5', payee: WALLET, invoiceId: 'inv_1', txid: null, verified: false, status: 'approved' },
  issuer
);
ok('missing txid/verification is UNKNOWN', unknownSettle.verdict === VERDICT.UNKNOWN);
ok('UNKNOWN is pending and never SETTLED', unknownCase.state === STATE.PENDING_RECONCILIATION && unknownSettle.settled === false);
const unknownVerdict = verifyAssuranceCase(unknownCase, { issuerPublicKeys: issuerKeys });
ok('the case verifies but its verdict is UNKNOWN, not ALLOW', unknownVerdict.valid === true && unknownVerdict.verdict === VERDICT.UNKNOWN);
const unknownAuthCase = (await authorizeCase({
  actor: { uid: 'uid_9b', username: 'pioneer_9b', kind: 'human' },
  intent: makeIntent({ paymentId: 'pay_unknown_auth', amount: '5' }),
  policy: {
    verdict: VERDICT.UNKNOWN,
    reason: 'payment reference is missing',
    code: 'EVIDENCE_MISSING',
    checks: [{ id: 'payment', label: 'Payment reference present', pass: false, detail: 'missing' }],
  },
  nonce: '9b',
  signer: issuer,
  store: createMemoryAssuranceStore(),
})).case;
const unknownAuthVerdict = verifyAssuranceCase(unknownAuthCase, { issuerPublicKeys: issuerKeys });
ok(
  'an UNKNOWN authorization is pending, not BLOCKED and not authorised',
  unknownAuthCase.state === STATE.PENDING_RECONCILIATION && unknownAuthVerdict.verdict === VERDICT.UNKNOWN && unknownAuthVerdict.settled === false
);
const pendingExec = await rejectsWith(
  executeCase({ caseDoc: unknownAuthCase, input: unknownAuthCase.intent, adapter: amountAdapter, issuerPublicKeys: issuerKeys }),
  'CASE_NOT_AUTHORIZED'
);
ok('a pending authorization cannot execute', pendingExec.code === 'CASE_NOT_AUTHORIZED');

/* --------------------------------------------------- 10. agent scope escalation */

section('10. AI agent privilege escalation');
const agentStore = createMemoryAssuranceStore();
const agentActor = {
  uid: 'agent_1',
  username: 'agent_payer',
  kind: 'agent',
  scopes: { operations: ['pi.payment'], maxAmountPi: '5', destinations: [WALLET] },
};
const agentOver = (await authorizeCase({
  actor: agentActor,
  intent: makeIntent({ paymentId: 'pay_agent', amount: '50' }),
  policy: allowPolicy(),
  nonce: '10',
  signer: issuer,
  store: agentStore,
})).case;
ok('an agent over its amount limit is BLOCKED at authorization', agentOver.state === STATE.BLOCKED && agentOver.authorization_proof.decision.code === 'SCOPE_EXCEEDED');
const agentEscalate = await rejectsWith(
  executeCase({ caseDoc: agentOver, input: agentOver.intent, adapter: amountAdapter, issuerPublicKeys: issuerKeys, store: agentStore }),
  'CASE_NOT_AUTHORIZED'
);
ok('a blocked agent case cannot execute', agentEscalate.code === 'CASE_NOT_AUTHORIZED');
const agentWrongTarget = (await authorizeCase({
  actor: agentActor,
  intent: makeIntent({ paymentId: 'pay_agent_2', amount: '5', destination: OTHER }),
  policy: allowPolicy(),
  nonce: '11',
  signer: issuer,
  store: agentStore,
})).case;
ok('an agent outside its destination allowlist is BLOCKED', agentWrongTarget.state === STATE.BLOCKED);

/* --------------------------------------------------- 11. tamper evidence receipt */

section('11. Tampering with an evidence receipt');
const receiptSigner = makeSigner();
const receiptKey = createHash('sha256').update('assurance-suite').digest('hex');
const receipt = buildEvidenceReceipt({
  key: receiptKey,
  signer: receiptSigner,
  subject: { receiptId: 'rcpt_assurance', paymentId: 'pay_happy', amountPi: 5, payee: WALLET },
  steps: [
    { seq: 1, kind: 'intent', at: '2026-12-10T00:00:00.000Z', payload: { amountPi: 5 } },
    { seq: 2, kind: 'settlement', at: '2026-12-10T00:01:00.000Z', payload: { txid: 't'.repeat(16) } },
  ],
  checks: [{ id: 'amount', label: 'Amount matches', pass: true, detail: '5 Pi' }],
  verdict: 'ALLOW',
  reason: 'authorization and settlement match',
  network: 'testnet',
  mode: 'sandbox',
});
ok('the untouched receipt verifies', verifyReceipt(receipt, { issuerPublicKey: receiptSigner.publicKey }).status === 'VALID');
const tamperedReceipt = JSON.parse(JSON.stringify(receipt));
tamperedReceipt.steps[1].payload.txid = 'x'.repeat(16);
ok('editing one receipt step is TAMPERED', verifyReceipt(tamperedReceipt, { issuerPublicKey: receiptSigner.publicKey }).status === 'TAMPERED');

/* --------------------------------------------------- 12. independent verification */

section('12. Verification without the original CoreGuard server');
const evidenceDir = mkdtempSync(join(tmpdir(), 'cg-assurance-independent-'));
const caseFile = join(evidenceDir, 'case.json');
const tamperedCaseFile = join(evidenceDir, 'case.tampered.json');
const receiptFile = join(evidenceDir, 'receipt.json');
writeFileSync(caseFile, JSON.stringify(happyCase));
const cliCase = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-assurance-case.mjs'), caseFile, '--key', issuer.publicKey], { encoding: 'utf8' });
ok('the independent case verifier accepts the case', cliCase.status === 0 && /ACCEPTED/.test(cliCase.stdout), (cliCase.stdout || cliCase.stderr).slice(-300));
const tamperedCase = JSON.parse(JSON.stringify(happyCase));
tamperedCase.intent.amount = '6';
writeFileSync(tamperedCaseFile, JSON.stringify(tamperedCase));
const cliTamperedCase = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-assurance-case.mjs'), tamperedCaseFile, '--key', issuer.publicKey], { encoding: 'utf8' });
ok('the independent case verifier refuses an edited intent', cliTamperedCase.status !== 0 && /NOT ACCEPTED/.test(cliTamperedCase.stdout + cliTamperedCase.stderr));
writeFileSync(receiptFile, JSON.stringify(receipt));
const cliReceipt = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-receipt.mjs'), receiptFile, '--key', receiptSigner.publicKey], { encoding: 'utf8' });
ok('the independent receipt verifier accepts the receipt', cliReceipt.status === 0 && /ACCEPTED/.test(cliReceipt.stdout), (cliReceipt.stdout || cliReceipt.stderr).slice(-300));
rmSync(evidenceDir, { recursive: true, force: true });

/* --------------------------------------------------- proof backend */

section('Proof backend: signed Merkle inclusion proof');
const proof = buildEvidenceProof({
  signer: issuer,
  issuedAt: '2026-12-10T00:00:00.000Z',
  items: [
    { id: 'rcpt_assurance', type: 'receipt', digest: receipt.chainHead },
    { id: 'case_happy', type: 'assurance', digest: happyCase.caseId === undefined ? '0'.repeat(64) : sha256(happyCase.caseId) },
    { id: 'case_amount', type: 'assurance', digest: sha256(amountCase.caseId) },
  ],
});
const proofCheck = verifyEvidenceProof(proof, { pinnedIssuers: issuerKeys });
ok('a signed proof over evidence items is PROVEN', proofCheck.valid === true && proofCheck.verdict === 'PROVEN' && proof.merkle.proofs.length === 3, JSON.stringify(proofCheck.failures));
const proofDir = mkdtempSync(join(tmpdir(), 'cg-proof-'));
const proofFile = join(proofDir, 'proof.json');
const tamperedProofFile = join(proofDir, 'proof.tampered.json');
writeFileSync(proofFile, JSON.stringify(proof));
const cliProof = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-proof.mjs'), proofFile, '--key', issuer.publicKey], { encoding: 'utf8' });
ok('the independent proof verifier accepts the proof', cliProof.status === 0 && /PROVEN/.test(cliProof.stdout), (cliProof.stdout || cliProof.stderr).slice(-300));
const tamperedProof = JSON.parse(JSON.stringify(proof));
tamperedProof.items[0].digest = '0'.repeat(64);
ok('editing an item digest is NOT_PROVEN', verifyEvidenceProof(tamperedProof, { pinnedIssuers: issuerKeys }).verdict === 'NOT_PROVEN');
writeFileSync(tamperedProofFile, JSON.stringify(tamperedProof));
const cliTamperedProof = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-proof.mjs'), tamperedProofFile, '--key', issuer.publicKey], { encoding: 'utf8' });
ok('the independent verifier refuses the edited proof', cliTamperedProof.status !== 0 && /NOT PROVEN/.test(cliTamperedProof.stdout + cliTamperedProof.stderr));
rmSync(proofDir, { recursive: true, force: true });

/* --------------------------------------------------- durable reload */

section('Durable store: reload and append-only events');
const durableDir = mkdtempSync(join(tmpdir(), 'cg-assurance-durable-'));
const durablePath = join(durableDir, 'assurance.db');
const durable = createSqliteAssuranceStore({ path: durablePath });
const durableIntent = makeIntent({ paymentId: 'pay_durable', amount: '5' });
const durableCase = (await authorizeCase({
  actor: { uid: 'uid_durable', username: 'durable', kind: 'human' },
  intent: durableIntent,
  policy: allowPolicy(),
  nonce: '12',
  idempotencyKey: 'durable:pay_durable',
  signer: issuer,
  store: durable,
})).case;
const durableReload = createSqliteAssuranceStore({ path: durablePath });
ok('a case survives a store reopen', durableReload.get(durableCase.caseId)?.caseId === durableCase.caseId);
ok('the idempotency key survives a reopen', durableReload.findByIdempotencyKey('durable:pay_durable')?.caseId === durableCase.caseId);
const { DatabaseSync } = await import('node:sqlite');
const rawDb = new DatabaseSync(durablePath);
let eventUpdateRefused = false;
try {
  rawDb.exec("UPDATE case_events SET json = '{}' WHERE case_id = '" + durableCase.caseId + "'");
} catch (err) {
  eventUpdateRefused = /append-only/i.test(String(err.message));
}
rawDb.close();
ok('case event rows are append-only at the database', eventUpdateRefused);
durableReload.close();
durable.close();
rmSync(durableDir, { recursive: true, force: true });

/* ------------------------------------ adapter live re-read idempotency */

section('Adapter re-reads live platform state before approving');
{
  const makeLiveStub = (initialStatus) => {
    const payment = {
      identifier: 'pay_live_stub',
      amount: '5',
      payee: WALLET,
      invoiceId: 'inv_1',
      txid: 't'.repeat(64),
      verified: true,
      status: initialStatus,
    };
    let approveCalls = 0;
    return {
      mode: 'live',
      get approveCalls() {
        return approveCalls;
      },
      approve: async () => {
        approveCalls += 1;
        payment.status = 'approved';
        return {};
      },
      getPayment: async () => ({ ...payment }),
      complete: async () => ({}),
    };
  };
  const stubPending = makeLiveStub('pending');
  const pendingAdapter = createPiPaymentAdapter({ transport: stubPending, appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' });
  const pendingResult = await pendingAdapter.execute({ caseId: 'case_live_pending', intent: makeIntent({ paymentId: 'pay_live_stub' }) });
  ok('a pending live payment is approved exactly once', stubPending.approveCalls === 1 && pendingResult.duplicate !== true);
  const stubApproved = makeLiveStub('approved');
  const approvedAdapter = createPiPaymentAdapter({ transport: stubApproved, appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' });
  const approvedResult = await approvedAdapter.execute({ caseId: 'case_live_approved', intent: makeIntent({ paymentId: 'pay_live_stub' }) });
  ok('an already-approved live payment is not approved again', stubApproved.approveCalls === 0 && approvedResult.duplicate === true);
  const stubCompleted = makeLiveStub('completed');
  const completedAdapter = createPiPaymentAdapter({ transport: stubCompleted, appWallet: WALLET, allowlist: [WALLET], maxAmountPi: '10' });
  const completedResult = await completedAdapter.execute({
    caseId: 'case_live_completed',
    intent: makeIntent({ paymentId: 'pay_live_stub' }),
  });
  ok(
    'a completed live payment is a duplicate, never re-approved',
    stubCompleted.approveCalls === 0 && completedResult.duplicate === true && completedResult.observation.status === 'completed'
  );
}

/* ------------------------------------------- exhaustive tamper mutations */

section('Exhaustive tamper mutations (every verifier must refuse)');
const clone = (value) => JSON.parse(JSON.stringify(value));
const caseMutations = [
  ['verification verdict flipped to BLOCK', (d) => { d.verification_result.verdict = 'BLOCK'; }],
  ['a verification check flipped to failed', (d) => { d.verification_result.checks[0].pass = false; }],
  ['authorization proof zeroed', (d) => { d.authorization_proof.proof = '0'.repeat(64); }],
  ['authorization seal truncated', (d) => { d.authorization_proof.seal.value = d.authorization_proof.seal.value.slice(0, 20); }],
  ['authorization policy check flipped', (d) => { d.authorization_proof.policy.checks[0].pass = false; }],
  ['actor uid changed', (d) => { d.actor.uid = 'uid_someone_else'; }],
  ['authorization nonce changed', (d) => { d.authorization_proof.nonce = '999'; }],
  ['intent memo changed', (d) => { d.intent.memo = 'inv_other'; }],
  ['intent destination changed', (d) => { d.intent.destination = OTHER; }],
  ['execution grafted from another case', (d) => { d.execution_commitment = clone(unknownCase.execution_commitment); }],
  ['settlement txid changed', (d) => { d.settlement_evidence.observation.txid = 'e'.repeat(64); }],
  ['settlement amount changed', (d) => { d.settlement_evidence.observation.amount = '9'; }],
  ['event detail edited', (d) => { d.events[0].detail.nonce = 'tampered'; }],
  ['last event removed', (d) => { d.events.pop(); }],
  ['events reordered', (d) => { d.events.reverse(); }],
  ['authorization expiry moved', (d) => { d.authorization_proof.expiresAt = '2999-01-01T00:00:00.000Z'; }],
  ['SETTLED downgraded to EXECUTED', (d) => { d.state = 'EXECUTED'; }],
  ['caseId altered', (d) => { d.caseId = 'case_' + '0'.repeat(40); }],
];
for (const [name, mutate] of caseMutations) {
  const doc = clone(happyCase);
  mutate(doc);
  ok(`mutation refused (case): ${name}`, verifyAssuranceCase(doc, { issuerPublicKeys: issuerKeys }).valid === false);
}
const receiptMutations = [
  ['receipt verdict flipped', (d) => { d.verdict = 'BLOCK'; }],
  ['receipt step payload edited', (d) => { d.steps[0].payload.amountPi = 999; }],
  ['receipt step removed', (d) => { d.steps.pop(); }],
  ['receipt steps reordered', (d) => { d.steps.reverse(); }],
  ['receipt chain head zeroed', (d) => { d.chainHead = '0'.repeat(64); }],
  ['receipt merkle root zeroed', (d) => { if (d.merkle) d.merkle.root = '0'.repeat(64); }],
  ['receipt check flipped to failed', (d) => { d.checks[0].pass = false; }],
  ['receipt subject amount edited', (d) => { d.subject.amountPi = 999; }],
];
for (const [name, mutate] of receiptMutations) {
  const doc = clone(receipt);
  mutate(doc);
  ok(`mutation refused (receipt): ${name}`, verifyReceipt(doc, { issuerPublicKey: receiptSigner.publicKey }).status !== 'VALID');
}
const proofMutations = [
  ['proof item digest zeroed', (d) => { d.items[0].digest = '0'.repeat(64); }],
  ['proof items reordered', (d) => { d.items.reverse(); }],
  ['proof signature replaced', (d) => { d.signature = Buffer.alloc(64).toString('base64'); }],
  ['proof issuer replaced', (d) => { d.issuer = attacker.publicKey; }],
  ['proof inclusion entry removed', (d) => { d.merkle.proofs.pop(); }],
  ['proof leaves swapped', (d) => { const leaf = d.merkle.proofs[0].leaf; d.merkle.proofs[0].leaf = d.merkle.proofs[1].leaf; d.merkle.proofs[1].leaf = leaf; }],
];
for (const [name, mutate] of proofMutations) {
  const doc = clone(proof);
  mutate(doc);
  ok(`mutation refused (proof): ${name}`, verifyEvidenceProof(doc, { pinnedIssuers: issuerKeys }).verdict !== 'PROVEN');
}

/* --------------------------------------- malformed inputs never crash */

section('Malformed inputs are refused gracefully (no verifier crashes)');
{
  const malformedCases = [
    ['null', null],
    ['a number', 42],
    ['a string', 'x'],
    ['an array', []],
    ['an empty object', {}],
    ['wrong-typed events', { v: 'cg-assurance-case/1', protocol: 'cg-assurance/1', intent: {}, actor: {}, authorization_proof: {}, events: 'nope' }],
  ];
  for (const [label, doc] of malformedCases) {
    let result = null;
    let threw = false;
    try {
      result = verifyAssuranceCase(doc, { issuerPublicKeys: issuerKeys });
    } catch {
      threw = true;
    }
    ok(`malformed case refused without throwing (${label})`, !threw && result && result.valid === false);
  }
  const malformedProofs = [
    ['null', null],
    ['a number', 42],
    ['an empty object', {}],
    ['items as a string', { v: 'cg-proof/1', items: 'nope' }],
  ];
  for (const [label, doc] of malformedProofs) {
    let result = null;
    let threw = false;
    try {
      result = verifyEvidenceProof(doc, { pinnedIssuers: issuerKeys });
    } catch {
      threw = true;
    }
    ok(`malformed proof refused without throwing (${label})`, !threw && result && result.verdict === 'NOT_PROVEN');
  }
  const malformedReceipts = [
    ['null', null],
    ['a number', 42],
    ['an empty object', {}],
    ['schema only, no steps', { schema: 'cg-pi-receipt/2' }],
  ];
  for (const [label, doc] of malformedReceipts) {
    let result = null;
    let threw = false;
    try {
      result = verifyReceipt(doc, {});
    } catch {
      threw = true;
    }
    ok(`malformed receipt refused without throwing (${label})`, !threw && result && result.status !== 'VALID');
  }

  const badDir = mkdtempSync(join(tmpdir(), 'cg-malformed-'));
  const badCase = join(badDir, 'case.json');
  const badProof = join(badDir, 'proof.json');
  const badReceipt = join(badDir, 'receipt.json');
  writeFileSync(badCase, JSON.stringify({ v: 123, events: 'nope', actor: 'x' }));
  writeFileSync(badProof, JSON.stringify({ v: 'cg-proof/1', items: 'nope' }));
  writeFileSync(badReceipt, JSON.stringify({ schema: 'cg-pi-receipt/2' }));
  const cliCase = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-assurance-case.mjs'), badCase], { encoding: 'utf8' });
  ok(
    'the standalone case verifier refuses garbage cleanly (exit 1, no stack trace)',
    cliCase.status === 1 && /NOT ACCEPTED/.test(cliCase.stdout) && !/at \S+ \(/.test(cliCase.stderr || ''),
    `status ${cliCase.status}: ${(cliCase.stdout + cliCase.stderr).slice(-200)}`
  );
  const cliProof = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-proof.mjs'), badProof], { encoding: 'utf8' });
  ok(
    'the standalone proof verifier refuses garbage cleanly (exit 1, no stack trace)',
    cliProof.status === 1 && /NOT PROVEN/.test(cliProof.stdout) && !/at \S+ \(/.test(cliProof.stderr || ''),
    `status ${cliProof.status}: ${(cliProof.stdout + cliProof.stderr).slice(-200)}`
  );
  const cliReceipt = spawnSync(process.execPath, [join(ROOT, 'scripts/verify-receipt.mjs'), badReceipt], { encoding: 'utf8' });
  ok(
    'the standalone receipt verifier refuses garbage cleanly',
    cliReceipt.status !== 0 && !/at \S+ \(/.test(cliReceipt.stderr || ''),
    `status ${cliReceipt.status}: ${(cliReceipt.stdout + cliReceipt.stderr).slice(-200)}`
  );
  rmSync(badDir, { recursive: true, force: true });
}

/* ------------------------------------------------------------------ totals */

console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log(`failed: ${failures.join(' | ')}`);
  process.exit(1);
}
process.exit(0);

function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}
