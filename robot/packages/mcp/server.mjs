#!/usr/bin/env node
// Robot Payment Guard MCP server (stdio, JSON-RPC 2.0).
//
// Speaks the Model Context Protocol over stdin/stdout so an OM1 mode (or any
// MCP host) can call the guard as tools:
//
//   authorize_robot_operation   pre-payment gate -> PIAR/1 authorization
//   verify_robot_completion     verify the outcome before releasing payment
//   verify_robot_ack            verify the robot's signed dispatch acknowledgement
//   verify_capability_token     check a token offline
//   audit_chain                 verify a day of authorizations and their total
//
// Every answer is fail-closed: a missing configuration, an unparsable input or
// a refused operation returns isError, never a pass.
//
// Configuration (environment):
//   PI_ROBOT_TOKEN_FILE           capability token JSON (robot-task.js)
//   PI_ROBOT_OPERATOR_PUBLIC_KEYS comma-separated pinned operator keys (hex or SPKI)
//   PI_ROBOT_GUARD_SEED_FILE      Ed25519 seed (hex) the guard signs with
//   PI_ROBOT_SENSOR_SEED_FILE     demo only: the robot's sensor seed. In a real
//                                 deployment the sensor key stays on the robot.
//   PI_ROBOT_SPENT_TODAY          amount already authorized today
//   PI_ROBOT_NOW_SECONDS          fixed clock (tests/demos only)
//
// stdout is reserved for JSON-RPC. Diagnostics go to stderr.

import { readFileSync } from 'node:fs';

import { createIssuer } from '../../../piar1/packages/core/src/issuer.js';
import {
  verifyCapabilityToken,
} from '../core/src/robot-task.js';
import { authorizeOperation, auditChain, verifyAuthorization } from '../core/src/robot-guard.js';
import { issueCompletion, verifyCompletion } from '../core/src/robot-completion.js';
import { verifyRoboPayAck } from '../adapters/robopay.js';
import { signatureVerifier as nativeSignatureVerifier } from '../../../server/native-verify.mjs';

export const MCP_SERVER_NAME = 'coreguard-robot-guard';
export const MCP_SERVER_VERSION = '1.0.0';
export const MCP_PROTOCOL_VERSION = '2025-06-18';

export const TOOLS = Object.freeze([
  {
    name: 'authorize_robot_operation',
    description:
      'Check a robot spending cap and issue a signed PIAR/1 authorization before payment. ' +
      'Returns BLOCK unless the capability token, operation, amount, destination, daily total and sensor signature pass.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['operation', 'amount', 'destination', 'measurement', 'sensorSignature'],
      properties: {
        operation: { type: 'string' },
        amount: { type: 'string', description: 'decimal PI amount, at most 7 fractional digits' },
        destination: { type: 'string', description: 'Pi address (G...)' },
        measurement: {
          type: 'object',
          additionalProperties: false,
          required: ['value', 'unit', 'timestamp'],
          properties: { value: { type: 'string' }, unit: { type: 'string' }, timestamp: { type: 'integer' } },
        },
        sensorSignature: { type: 'string' },
        paymentId: { type: 'string' },
      },
    },
  },
  {
    name: 'verify_robot_completion',
    description: 'Verify a completion receipt against its authorization before releasing payment.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['completion', 'authorization'],
      properties: { completion: { type: 'object' }, authorization: { type: 'object' } },
    },
  },
  {
    name: 'verify_robot_ack',
    description: 'Verify a RoboPay tunnel acknowledgement against the dispatch it claims to receive (robot signature, dispatch-digest binding, freshness).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['dispatch', 'ack'],
      properties: {
        dispatch: { type: 'object' },
        ack: { type: 'object' },
        robotPublicKeyHex: { type: 'string', description: 'pinned robot Ed25519 key (hex); defaults to the configured sensor key' },
      },
    },
  },
  {
    name: 'verify_capability_token',
    description: 'Verify a capability token offline against the pinned operator keys.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['token'],
      properties: { token: { type: 'object' } },
    },
  },
  {
    name: 'audit_chain',
    description: 'Verify a list of authorizations and total them against the task daily ceiling.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['authorizations'],
      properties: { authorizations: { type: 'array' } },
    },
  },
]);

