#!/usr/bin/env node
// Independent verifier for one cg-assurance/1 case. Imports no CoreGuard code:
// it re-derives the canonical encoding, every element digest, the case id, the
// event chain and the Ed25519 seals from the file it is given.
//
//   node scripts/verify-assurance-case.mjs case.json
//   node scripts/verify-assurance-case.mjs case.json --key <base64 SPKI>
//
// Exit 0 only when every link holds. Exit 1 on any disagreement.

import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Malformed input must be a refusal, not a stack trace: a verifier that
// crashes loudly on garbage teaches callers to ignore it.
process.on('uncaughtException', (err) => {
  console.log(`\nNOT ACCEPTED — malformed input refused: ${err.message}`);
  process.exit(1);
});

const PROTOCOL = 'cg-assurance/1';
const CASE_VERSION = 'cg-assurance-case/1';
const ELEMENT_VERSION = 'cg-assurance-element/1';
const HEX64 = /^[0-9a-f]{64}$/;

/* canonical: must match server/canonical.mjs exactly */
const canonical = (value) => {
  const encode = (v) => {
    if (v === null) return 'null';
    const t = typeof v;
    if (t === 'string') return JSON.stringify(v);
    if (t === 'boolean') return v ? 'b:1' : 'b:0';
    if (t === 'number') {
      if (!Number.isFinite(v)) throw new TypeError('non-finite number');
      return Object.is(v, -0) ? 'n:-0' : 'n:' + String(v);
    }
    if (t !== 'object') throw new TypeError(`unsupported type ${t}`);
    if (Array.isArray(v)) return '[' + v.map(encode).join(',') + ']';
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) throw new TypeError('unsupported object');
    const keys = Object.keys(v).sort();
    for (const k of keys) if (v[k] === undefined) throw new TypeError(`undefined value for key ${JSON.stringify(k)}`);
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + encode(v[k])).join(',') + '}';
  };
  return encode(value);
};
const sha256hex = (input) => createHash('sha256').update(String(input)).digest('hex');
const elementDigest = (domain, body) =>
  sha256hex(canonical({ v: ELEMENT_VERSION, protocol: PROTOCOL, domain, ...body }));

const args = process.argv.slice(2);
const keyFlag = args.indexOf('--key');
const publicKeyB64 = keyFlag >= 0 ? args[keyFlag + 1] : null;
const file = args.find((a) => !a.startsWith('--') && a !== publicKeyB64);
if (!file) {
  console.error('usage: node scripts/verify-assurance-case.mjs <case.json> [--key <base64 SPKI>]');
  process.exit(2);
}

let caseDoc;
try {
  caseDoc = JSON.parse(readFileSync(file, 'utf8'));
} catch (err) {
  console.error(`cannot read case: ${err.message}`);
  process.exit(2);
}

const problems = [];
const fail = (reason) => problems.push(reason);

const INTENT_FIELDS = ['v', 'network', 'paymentId', 'amount', 'asset', 'destination', 'memo'];
function checkIntent(intent) {
  if (!intent || typeof intent !== 'object') return 'intent is not an object';
  const keys = Object.keys(intent).sort();
  if (keys.length !== INTENT_FIELDS.length || INTENT_FIELDS.some((f) => !keys.includes(f))) return 'intent has the wrong field set';
  if (!/^(0|[1-9]\d*)(\.\d{1,7})?$/.test(String(intent.amount))) return 'intent amount is malformed';
  if (!/^G[A-Z2-7]{55}$/.test(String(intent.destination))) return 'intent destination is not a Pi address';
  if (intent.v !== 'PIAR/1') return 'intent version is not PIAR/1';
  return null;
}

if (caseDoc.v !== CASE_VERSION) fail(`schema is ${caseDoc.v || 'missing'}`);
if (caseDoc.protocol !== PROTOCOL) fail(`protocol is ${caseDoc.protocol || 'missing'}`);
if (checkIntent(caseDoc.intent)) fail(checkIntent(caseDoc.intent));

