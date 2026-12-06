/**
 * Robot Payment Guard MCP server — HTTP transport (stateless).
 *
 * The same tools as the stdio server, over HTTP POST, following OM1's
 * `mcp_servers` http shape ({ transport: "http", url, headers }):
 *
 *   POST /mcp   JSON-RPC 2.0 (single message or a batch array)
 *   GET  /mcp   405 — this server is stateless, there is no SSE stream
 *
 * Stateless means: no session id is issued or required, every request is
 * self-contained, and a restart loses nothing. Notifications are answered
 * with 202 and no body.
 *
 * Authentication: set PI_MCP_HTTP_KEY and every request must carry
 * `Authorization: Bearer <key>` (timing-safe comparison). Without a key the
 * server is open — only bind it to a private network in that case.
 *
 * Run:
 *   PI_ROBOT_TOKEN_FILE=... PI_ROBOT_OPERATOR_PUBLIC_KEYS=... \
 *   PI_ROBOT_GUARD_SEED_FILE=... PI_MCP_HTTP_PORT=3999 \
 *   node robot/packages/mcp/http-server.mjs
 */

import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

import { handleRpc, createGuardTools, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './server.mjs';

export const MCP_HTTP_PATH = '/mcp';
export const DEFAULT_MAX_BODY_BYTES = 1_048_576;

function keyMatches(provided, expected) {
  const a = Buffer.from(String(provided ?? ''), 'utf8');
  const b = Buffer.from(String(expected ?? ''), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sendEmpty(res, status) {
  res.writeHead(status, { 'Content-Length': 0 });
  res.end();
}

function readBody(req, maxBodyBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        reject(Object.assign(new Error('request body too large'), { status: 413 }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Build an (req, res) handler.
 * @param {object} [args]
 * @param {object} [args.tools]  createGuardTools() result; defaults to one built lazily from the environment per call
 * @param {string} [args.apiKey]  required Bearer key; empty means open (private networks only)
 * @param {number} [args.maxBodyBytes]
 */
export function createHttpHandler({ tools = null, apiKey = '', maxBodyBytes = DEFAULT_MAX_BODY_BYTES, name = MCP_SERVER_NAME, version = MCP_SERVER_VERSION } = {}) {
  const expectedKey = String(apiKey ?? '');

  return async function handler(req, res) {
    let pathname;
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      pathname = req.url || '';
    }
    if (pathname !== MCP_HTTP_PATH && pathname !== '/') {
      return sendJson(res, 404, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Not found' } });
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return sendJson(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Method not allowed: this server is stateless POST only' } });
    }

    if (expectedKey) {
      const authorization = String(req.headers.authorization || '');
      const provided = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!provided || !keyMatches(provided, expectedKey)) {
        return sendJson(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } });
      }
    }

    let raw;
    try {
      raw = await readBody(req, maxBodyBytes);
    } catch (err) {
      const status = err.status ?? 400;
      return sendJson(res, status, { jsonrpc: '2.0', id: null, error: { code: -32700, message: String(err.message || err) } });
    }

    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }

    const implementations = tools ?? createGuardTools();
    const rpc = (entry) => handleRpc(entry, { tools: implementations, name, version });

    if (Array.isArray(message)) {
      const responses = message.map(rpc).filter(Boolean);
      if (!responses.length) return sendEmpty(res, 202);
      return sendJson(res, 200, responses);
    }
    const response = rpc(message);
    if (!response) return sendEmpty(res, 202);
    return sendJson(res, 200, response);
  };
}

/**
 * Start listening. Resolves with the http.Server.
 * @param {object} [args]
 * @param {number} [args.port]
 * @param {string} [args.host]
 */
export function serveHttp({ port = 3999, host = '127.0.0.1', tools = null, apiKey = '', maxBodyBytes } = {}) {
  const server = createServer(createHttpHandler({ tools, apiKey, maxBodyBytes }));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const port = Number(process.env.PI_MCP_HTTP_PORT || 3999);
  const host = String(process.env.PI_MCP_HTTP_HOST || '127.0.0.1');
  const server = await serveHttp({ port, host, apiKey: String(process.env.PI_MCP_HTTP_KEY || '') });
  process.stderr.write(
    `${MCP_SERVER_NAME} ${MCP_SERVER_VERSION} (http, stateless) listening on http://${host}:${server.address().port}${MCP_HTTP_PATH}` +
      (process.env.PI_MCP_HTTP_KEY ? ' with Bearer auth' : ' with NO auth (private networks only)') +
      '\n'
  );
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
