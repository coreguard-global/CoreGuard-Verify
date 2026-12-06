/**
 * Robot Payment Guard MCP server — HTTP transport (Streamable HTTP subset).
 *
 * The same tools as the stdio server, over HTTP, following OM1's
 * `mcp_servers` http shape ({ transport: "http", url, headers }) and the MCP
 * Streamable HTTP lifecycle:
 *
 *   POST   /mcp   JSON-RPC 2.0 (single message or a batch array)
 *                 initialize answers with an `Mcp-Session-Id` header; later
 *                 requests may carry it, an unknown id is a 404.
 *   GET    /mcp   opens a server-sent-event stream (200 text/event-stream);
 *                 a heartbeat comment is sent every 15 seconds.
 *   DELETE /mcp   terminates the session named by Mcp-Session-Id (204).
 *
 * Requests without a session header stay stateless, so simple clients keep
 * working. Sessions expire after sessionTtlMs of inactivity and are pruned on
 * access; ending a stream never affects the tools themselves.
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
import { randomBytes, timingSafeEqual } from 'node:crypto';

import { handleRpc, createGuardTools, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './server.mjs';

export const MCP_HTTP_PATH = '/mcp';
export const MCP_SESSION_HEADER = 'Mcp-Session-Id';
export const DEFAULT_MAX_BODY_BYTES = 1_048_576;
export const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000;
export const DEFAULT_MAX_SESSIONS = 1000;
const HEARTBEAT_MS = 15_000;

function keyMatches(provided, expected) {
  const a = Buffer.from(String(provided ?? ''), 'utf8');
  const b = Buffer.from(String(expected ?? ''), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sendJson(res, status, value, extraHeaders = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function sendEmpty(res, status, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Length': 0, ...extraHeaders });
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
 * @param {number} [args.sessionTtlMs]
 * @param {number} [args.maxSessions]
 */
export function createHttpHandler({
  tools = null,
  apiKey = '',
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
  sessionTtlMs = DEFAULT_SESSION_TTL_MS,
  maxSessions = DEFAULT_MAX_SESSIONS,
  name = MCP_SERVER_NAME,
  version = MCP_SERVER_VERSION,
} = {}) {
  const expectedKey = String(apiKey ?? '');
  const sessions = new Map();

  function prune(now = Date.now()) {
    for (const [id, session] of sessions) {
      if (now - session.lastSeen > sessionTtlMs) {
        for (const res of session.streams) {
          try { res.end(); } catch { /* already closed */ }
        }
        sessions.delete(id);
      }
    }
  }

  function createSession(now = Date.now()) {
    prune(now);
    while (sessions.size >= maxSessions) {
      const oldest = sessions.keys().next().value;
      if (oldest === undefined) break;
      const evicted = sessions.get(oldest);
      for (const res of evicted.streams) {
        try { res.end(); } catch { /* already closed */ }
      }
      sessions.delete(oldest);
    }
    const id = randomBytes(16).toString('hex');
    const session = { id, createdAt: now, lastSeen: now, streams: new Set() };
    sessions.set(id, session);
    return session;
  }

  function sessionNotFound(res, id) {
    return sendJson(res, 404, {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32602, message: `Session not found: ${id}` },
    });
  }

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

    if (expectedKey) {
      const authorization = String(req.headers.authorization || '');
      const provided = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!provided || !keyMatches(provided, expectedKey)) {
        return sendJson(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } });
      }
    }

    const now = Date.now();
    prune(now);
    const sessionIdHeader = String(req.headers['mcp-session-id'] || '').trim() || null;
    const knownSession = sessionIdHeader ? sessions.get(sessionIdHeader) : null;

    if (req.method === 'GET') {
      if (sessionIdHeader && !knownSession) return sessionNotFound(res, sessionIdHeader);
      if (knownSession) knownSession.lastSeen = now;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(': connected\n\n');
      const heartbeat = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { /* closed */ }
      }, HEARTBEAT_MS);
      if (knownSession) knownSession.streams.add(res);
      const cleanup = () => {
        clearInterval(heartbeat);
        if (knownSession) knownSession.streams.delete(res);
      };
      req.on('close', cleanup);
      res.on('close', cleanup);
      return;
    }

    if (req.method === 'DELETE') {
      if (!sessionIdHeader) {
        res.setHeader('Allow', 'POST, GET, DELETE');
        return sendJson(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Mcp-Session-Id header is required' } });
      }
      if (!knownSession) return sessionNotFound(res, sessionIdHeader);
      for (const stream of knownSession.streams) {
        try { stream.end(); } catch { /* already closed */ }
      }
      sessions.delete(sessionIdHeader);
      return sendEmpty(res, 204);
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, GET, DELETE');
      return sendJson(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Method not allowed' } });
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

    const isBatch = Array.isArray(message);
    const isInitialize = !isBatch && message?.method === 'initialize';
    if (sessionIdHeader && !knownSession && !isInitialize) {
      return sessionNotFound(res, sessionIdHeader);
    }
    if (knownSession) knownSession.lastSeen = Date.now();

    const implementations = tools ?? createGuardTools();
    const rpc = (entry) => handleRpc(entry, { tools: implementations, name, version });

    if (isBatch) {
      const responses = message.map(rpc).filter(Boolean);
      if (!responses.length) return sendEmpty(res, 202);
      return sendJson(res, 200, responses);
    }

    const response = rpc(message);
    if (!response) return sendEmpty(res, 202);

    const extraHeaders = {};
    if (isInitialize && response.result) {
      const session = createSession();
      extraHeaders[MCP_SESSION_HEADER] = session.id;
    }
    return sendJson(res, 200, response, extraHeaders);
  };
}

/**
 * Start listening. Resolves with the http.Server.
 * @param {object} [args]
 * @param {number} [args.port]
 * @param {string} [args.host]
 */
export function serveHttp({ port = 3999, host = '127.0.0.1', tools = null, apiKey = '', maxBodyBytes, sessionTtlMs, maxSessions } = {}) {
  const server = createServer(createHttpHandler({ tools, apiKey, maxBodyBytes, sessionTtlMs, maxSessions }));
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
    `${MCP_SERVER_NAME} ${MCP_SERVER_VERSION} (http, sessions + SSE) listening on http://${host}:${server.address().port}${MCP_HTTP_PATH}` +
      (process.env.PI_MCP_HTTP_KEY ? ' with Bearer auth' : ' with NO auth (private networks only)') +
      '\n'
  );
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