let intentCommitment = null;
if (caseDoc.intent) {
  intentCommitment = elementDigest('intent', { intent: caseDoc.intent });
  if (intentCommitment !== caseDoc.intentCommitment) fail('intent_commitment does not match the intent');
}
const actor = caseDoc.actor || {};
const actorCommitment = elementDigest('actor', {
  uid: actor.uid,
  username: actor.username,
  kind: actor.kind,
  scopes: actor.kind === 'agent' ? actor.scopes : null,
});
if (actorCommitment !== caseDoc.actorCommitment) fail('actorCommitment does not match the actor');

const auth = caseDoc.authorization_proof || {};
const expectedCaseId =
  'case_' +
  elementDigest('case', {
    operation: caseDoc.operation,
    intentCommitment,
    actorCommitment,
    nonce: auth.nonce,
  }).slice(0, 40);
if (expectedCaseId !== caseDoc.caseId) fail('caseId does not match intent, actor and nonce');

/* authorization */
const authCore = {
  v: ELEMENT_VERSION,
  protocol: PROTOCOL,
  domain: 'authorization',
  caseId: caseDoc.caseId,
  operation: caseDoc.operation,
  intentCommitment: caseDoc.intentCommitment,
  actorCommitment: caseDoc.actorCommitment,
  decision: auth.decision,
  policy: auth.policy,
  nonce: auth.nonce,
  issuedAt: auth.issuedAt,
  expiresAt: auth.expiresAt,
};
if (sha256hex(canonical(authCore)) !== auth.proof) fail('authorization proof does not match its core');
if (auth.intentCommitment !== caseDoc.intentCommitment) fail('authorization is bound to a different intent');
if (auth.policy && sha256hex(canonical(auth.policy.checks || [])) !== auth.policy.checksDigest) {
  fail('authorization policy checks digest does not match the checks');
}

function verifySeal(seal, message, label) {
  if (!publicKeyB64) return;
  try {
    if (!seal || typeof seal.value !== 'string') return fail(`${label} seal is missing`);
    if (seal.publicKey !== publicKeyB64) return fail(`${label} was not signed by the supplied key`);
    const key = createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' });
    if (!verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(seal.value, 'base64'))) {
      fail(`${label} seal does not verify`);
    }
  } catch (err) {
    fail(`${label} seal is unreadable: ${err.message}`);
  }
}
verifySeal(auth.seal, `${PROTOCOL}:authorization:${auth.proof}`, 'authorization');

/* event chain */
let prev = null;
for (const [index, event] of (caseDoc.events || []).entries()) {
  if (event.seq !== index + 1) fail(`event ${index} has the wrong sequence`);
  if (event.prev !== prev) fail(`event ${index} does not link to the previous event`);
  const hash = sha256hex(
    canonical({ caseId: caseDoc.caseId, seq: event.seq, at: event.at, type: event.type, detail: event.detail, prev: event.prev })
  );
  if (hash !== event.hash) fail(`event ${index} hash does not match its content`);
  prev = event.hash;
}

/* execution */
const execution = caseDoc.execution_commitment;
if (execution) {
  if (execution.authorizationProof !== auth.proof) fail('execution is bound to a different authorization proof');
  if (execution.caseId !== caseDoc.caseId) fail('execution is bound to a different case');
  if (execution.request?.inputCommitment !== caseDoc.intentCommitment) fail('execution input is a different intent');
  const core = {
    v: ELEMENT_VERSION,
    protocol: PROTOCOL,
    domain: 'execution',
    caseId: caseDoc.caseId,
    authorizationProof: auth.proof,
    request: execution.request,
    outcome: execution.outcome,
    result: execution.result,
    executedAt: execution.executedAt,
  };
  if (elementDigest('execution-commitment', core) !== execution.commitment) fail('execution_commitment does not match the data');
}

