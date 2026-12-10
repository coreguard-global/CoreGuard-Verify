// cg-assurance/1 — Unified Execution Assurance.
//
// One case links five distinct elements, each with its own job. None of them is
// allowed to stand in for another:
//
//   intent_commitment      what the user asked for (canonical hash of the intent)
//   authorization_proof    a signed decision over that exact commitment + nonce
//   execution_commitment   what ran, bound to the authorization proof
//   settlement_evidence    what the network/platform actually reports
//   verification_result    the independent verdict over all four above
//
// The links are recomputed by `verifyAssuranceCase`, so editing any element,
// swapping an intent, or re-labelling a verdict breaks the case. The failure
// policy is part of the type: UNKNOWN never becomes SETTLED, and a case that
// cannot establish truth stays PENDING_RECONCILIATION.
//
// Scope, stated plainly: this module proves what this process authorized,
// executed and observed. It is not a consensus system and does not prove that
// an external network settled a payment; that is what settlement evidence is
// for, and the verdict names its own limits.

import { createHash, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto';

import { canonical } from './canonical.mjs';
import { normalizePiAmount, normalizePaymentIntent } from '../piar1/packages/core/src/intent.js';

export const ASSURANCE_VERSION = 'cg-assurance/1';
export const CASE_VERSION = 'cg-assurance-case/1';
export const ELEMENT_VERSION = 'cg-assurance-element/1';
export const OPERATION = 'pi.payment';

export const VERDICT = Object.freeze({ ALLOW: 'ALLOW', BLOCK: 'BLOCK', UNKNOWN: 'UNKNOWN' });
export const STATE = Object.freeze({
  AUTHORIZED: 'AUTHORIZED',
  EXECUTED: 'EXECUTED',
  SETTLED: 'SETTLED',
  BLOCKED: 'BLOCKED',
  PENDING_RECONCILIATION: 'PENDING_RECONCILIATION',
});

const HEX64 = /^[0-9a-f]{64}$/;

export class AssuranceError extends Error {
  constructor(code, message, detail = null) {
    super(message);
    this.name = 'AssuranceError';
    this.code = code;
    this.detail = detail;
  }
}

export const sha256hex = (input) => createHash('sha256').update(String(input)).digest('hex');

/** Domain-separated element digest. The protocol version is inside every hash. */
export function elementDigest(domain, body) {
  return sha256hex(canonical({ v: ELEMENT_VERSION, protocol: ASSURANCE_VERSION, domain, ...body }));
}

function assertPlainIntent(intent) {
  return normalizePaymentIntent(intent);
}

function normalizeActor(actor) {
  if (!actor || typeof actor !== 'object') throw new TypeError('actor is required');
  if (typeof actor.uid !== 'string' || !actor.uid) throw new TypeError('actor.uid is required');
  if (typeof actor.username !== 'string' || !actor.username) throw new TypeError('actor.username is required');
  const kind = actor.kind === 'agent' ? 'agent' : 'human';
  const scopes = kind === 'agent' ? normalizeAgentScopes(actor.scopes) : null;
  return { uid: actor.uid, username: actor.username, kind, scopes };
}

function normalizeAgentScopes(scopes) {
  if (!scopes || typeof scopes !== 'object') {
    throw new TypeError('an agent actor must carry explicit scopes');
  }
  const operations = Array.isArray(scopes.operations) ? scopes.operations.map(String) : [];
  if (!operations.length) throw new TypeError('agent scopes.operations must be a non-empty array');
  let maxAmountPi = null;
  if (scopes.maxAmountPi != null) maxAmountPi = normalizePiAmount(String(scopes.maxAmountPi));
  let destinations = null;
  if (Array.isArray(scopes.destinations)) {
    destinations = scopes.destinations.map(String);
    for (const destination of destinations) {
      if (!/^G[A-Z2-7]{55}$/.test(destination)) throw new TypeError('agent scope destination is not a Pi address');
    }
  }
  return { operations, maxAmountPi, destinations };
}

function amountUnits(amount) {
  const normalized = normalizePiAmount(String(amount));
  const [whole, fraction = ''] = normalized.split('.');
  return BigInt(whole) * 10000000n + BigInt((fraction + '0000000').slice(0, 7));
}

const amountAtMost = (amount, max) => amountUnits(amount) <= amountUnits(max);

function actorCommitment(actor) {
  return elementDigest('actor', {
    uid: actor.uid,
    username: actor.username,
    kind: actor.kind,
    scopes: actor.scopes,
  });
}

/** Hash of the exact payment intent the user is asked to approve. */
export function commitIntent(intent) {
  return elementDigest('intent', { intent: assertPlainIntent(intent) });
}

/** Stable identity of one case; changing the intent or actor changes the id. */
export function caseIdFor({ intentCommitment, actor, nonce, operation = OPERATION }) {
  if (!HEX64.test(intentCommitment)) throw new TypeError('intentCommitment must be 64 hex');
  if (typeof nonce !== 'string' || !nonce) throw new TypeError('nonce is required');
  return 'case_' + elementDigest('case', {
    operation,
    intentCommitment,
    actorCommitment: actorCommitment(actor),
    nonce,
  }).slice(0, 40);
}

function signElement(signer, message) {
  if (!signer || typeof signer.sign !== 'function' || typeof signer.publicKey !== 'string') {
    throw new TypeError('a signer with { publicKey, sign } is required');
  }
  return {
    alg: 'ed25519',
    publicKey: signer.publicKey,
    value: signer.sign(Buffer.from(message, 'utf8')).toString('base64'),
  };
}

function authorizationCore(caseDoc) {
  const proof = caseDoc.authorization_proof;
  return {
    v: ELEMENT_VERSION,
    protocol: ASSURANCE_VERSION,
    domain: 'authorization',
    caseId: caseDoc.caseId,
    operation: caseDoc.operation,
    intentCommitment: caseDoc.intentCommitment,
    actorCommitment: caseDoc.actorCommitment,
    decision: proof.decision,
    policy: proof.policy,
    nonce: proof.nonce,
    issuedAt: proof.issuedAt,
    expiresAt: proof.expiresAt,
  };
}

function executionCore(caseDoc, execution) {
  return {
    v: ELEMENT_VERSION,
    protocol: ASSURANCE_VERSION,
    domain: 'execution',
    caseId: caseDoc.caseId,
    authorizationProof: caseDoc.authorization_proof.proof,
    request: execution.request,
    outcome: execution.outcome,
    result: execution.result,
    executedAt: execution.executedAt,
  };
}

function settlementCore(caseDoc, settlement) {
  return {
    v: ELEMENT_VERSION,
    protocol: ASSURANCE_VERSION,
    domain: 'settlement',
    caseId: caseDoc.caseId,
    executionCommitment: caseDoc.execution_commitment.commitment,
    observation: settlement.observation,
    observedAt: settlement.observedAt,
  };
}

function verificationCore(caseDoc, verification) {
  return {
    v: ELEMENT_VERSION,
    protocol: ASSURANCE_VERSION,
    domain: 'verification',
    caseId: caseDoc.caseId,
    elements: {
      intent: caseDoc.intentCommitment,
      authorization: caseDoc.authorization_proof.proof,
      execution: caseDoc.execution_commitment ? caseDoc.execution_commitment.commitment : null,
      settlement: caseDoc.settlement_evidence ? caseDoc.settlement_evidence.commitment : null,
    },
    verdict: verification.verdict,
    checks: verification.checks,
    verifiedAt: verification.verifiedAt,
    // Binding the event-chain head means truncating the trail (e.g. dropping
    // the settlement event) breaks the verification proof, even though the
    // remaining prefix still chains internally.
    eventsHead: caseDoc.events && caseDoc.events.length ? caseDoc.events[caseDoc.events.length - 1].hash : null,
  };
}

/** Append one hash-chained event; editing any event breaks the chain. */
export function appendEvent(caseDoc, type, detail, at = new Date().toISOString()) {
  const prev = caseDoc.events.length ? caseDoc.events[caseDoc.events.length - 1].hash : null;
  const seq = caseDoc.events.length + 1;
  const hash = sha256hex(canonical({ caseId: caseDoc.caseId, seq, at, type, detail, prev }));
  caseDoc.events.push({ seq, at, type, detail, prev, hash });
  caseDoc.updated_at = at;
  return caseDoc;
}

function check(id, label, pass, detail) {
  return { id, label, pass: !!pass, detail: String(detail ?? '') };
}

/**
 * Authorize one intent.
 *
 * The policy decision is computed elsewhere (the existing server policy engine,
 * or a caller's own): this module only enforces that the decision is coherent
 * with its own checks and that an agent cannot exceed its declared scopes.
 */
export async function authorizeCase({
  actor: rawActor,
  intent: rawIntent,
  policy,
  nonce,
  idempotencyKey = null,
  now = new Date().toISOString(),
  ttlSeconds = 600,
  signer,
  store = null,
}) {
  const actor = normalizeActor(rawActor);
  const intent = assertPlainIntent(rawIntent);
  if (!policy || !Object.values(VERDICT).includes(policy.verdict)) {
    throw new TypeError('policy.verdict must be ALLOW, BLOCK or UNKNOWN');
  }
  if (!Array.isArray(policy.checks)) throw new TypeError('policy.checks must be an array');
  if (policy.verdict === VERDICT.ALLOW && policy.checks.some((c) => !c.pass)) {
    throw new AssuranceError('POLICY_INCOHERENT', 'an ALLOW decision cannot contain a failed check');
  }
  if (typeof nonce !== 'string' || !nonce) throw new TypeError('nonce is required');
  const issued = new Date(now);
  if (!Number.isFinite(issued.getTime())) throw new TypeError('now must be an ISO timestamp');
  const expiresAt = new Date(issued.getTime() + ttlSeconds * 1000).toISOString();

  const intentCommitment = commitIntent(intent);
  const caseId = caseIdFor({ intentCommitment, actor, nonce });
  const actorHash = actorCommitment(actor);

  if (idempotencyKey && store) {
    const prior = await store.findByIdempotencyKey(idempotencyKey);
    if (prior) {
      if (prior.caseId !== caseId) {
        throw new AssuranceError('IDEMPOTENCY_CONFLICT', 'this idempotency key was used for a different case', {
          prior: prior.caseId,
          attempted: caseId,
        });
      }
      return { case: prior, replay: true };
    }
  }

  // Agent scopes are enforced here, not at the HTTP edge: an agent that can mint
  // an authorization must still be inside the operation, amount and destination
  // limits it was granted.
  let decision = {
    verdict: policy.verdict,
    reason: String(policy.reason ?? ''),
    code: policy.code || null,
    checks: policy.checks.map((c) => ({
      id: String(c.id),
      label: String(c.label ?? c.id),
      pass: !!c.pass,
      detail: String(c.detail ?? ''),
    })),
  };
  if (actor.kind === 'agent' && decision.verdict === VERDICT.ALLOW) {
    const scopeFailures = [];
    if (!actor.scopes.operations.includes(OPERATION)) {
      scopeFailures.push(check('scope_operation', 'Agent may perform this operation', false, OPERATION));
    }
    if (actor.scopes.maxAmountPi && !amountAtMost(intent.amount, actor.scopes.maxAmountPi)) {
      scopeFailures.push(
        check('scope_amount', 'Agent amount is inside its granted limit', false, `${intent.amount} > ${actor.scopes.maxAmountPi}`)
      );
    }
    if (actor.scopes.destinations && !actor.scopes.destinations.includes(intent.destination)) {
      scopeFailures.push(
        check('scope_destination', 'Agent destination is allowlisted', false, intent.destination)
      );
    }
    if (scopeFailures.length) {
      decision = {
        verdict: VERDICT.BLOCK,
        reason: `agent scope refused: ${scopeFailures.map((f) => f.label).join('; ')}`,
        code: 'SCOPE_EXCEEDED',
        checks: [...decision.checks, ...scopeFailures],
      };
    }
  }

  const authCore = {
    v: ELEMENT_VERSION,
    protocol: ASSURANCE_VERSION,
    domain: 'authorization',
    caseId,
    operation: OPERATION,
    intentCommitment,
    actorCommitment: actorHash,
    decision: { verdict: decision.verdict, reason: decision.reason, code: decision.code },
    policy: {
      verdict: decision.verdict,
      checks: decision.checks,
      checksDigest: sha256hex(canonical(decision.checks)),
      reason: decision.reason,
      code: decision.code,
    },
    nonce,
    issuedAt: issued.toISOString(),
    expiresAt,
  };
  const proof = sha256hex(canonical(authCore));
  const seal = signElement(signer, `${ASSURANCE_VERSION}:authorization:${proof}`);

  const caseDoc = {
    v: CASE_VERSION,
    protocol: ASSURANCE_VERSION,
    caseId,
    operation: OPERATION,
    actor,
    actorCommitment: actorHash,
    idempotencyKey,
    intent,
    intentCommitment,
    authorization_proof: { ...authCore, proof, seal },
    execution_commitment: null,
    settlement_evidence: null,
    verification_result: null,
    state:
      decision.verdict === VERDICT.ALLOW
        ? STATE.AUTHORIZED
        : decision.verdict === VERDICT.UNKNOWN
          ? STATE.PENDING_RECONCILIATION
          : STATE.BLOCKED,
    created_at: issued.toISOString(),
    updated_at: issued.toISOString(),
    events: [],
  };
  appendEvent(caseDoc, 'authorization', {
    verdict: decision.verdict,
    code: decision.code,
    nonce,
    proof,
  }, issued.toISOString());

  if (store) await store.put(caseDoc);
  return { case: caseDoc, replay: false };
}

export function verifyAuthorizationSeal(caseDoc, { issuerPublicKeys = [] } = {}) {
  const proof = caseDoc?.authorization_proof;
  if (!proof || !HEX64.test(proof.proof || '')) return { valid: false, reason: 'authorization proof is missing' };
  let core;
  try {
    core = authorizationCore(caseDoc);
  } catch (err) {
    return { valid: false, reason: `authorization core is not canonical: ${err.message}` };
  }
  if (sha256hex(canonical(core)) !== proof.proof) return { valid: false, reason: 'authorization proof does not match its core' };
  const keys = issuerPublicKeys.filter((key) => typeof key === 'string' && key);
  if (!keys.length) return { valid: true, reason: 'proof recomputed; no key supplied for signature check' };
  for (const publicKey of keys) {
    try {
      const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
      if (cryptoVerify(null, Buffer.from(`${ASSURANCE_VERSION}:authorization:${proof.proof}`), key, Buffer.from(proof.seal.value, 'base64'))) {
        if (proof.seal.publicKey !== publicKey) continue;
        return { valid: true, reason: 'authorization seal verified' };
      }
    } catch {
      // try the next pinned key
    }
  }
  return { valid: false, reason: 'authorization seal does not verify against a pinned key' };
}

/**
 * Execute the authorized intent exactly once.
 *
 * The input is hashed and compared to the commitment the user approved BEFORE
 * the adapter is called. A mismatch is refused with no effect.
 */
export async function executeCase({
  caseDoc,
  input,
  adapter,
  issuerPublicKeys = [],
  now = new Date().toISOString(),
  store = null,
}) {
  if (!caseDoc || caseDoc.v !== CASE_VERSION) throw new AssuranceError('CASE_INVALID', 'not a cg-assurance case');
  if (caseDoc.state !== STATE.AUTHORIZED) {
    if (caseDoc.state === STATE.EXECUTED || caseDoc.state === STATE.SETTLED) {
      return { case: caseDoc, replay: true, executed: false };
    }
    throw new AssuranceError('CASE_NOT_AUTHORIZED', `case is ${caseDoc.state}, not AUTHORIZED`);
  }
  if (Date.parse(caseDoc.authorization_proof.expiresAt) < Date.parse(now)) {
    throw new AssuranceError('AUTHORIZATION_EXPIRED', 'the authorization expired before execution');
  }
  const auth = verifyAuthorizationSeal(caseDoc, { issuerPublicKeys });
  if (!auth.valid) throw new AssuranceError('AUTHORIZATION_INVALID', auth.reason);

  let inputCommitment;
  try {
    inputCommitment = commitIntent(input);
  } catch (err) {
    throw new AssuranceError('INPUT_INVALID', `input is not a valid intent: ${err.message}`);
  }
  if (inputCommitment !== caseDoc.intentCommitment) {
    throw new AssuranceError('INPUT_MISMATCH', 'the input does not match the commitment the user approved', {
      approved: caseDoc.intentCommitment,
      supplied: inputCommitment,
    });
  }

  const request = {
    adapter: String(adapter.name || 'unknown'),
    paymentId: caseDoc.intent.paymentId,
    inputCommitment,
  };
  let outcome = 'EXECUTED';
  let result;
  try {
    const adapterResult = await adapter.execute({
      caseId: caseDoc.caseId,
      intent: caseDoc.intent,
      authorizationProof: caseDoc.authorization_proof.proof,
    });
    result = canonicaliseAdapterResult(adapterResult);
  } catch (err) {
    outcome = 'FAILED';
    result = { error: String(err?.code || err?.name || 'EXECUTION_FAILED'), message: String(err?.message || err) };
    caseDoc.execution_commitment = {
      v: ELEMENT_VERSION,
      protocol: ASSURANCE_VERSION,
      domain: 'execution',
      caseId: caseDoc.caseId,
      authorizationProof: caseDoc.authorization_proof.proof,
      request,
      outcome,
      result,
      executedAt: now,
      commitment: null,
    };
    caseDoc.execution_commitment.commitment = elementDigest('execution-commitment', executionCore(caseDoc, caseDoc.execution_commitment));
    caseDoc.state = STATE.PENDING_RECONCILIATION;
    appendEvent(caseDoc, 'execution_failed', { code: result.error, message: result.message }, now);
    if (store) await store.put(caseDoc);
    return { case: caseDoc, executed: false, pending: true };
  }

  caseDoc.execution_commitment = {
    v: ELEMENT_VERSION,
    protocol: ASSURANCE_VERSION,
    domain: 'execution',
    caseId: caseDoc.caseId,
    authorizationProof: caseDoc.authorization_proof.proof,
    request,
    outcome,
    result,
    executedAt: now,
    commitment: null,
  };
  caseDoc.execution_commitment.commitment = elementDigest('execution-commitment', executionCore(caseDoc, caseDoc.execution_commitment));
  caseDoc.state = STATE.EXECUTED;
  appendEvent(caseDoc, 'execution', { outcome, commitment: caseDoc.execution_commitment.commitment }, now);
  if (store) await store.put(caseDoc);
  return { case: caseDoc, executed: true, pending: false };
}

function canonicaliseAdapterResult(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new TypeError('adapter.execute must return a plain object');
  }
  // Round-trip strips unsupported values the same way canonical() refuses them.
  return JSON.parse(JSON.stringify(result));
}

