// cg-guard — a platform-neutral guarded-operation primitive.
//
// The idea is older than any one chain: bind what the user approved (the
// input), execute once, bind what actually happened (the output), and refuse
// to record success if either commitment disagrees. This module is the
// off-chain reference implementation, small enough to audit and portable
// enough that the same record shape can be mirrored by an on-chain wrapper.
//
// Lifecycle of one guarded operation:
//
//   approve  ->  preHash  = H(cg-guard/1:input  | actor, operation, nonce, input)
//   execute  ->  run the effect exactly once
//   verify   ->  postHash = H(cg-guard/1:output | actor, operation, nonce, preHash, output)
//   commit   ->  append a chained record; advance the actor's nonce atomically
//   rollback ->  if expectOutput was supplied and does not match, the effect is
//                undone (when the caller provides a rollback) and the record is
//                stored as ROLLED_BACK, never as COMMITTED
//
// Guarantees this module can make:
//  - replay: a nonce can be used once per actor; the store rejects a stale or
//    skipped nonce and a broken hash chain;
//  - input binding: execution only runs when the caller's approved preHash
//    matches the exact input (including operation, actor and nonce);
//  - output binding: a mismatch is recorded and reported, never silently
//    accepted;
//  - tamper evidence: every record carries `prev` and an `id` over its full
//    canonical core, so editing/splicing records breaks verification.
//
// What it does not claim:
//  - it is not a consensus system and does not prove that an external effect
//    happened; it proves what this guard *decided and recorded*. A chain
//    adapter or an independent witness is still required for that;
//  - rollback is only as strong as the caller's rollback function.

import { createHash, createHmac, createPublicKey, verify } from 'node:crypto';

import { canonical } from './canonical.mjs';

export const GUARD_VERSION = 'cg-guard/1';
export const GUARD_SCHEMA = 'cg-guard-record/1';

export function sha256hex(input) {
  return createHash('sha256').update(String(input)).digest('hex');
}

export class GuardError extends Error {
  constructor(code, message, record = null) {
    super(message);
    this.name = 'GuardError';
    this.code = code;
    this.record = record;
  }
}

/** Commitment over the exact input the user approved. */
export function inputCommitment({ actor, operation, nonce, input }) {
  return sha256hex(
    canonical({
      kind: `${GUARD_VERSION}:input`,
      actor,
      operation,
      nonce,
      input,
    })
  );
}

/** Commitment over the effect, chained to the input commitment. */
export function outputCommitment({ actor, operation, nonce, preHash, output }) {
  return sha256hex(
    canonical({
      kind: `${GUARD_VERSION}:output`,
      actor,
      operation,
      nonce,
      preHash,
      output,
    })
  );
}

/** Digest of a record core (everything except `id` and `seal`). */
export function recordId(core) {
  return sha256hex(canonical(core));
}

/** In-memory store, suitable for tests and single-process tools. */
export function createMemoryGuardStore({ records = [], head = null, nonces = new Map() } = {}) {
  const log = [...records];
  const used = new Map(nonces);
  let currentHead = head;

  return {
    head: () => currentHead,
    getNonce: (actor) => used.get(actor) || 0,
    commit(record) {
      if (record.prev !== currentHead) {
        throw new GuardError('STORE_CHAIN_MISMATCH', `record prev ${record.prev} does not follow head ${currentHead}`);
      }
      const expected = (used.get(record.actor) || 0) + 1;
      if (record.nonce !== expected) {
        throw new GuardError('STORE_NONCE_MISMATCH', `actor nonce ${record.nonce} does not follow ${expected - 1}`);
      }
      log.push(record);
      used.set(record.actor, record.nonce);
      currentHead = record.id;
    },
    records: () => [...log],
  };
}

/**
 * Create a guard over a pluggable store.
 *
 * Store contract (all synchronous unless noted):
 *   head()            -> current chain head or null
 *   getNonce(actor)   -> last committed nonce, 0 when none
 *   commit(record)    -> atomically append the record and advance the nonce;
 *                        must throw if the chain head or nonce moved
 */