/* settlement */
const settlement = caseDoc.settlement_evidence;
if (settlement) {
  if (!execution) fail('settlement exists without execution');
  else if (settlement.executionCommitment !== execution.commitment) fail('settlement is bound to a different execution');
  const core = {
    v: ELEMENT_VERSION,
    protocol: PROTOCOL,
    domain: 'settlement',
    caseId: caseDoc.caseId,
    executionCommitment: execution?.commitment,
    observation: settlement.observation,
    observedAt: settlement.observedAt,
  };
  if (elementDigest('settlement-evidence', core) !== settlement.commitment) fail('settlement_evidence does not match the data');
}

/* verification result */
const result = caseDoc.verification_result;
if (result) {
  if (result.checksDigest !== sha256hex(canonical(result.checks || []))) fail('verification checks digest does not match the checks');
  if (result.verdict === 'ALLOW' && (result.checks || []).some((c) => !c.pass)) fail('ALLOW with a failed check');
  if (result.elements?.intent !== caseDoc.intentCommitment) fail('verification is bound to a different intent');
  if (result.elements?.authorization !== auth.proof) fail('verification is bound to a different authorization');
  if (result.elements?.execution !== execution?.commitment) fail('verification is bound to a different execution');
  if (result.elements?.settlement !== settlement?.commitment) fail('verification is bound to different settlement evidence');
  const core = {
    v: ELEMENT_VERSION,
    protocol: PROTOCOL,
    domain: 'verification',
    caseId: caseDoc.caseId,
    elements: result.elements,
    verdict: result.verdict,
    checks: result.checks,
    verifiedAt: result.verifiedAt,
    eventsHead: (caseDoc.events || []).length ? caseDoc.events[caseDoc.events.length - 1].hash : null,
  };
  if (sha256hex(canonical(core)) !== result.proof) fail('verification proof does not match its core');
  verifySeal(result.seal, `${PROTOCOL}:verification:${result.proof}`, 'verification');
  if (result.verdict === 'ALLOW' && caseDoc.state !== 'SETTLED') fail(`ALLOW but state is ${caseDoc.state}`);
  if (result.verdict === 'UNKNOWN' && caseDoc.state === 'SETTLED') fail('UNKNOWN must never be SETTLED');
  if (result.verdict === 'BLOCK' && caseDoc.state === 'SETTLED') fail('BLOCK must never be SETTLED');
} else if (caseDoc.state === 'SETTLED') {
  fail('SETTLED without a verification result');
}
const eventTypes = new Set((caseDoc.events || []).map((event) => event && event.type));
if (execution && !eventTypes.has('execution') && !eventTypes.has('execution_failed')) fail('execution exists without an execution event');
if (settlement && !eventTypes.has('settlement')) fail('settlement evidence exists without a settlement event');
if (caseDoc.state === 'EXECUTED' && !execution) fail('EXECUTED without execution commitment');
if (caseDoc.state === 'SETTLED' && !settlement) fail('SETTLED without settlement evidence');

const verdict = result?.verdict || (caseDoc.state === 'BLOCKED' ? 'BLOCK' : 'UNKNOWN');
console.log(`case        ${caseDoc.caseId}`);
console.log(`protocol    ${caseDoc.protocol}`);
console.log(`intent      ${caseDoc.intentCommitment}`);
console.log(`authorization ${auth.proof}`);
console.log(`execution   ${execution?.commitment || '—'}`);
console.log(`settlement  ${settlement?.commitment || '—'}`);
console.log(`verdict     ${verdict}`);
console.log(`state       ${caseDoc.state}`);
console.log(`key check   ${publicKeyB64 ? 'supplied' : 'not supplied (hash-only)'}`);

if (problems.length) {
  console.log('\nNOT ACCEPTED');
  for (const problem of problems) console.log(`  - ${problem}`);
  process.exit(1);
}
console.log('\nACCEPTED — every element digest, link, event and seal matches.');