function settlementChecks(caseDoc, observation) {
  const checks = [];
  const observedAmount = observation?.amount;
  let amountMatches = false;
  let amountDetail = 'missing';
  if (observedAmount != null) {
    try {
      amountMatches = amountUnits(observedAmount) === amountUnits(caseDoc.intent.amount);
      amountDetail = `${observedAmount} observed / ${caseDoc.intent.amount} authorized`;
    } catch (err) {
      amountDetail = `unreadable amount: ${err.message}`;
    }
  }
  checks.push(check('observed', 'Platform reports a payment', !!observation, observation ? observation.status || 'present' : 'no payment object'));
  checks.push(check('executed_amount', 'Executed amount equals the authorized amount', amountMatches, amountDetail));
  checks.push(
    check(
      'executed_payee',
      'Executed destination equals the authorized destination',
      !!observation && observation.payee === caseDoc.intent.destination,
      observation?.payee || 'missing'
    )
  );
  checks.push(check('txid', 'Settlement transaction id present', !!observation?.txid, observation?.txid ? 'present' : 'missing'));
  checks.push(check('verified', 'Platform marks the transaction verified', observation?.verified === true, String(observation?.verified)));
  checks.push(
    check(
      'completed',
      'Payment state is completed',
      observation?.status === 'completed',
      observation?.status || 'missing'
    )
  );
  const idMatches =
    !observation?.invoiceId ||
    observation.invoiceId === caseDoc.intent.memo ||
    observation.invoiceId === caseDoc.intent.paymentId;
  checks.push(check('reference', 'Payment reference matches this case', idMatches, observation?.invoiceId || caseDoc.intent.paymentId));
  return checks;
}