export function createGuard({ store, now = () => new Date().toISOString(), signer = null, hmacKey = null }) {
  if (!store || typeof store.commit !== 'function' || typeof store.getNonce !== 'function' || typeof store.head !== 'function') {
    throw new TypeError('createGuard: store must implement head(), getNonce(actor) and commit(record)');
  }
  return {
    /**
     * @param {object} opts
     * @param {string} opts.actor
     * @param {string} opts.operation
     * @param {*} opts.input
     * @param {string} [opts.expectInput]  preHash the user approved
     * @param {string} [opts.expectOutput] postHash the user expects
     * @param {(ctx: {nonce:number, preHash:string}) => {output:*, rollback?:Function}|Promise<...>} opts.execute
     */
    async run({ actor, operation, input, expectInput, expectOutput, execute }) {
      if (typeof actor !== 'string' || !actor) throw new GuardError('BAD_ACTOR', 'actor is required');
      if (typeof operation !== 'string' || !operation) throw new GuardError('BAD_OPERATION', 'operation is required');
      if (typeof execute !== 'function') throw new GuardError('BAD_EXECUTE', 'execute must be a function');

      const nonce = store.getNonce(actor) + 1;
      const preHash = inputCommitment({ actor, operation, nonce, input });
      const base = { actor, operation, nonce, input, preHash };

      if (expectInput && expectInput !== preHash) {
        throw new GuardError('INPUT_MISMATCH', 'the input does not match the approved commitment; nothing was executed');
      }

      let result;
      try {
        result = await execute({ nonce, preHash });
      } catch (err) {
        const core = {
          v: GUARD_SCHEMA,
          ...base,
          postHash: null,
          output: null,
          outcome: 'FAILED',
          error: String(err?.message || err),
          at: now(),
          prev: store.head(),
        };
        const record = finish(core, signer, hmacKey);
        store.commit(record);
        throw new GuardError('EXECUTION_FAILED', `execution failed: ${err?.message || err}`, record);
      }

      const output = result && typeof result === 'object' && 'output' in result ? result.output : result;
      const rollback = result && typeof result === 'object' && typeof result.rollback === 'function' ? result.rollback : null;
      const postHash = outputCommitment({ actor, operation, nonce, preHash, output });

      if (expectOutput && expectOutput !== postHash) {
        let rolledBack = false;
        if (rollback) {
          try {
            await rollback();
            rolledBack = true;
          } catch {
            rolledBack = false;
          }
        }
        const core = {
          v: GUARD_SCHEMA,
          ...base,
          postHash,
          output,
          expectedPostHash: expectOutput,
          outcome: rolledBack ? 'ROLLED_BACK' : 'OUTPUT_MISMATCH',
          rollbackAvailable: !!rollback,
          at: now(),
          prev: store.head(),
        };
        const record = finish(core, signer, hmacKey);
        store.commit(record);
        throw new GuardError(
          'OUTPUT_MISMATCH',
          rolledBack
            ? 'post-condition mismatch: the effect was rolled back and recorded'
            : 'post-condition mismatch: the effect was recorded but no rollback was available',
          record
        );
      }

      const core = {
        v: GUARD_SCHEMA,
        ...base,
        postHash,
        output,
        expectedPostHash: expectOutput || null,
        outcome: 'COMMITTED',
        at: now(),
        prev: store.head(),
      };
      const record = finish(core, signer, hmacKey);
      store.commit(record);
      return record;
    },
  };
}

function finish(core, signer, hmacKey) {
  const id = recordId(core);
  const record = { ...core, id };
  if (signer) {
    record.seal = {
      alg: 'ed25519',
      publicKey: signer.publicKey,
      value: signer.sign(Buffer.from(`${GUARD_SCHEMA}|${id}`)).toString('base64'),
    };
  }
  if (hmacKey) {
    record.mac = createHmac('sha256', hmacKey).update(`${GUARD_SCHEMA}|${id}`).digest('hex');
  }
  return record;
}

/**
 * Verify a guard log: every record's hash, chain link, nonce order and
 * optional signature. Read-only and dependency-free beyond canonical + crypto.
 */
export function verifyGuardLog(records, { publicKey = null, hmacKey = null } = {}) {
  const failures = [];
  if (!Array.isArray(records)) return { valid: false, failures: ['log must be an array'], records: 0 };
  let prev = null;
  const nonces = new Map();
  records.forEach((record, index) => {
    if (!record || typeof record !== 'object') {
      failures.push(`record ${index}: not an object`);
      return;
    }
    if (record.v !== GUARD_SCHEMA) failures.push(`record ${index}: wrong schema ${record.v || 'missing'}`);
    if (record.prev !== prev) failures.push(`record ${index}: prev does not link to the previous id`);
    const core = { ...record };
    delete core.id;
    delete core.seal;
    delete core.mac;
    if (recordId(core) !== record.id) failures.push(`record ${index}: id does not match the canonical core`);
    const expected = (nonces.get(record.actor) || 0) + 1;
    if (record.nonce !== expected) failures.push(`record ${index}: nonce ${record.nonce} does not follow ${expected - 1} for ${record.actor}`);
    nonces.set(record.actor, record.nonce);

    if (record.preHash !== inputCommitment(record)) {
      failures.push(`record ${index}: preHash does not match input`);
    }
    const expectedPost =
      record.postHash === null
        ? null
        : outputCommitment({ actor: record.actor, operation: record.operation, nonce: record.nonce, preHash: record.preHash, output: record.output });
    if (expectedPost !== record.postHash) failures.push(`record ${index}: postHash does not match output`);

    if (publicKey && record.seal) {
      try {
        const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
        if (!verify(null, Buffer.from(`${GUARD_SCHEMA}|${record.id}`), key, Buffer.from(record.seal.value, 'base64'))) {
          failures.push(`record ${index}: seal does not verify`);
        }
      } catch {
        failures.push(`record ${index}: seal is unreadable`);
      }
    }
    if (hmacKey) {
      const mac = createHmac('sha256', hmacKey).update(`${GUARD_SCHEMA}|${record.id}`).digest('hex');
      if (mac !== record.mac) failures.push(`record ${index}: mac does not verify`);
    }
    prev = record.id;
  });
  return { valid: failures.length === 0 && records.length > 0, failures, records: records.length };
}