function readSeed(path) {
  if (!path) return null;
  const value = readFileSync(path, 'utf8').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(value)) throw new Error(`seed file ${path} must contain 32 bytes of hex`);
  return value.toLowerCase();
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function list(value) {
  return String(value || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Build the tool implementations from the environment. Never throws at load. */
export function createGuardTools(env = process.env) {
  const nowSeconds = env.PI_ROBOT_NOW_SECONDS ? Number(env.PI_ROBOT_NOW_SECONDS) : () => Math.floor(Date.now() / 1000);

  function context() {
    const tokenPath = String(env.PI_ROBOT_TOKEN_FILE || '').trim();
    if (!tokenPath) throw new Error('PI_ROBOT_TOKEN_FILE is not configured');
    const token = readJson(tokenPath);
    const operatorKeys = list(env.PI_ROBOT_OPERATOR_PUBLIC_KEYS);
    if (!operatorKeys.length) throw new Error('PI_ROBOT_OPERATOR_PUBLIC_KEYS is not configured');
    const guardSeed = readSeed(String(env.PI_ROBOT_GUARD_SEED_FILE || '').trim());
    const sensorSeed = readSeed(String(env.PI_ROBOT_SENSOR_SEED_FILE || '').trim());
    const guard = guardSeed ? createIssuer({ seedHex: guardSeed }) : null;
    const sensor = sensorSeed ? createIssuer({ seedHex: sensorSeed }) : null;
    return {
      token,
      operatorKeys,
      guard,
      sensor,
      guardKeys: guard ? [guard.publicKeyHex] : [],
      spentToday: String(env.PI_ROBOT_SPENT_TODAY || '0'),
      now: typeof nowSeconds === 'function' ? nowSeconds() : nowSeconds,
    };
  }

  const requireGuard = (ctx) => {
    if (!ctx.guard) throw new Error('PI_ROBOT_GUARD_SEED_FILE is not configured');
    return ctx.guard;
  };

  return {
    authorize_robot_operation(params = {}) {
      const ctx = context();
      const guard = requireGuard(ctx);
      const result = authorizeOperation({
        token: ctx.token,
        issuerPublicKeys: ctx.operatorKeys,
        request: params,
        issuer: guard,
        nowSeconds: ctx.now,
        spentToday: ctx.spentToday,
        signatureVerifier: nativeSignatureVerifier(),
      });
      return {
        allowed: result.ok,
        decision: result.ok ? 'ALLOW' : 'BLOCK',
        code: result.code,
        error: result.error,
        authorization: result.authorization,
        spentTodayAfter: result.spentTodayAfter,
        executionProof: 'NOT_INCLUDED',
      };
    },

    verify_robot_completion(params = {}) {
      const ctx = context();
      const result = verifyCompletion({
        completion: params.completion,
        authorization: params.authorization,
        issuerPublicKeys: ctx.guardKeys,
        signatureVerifier: nativeSignatureVerifier(),
      });
      const auth = verifyAuthorization({ authorization: params.authorization, issuerPublicKeys: ctx.guardKeys, nowSeconds: ctx.now, signatureVerifier: nativeSignatureVerifier() });
      const allowed = result.decision === 'PASS' && auth.decision === 'PASS';
      return {
        allowed,
        decision: allowed ? 'ALLOW' : 'BLOCK',
        code: allowed ? null : result.code ?? auth.code,
        error: allowed ? null : result.reasons[0]?.message ?? auth.reasons[0]?.message ?? 'verification failed',
        checks: result.checks,
        executionProof: 'NOT_INCLUDED',
      };
    },

    verify_robot_ack(params = {}) {
      const ctx = context();
      const robotPublicKeyHex = params.robotPublicKeyHex || ctx.sensor?.publicKeyHex || null;
      const result = verifyRoboPayAck({
        ack: params.ack,
        dispatch: params.dispatch,
        robotPublicKeyHex,
        nowSeconds: ctx.now,
      });
      const allowed = result.decision === 'PASS';
      return {
        allowed,
        decision: allowed ? 'ALLOW' : 'BLOCK',
        code: allowed ? null : result.code,
        error: allowed ? null : result.reasons[0]?.message ?? 'ack verification failed',
        checks: result.checks,
        executionProof: 'NOT_INCLUDED',
      };
    },

    verify_capability_token(params = {}) {
      const ctx = context();
      const result = verifyCapabilityToken({ token: params.token, issuerPublicKeys: ctx.operatorKeys, nowSeconds: ctx.now, signatureVerifier: nativeSignatureVerifier() });
      return { decision: result.decision, code: result.code, reasons: result.reasons };
    },

    audit_chain(params = {}) {
      const ctx = context();
      const result = auditChain({ authorizations: params.authorizations, issuerPublicKeys: ctx.guardKeys, nowSeconds: ctx.now, signatureVerifier: nativeSignatureVerifier() });
      return { decision: result.decision, code: result.code, total: result.total, count: result.count, reasons: result.reasons };
    },
  };
}

/**
 * Handle one JSON-RPC message. Pure: returns a response object or null for a
 * notification. `tools` defaults to createGuardTools().
 */
export function handleRpc(message, { tools = null, name = MCP_SERVER_NAME, version = MCP_SERVER_VERSION } = {}) {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name, version },
      },
    };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };

  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: TOOLS.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema })) } };
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const tool = TOOLS.find((entry) => entry.name === toolName);
    if (!tool) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${toolName}` } };
    }
    let payload;
    let isError = false;
    try {
      const implementations = tools ?? createGuardTools();
      payload = implementations[toolName](params?.arguments ?? {});
      isError = payload?.allowed === false || payload?.decision === 'BLOCK';
    } catch (err) {
      isError = true;
      payload = { allowed: false, decision: 'BLOCK', code: 'GUARD_ERROR', error: String(err?.message || err) };
    }
    return {
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }], isError },
    };
  }

  if (isNotification) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

/** Stream NDJSON JSON-RPC over the given streams until stdin closes. */
export function serve({ input = process.stdin, output = process.stdout, tools = null } = {}) {
  let buffer = '';
  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        output.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
        continue;
      }
      const response = handleRpc(message, { tools });
      if (response) output.write(JSON.stringify(response) + '\n');
    }
  });
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  process.stderr.write(`${MCP_SERVER_NAME} ${MCP_SERVER_VERSION} ready on stdio\n`);
  serve();
}