function classify(checks) {
  const failed = checks.filter((c) => !c.pass);
  if (!failed.length) return { verdict: VERDICT.ALLOW, code: 'OK' };
  const unknownIds = new Set(['observed', 'txid', 'verified', 'completed']);
  if (failed.some((f) => unknownIds.has(f.id))) {
    return { verdict: VERDICT.UNKNOWN, code: 'EVIDENCE_MISSING', blocking: failed.find((f) => unknownIds.has(f.id)).id };
  }
  return { verdict: VERDICT.BLOCK, code: 'CONTRADICTED', blocking: failed[0].id };
}

/**
 * Verify settlement against the authorized intent, then produce the signed
 * verification result. UNKNOWN leaves the case pending reconciliation; it never
 * becomes SETTLED and is never reported as success.
 */
export async function settleCase({
  caseDoc,
  observation,
  now = new Date().toISOString(),
  signer,
  store = null,
}) {
  if (!caseDoc || caseDoc.v !== CASE_VERSION) throw new AssuranceError('CASE_INVALID', 'not a cg-assurance case');
  // A settled case is immutable evidence: a duplicate callback is a replay, not
  // a reason to mint a new verdict and a new verifiedAt.
  if (caseDoc.state === STATE.SETTLED) {
    return {
      case: caseDoc,
      verdict: caseDoc.verification_result?.verdict || VERDICT.ALLOW,
      settled: caseDoc.verification_result?.verdict === VERDICT.ALLOW,
      replay: true,
    };
  }
  // BLOCK means the evidence contradicted the authorization. Letting a later
  // callback overwrite it would launder a recorded failure; a human must open a
  // new case instead.
  if (caseDoc.state === STATE.BLOCKED) {
    throw new AssuranceError('CASE_BLOCKED', 'a blocked case cannot be re-settled into success');
  }
  if (!caseDoc.execution_commitment) throw new AssuranceError('NOT_EXECUTED', 'nothing has executed for this case');
  const checks = settlementChecks(caseDoc, observation);
  const decision = classify(checks);

  caseDoc.settlement_evidence = {
    v: ELEMENT_VERSION,
    protocol: ASSURANCE_VERSION,
    domain: 'settlement',
    caseId: caseDoc.caseId,
    executionCommitment: caseDoc.execution_commitment.commitment,
    observation: canonicaliseAdapterResult(observation || {}),
    observedAt: now,
    commitment: null,
  };
  caseDoc.settlement_evidence.commitment = elementDigest('settlement-evidence', settlementCore(caseDoc, caseDoc.settlement_evidence));

  if (decision.verdict === VERDICT.ALLOW) {
    caseDoc.state = STATE.SETTLED;
  } else if (decision.verdict === VERDICT.UNKNOWN) {
    caseDoc.state = STATE.PENDING_RECONCILIATION;
  } else {
    caseDoc.state = STATE.BLOCKED;
  }
  appendEvent(caseDoc, 'settlement', {
    verdict: decision.verdict,
    code: decision.code,
    commitment: caseDoc.settlement_evidence.commitment,
  }, now);

  const verification = {
    v: ELEMENT_VERSION,
    protocol: ASSURANCE_VERSION,
    domain: 'verification',
    verdict: decision.verdict,
    code: decision.code,
    blocking: decision.blocking || null,
    checks,
    checksDigest: sha256hex(canonical(checks)),
    elements: {
      intent: caseDoc.intentCommitment,
      authorization: caseDoc.authorization_proof.proof,
      execution: caseDoc.execution_commitment.commitment,
      settlement: caseDoc.settlement_evidence.commitment,
    },
    verifiedAt: now,
    seal: null,
  };
  const core = verificationCore(caseDoc, verification);
  const proof = sha256hex(canonical(core));
  verification.proof = proof;
  verification.seal = signElement(signer, `${ASSURANCE_VERSION}:verification:${proof}`);
  caseDoc.verification_result = verification;

  if (store) await store.put(caseDoc);
  return { case: caseDoc, verdict: decision.verdict, settled: decision.verdict === VERDICT.ALLOW };
}

function verificationSealValid(caseDoc, issuerPublicKeys) {
  const result = caseDoc.verification_result;
  if (!result || !HEX64.test(result.proof || '')) return { valid: false, reason: 'verification result is missing' };
  let core;
  try {
    core = verificationCore(caseDoc, result);
  } catch (err) {
    return { valid: false, reason: `verification core is not canonical: ${err.message}` };
  }
  if (sha256hex(canonical(core)) !== result.proof) return { valid: false, reason: 'verification proof does not match its core' };
  const keys = issuerPublicKeys.filter((key) => typeof key === 'string' && key);
  if (!keys.length) return { valid: true, reason: 'proof recomputed; no key supplied for signature check' };
  for (const publicKey of keys) {
    try {
      const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
      if (cryptoVerify(null, Buffer.from(`${ASSURANCE_VERSION}:verification:${result.proof}`), key, Buffer.from(result.seal.value, 'base64'))) {
        return { valid: true, reason: 'verification seal verified' };
      }
    } catch {
      // try the next pinned key
    }
  }
  return { valid: false, reason: 'verification seal does not verify against a pinned key' };
}

function eventsValid(caseDoc) {
  let prev = null;
  for (const [index, event] of (caseDoc.events || []).entries()) {
    if (!event || typeof event !== 'object') return `event ${index} is not an object`;
    if (event.seq !== index + 1) return `event ${index} has the wrong sequence`;
    if (event.prev !== prev) return `event ${index} does not link to the previous event`;
    const hash = sha256hex(canonical({
      caseId: caseDoc.caseId,
      seq: event.seq,
      at: event.at,
      type: event.type,
      detail: event.detail,
      prev: event.prev,
    }));
    if (hash !== event.hash) return `event ${index} hash does not match its content`;
    prev = event.hash;
  }
  return null;
}

/**
 * Recompute the whole case without trusting any stored digest.
 * `issuerPublicKeys` pins the Ed25519 keys; without it the proof hashes are
 * still recomputed, and the result says signatures were not checked.
 */
export function verifyAssuranceCase(caseDoc, { issuerPublicKeys = [] } = {}) {
  const failures = [];
  const fail = (reason) => failures.push(reason);

  if (!caseDoc || typeof caseDoc !== 'object') return { valid: false, verdict: 'UNKNOWN', state: null, failures: ['case is not an object'] };
  if (caseDoc.v !== CASE_VERSION) fail(`schema is ${caseDoc.v || 'missing'}`);
  if (caseDoc.protocol !== ASSURANCE_VERSION) fail(`protocol is ${caseDoc.protocol || 'missing'}`);

  let intent;
  try {
    intent = assertPlainIntent(caseDoc.intent);
  } catch (err) {
    fail(`intent is invalid: ${err.message}`);
  }
  if (intent) {
    // A verifier must answer, not crash: malformed actor/nonce fields are a
    // failed check, never an uncaught TypeError.
    try {
      const committed = commitIntent(intent);
      if (committed !== caseDoc.intentCommitment) fail('intent_commitment does not match the intent');
      const expectedId = caseIdFor({
        intentCommitment: committed,
        actor: caseDoc.actor,
        nonce: caseDoc.authorization_proof?.nonce,
        operation: caseDoc.operation,
      });
      if (expectedId !== caseDoc.caseId) fail('caseId does not match intent, actor and nonce');
      if (actorCommitment(normalizeActor(caseDoc.actor)) !== caseDoc.actorCommitment) fail('actorCommitment does not match the actor');
    } catch (err) {
      fail(`case identity cannot be recomputed: ${err.message}`);
    }
  }
  if (!Object.values(STATE).includes(caseDoc.state)) fail(`state is ${caseDoc.state || 'missing'}`);

  const auth = verifyAuthorizationSeal(caseDoc, { issuerPublicKeys });
  if (!auth.valid) fail(auth.reason);
  if (caseDoc.authorization_proof?.intentCommitment !== caseDoc.intentCommitment) {
    fail('authorization proof is bound to a different intent');
  }

  if (!Array.isArray(caseDoc.events) || !caseDoc.events.length) {
    fail('the case has no event chain');
  } else {
    const eventsProblem = eventsValid(caseDoc);
    if (eventsProblem) fail(eventsProblem);
    const eventTypes = new Set(caseDoc.events.map((event) => event && event.type));
    if (caseDoc.execution_commitment && !eventTypes.has('execution') && !eventTypes.has('execution_failed')) {
      fail('execution exists without an execution event');
    }
    if (caseDoc.settlement_evidence && !eventTypes.has('settlement')) {
      fail('settlement evidence exists without a settlement event');
    }
  }

  if (caseDoc.execution_commitment) {
    const execution = caseDoc.execution_commitment;
    if (execution.authorizationProof !== caseDoc.authorization_proof?.proof) {
      fail('execution is bound to a different authorization proof');
    }
    if (execution.caseId !== caseDoc.caseId) fail('execution is bound to a different case');
    if (execution.request?.inputCommitment !== caseDoc.intentCommitment) {
      fail('execution request is bound to a different input commitment');
    }
    let recomputed;
    try {
      recomputed = elementDigest('execution-commitment', executionCore(caseDoc, execution));
    } catch (err) {
      fail(`execution core is not canonical: ${err.message}`);
    }
    if (recomputed && recomputed !== execution.commitment) fail('execution_commitment does not match the executed data');
  }

  if (caseDoc.settlement_evidence) {
    const settlement = caseDoc.settlement_evidence;
    if (!caseDoc.execution_commitment) fail('settlement exists without an execution');
    else if (settlement.executionCommitment !== caseDoc.execution_commitment.commitment) {
      fail('settlement is bound to a different execution');
    }
    let recomputed;
    try {
      recomputed = elementDigest('settlement-evidence', settlementCore(caseDoc, settlement));
    } catch (err) {
      fail(`settlement core is not canonical: ${err.message}`);
    }
    if (recomputed && recomputed !== settlement.commitment) fail('settlement_evidence does not match the observed data');
  }

  if (caseDoc.verification_result) {
    const seal = verificationSealValid(caseDoc, issuerPublicKeys);
    if (!seal.valid) fail(seal.reason);
    const result = caseDoc.verification_result;
    if (!Array.isArray(result.checks)) {
      fail('verification checks are not an array');
    } else {
      if (result.checksDigest !== sha256hex(canonical(result.checks))) fail('verification checks digest does not match the checks');
      if (result.verdict === VERDICT.ALLOW && result.checks.some((c) => !c.pass)) {
        fail('verification says ALLOW while one of its checks failed');
      }
    }
    if (result.elements?.intent !== caseDoc.intentCommitment) fail('verification is bound to a different intent');
    if (result.elements?.authorization !== caseDoc.authorization_proof?.proof) fail('verification is bound to a different authorization');
    if (result.elements?.execution !== caseDoc.execution_commitment?.commitment) fail('verification is bound to a different execution');
    if (result.elements?.settlement !== caseDoc.settlement_evidence?.commitment) fail('verification is bound to different settlement evidence');

    // Failure policy: the verdict and the state must agree with the checks.
    if (result.verdict === VERDICT.ALLOW && caseDoc.state !== STATE.SETTLED) {
      fail(`ALLOW verdict but state is ${caseDoc.state}`);
    }
    if (result.verdict === VERDICT.UNKNOWN && caseDoc.state === STATE.SETTLED) {
      fail('UNKNOWN verdict must never be reported as SETTLED');
    }
    if (result.verdict === VERDICT.BLOCK && caseDoc.state === STATE.SETTLED) {
      fail('BLOCK verdict must never be reported as SETTLED');
    }
  } else if (caseDoc.state === STATE.SETTLED) {
    fail('SETTLED without a verification result');
  }

  if (caseDoc.state === STATE.AUTHORIZED && (caseDoc.execution_commitment || caseDoc.settlement_evidence)) {
    fail('AUTHORIZED with an execution or settlement element');
  }
  if (caseDoc.state === STATE.EXECUTED && !caseDoc.execution_commitment) fail('EXECUTED without an execution commitment');
  if (caseDoc.state === STATE.EXECUTED && caseDoc.settlement_evidence) fail('EXECUTED with settlement evidence');
  if (caseDoc.state === STATE.SETTLED && !caseDoc.settlement_evidence) fail('SETTLED without settlement evidence');

  // Without a settlement verdict, only an unexecuted case can report its
  // authorization verdict. An executed case with no verification is UNKNOWN —
  // never ALLOW, even if its authorization was ALLOW.
  const authVerdict = caseDoc.authorization_proof?.decision?.verdict;
  let verdict;
  if (caseDoc.verification_result) {
    verdict = caseDoc.verification_result.verdict;
  } else if (!caseDoc.execution_commitment && !caseDoc.settlement_evidence && Object.values(VERDICT).includes(authVerdict)) {
    verdict = authVerdict;
  } else {
    verdict = VERDICT.UNKNOWN;
  }
  return {
    valid: failures.length === 0,
    verdict,
    state: caseDoc.state || null,
    settled: caseDoc.state === STATE.SETTLED && verdict === VERDICT.ALLOW,
    failures,
  };
}
