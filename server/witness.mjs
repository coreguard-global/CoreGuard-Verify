// External anchor witness.
//
// An anchor nobody else stores is only a promise. The witness is the other
// party: it receives a signed daily anchor, verifies it independently
// (root, count, digest, signature against the issuer keys it was configured
// to trust), and keeps it. Later, anyone can fetch the witnessed anchor and
// compare roots — a server that rewrites history cannot rewrite the witness.
//
// This module is the reference receiver. A partner, an auditor or a second
// deployment can run it as-is:
//
//   PI_WITNESS_ISSUERS=<issuer public key(s), comma separated> \
//   PI_WITNESS_PORT=4100 node server/witness.mjs
//
//   POST /anchor-push        { anchor } -> 200 { stored, date, root } | 422
//   GET  /anchors/YYYY-MM-DD -> 200 { anchor } | 404
//
// Storage here is an in-memory map with optional NDJSON persistence
// (PI_WITNESS_FILE). Durability of the witness itself is the operator's
// choice; the point is the second, independent copy.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createServer } from 'node:http';

import { verifyDailyAnchor } from './anchor.mjs';

const DATE_PATH_RE = /^\/anchors\/(\d{4}-\d{2}-\d{2})$/;

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req, maxBytes = 1_048_576) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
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
 * Build the witness (req, res) handler.
 * @param {object} [args]
 * @param {string[]} [args.expectedIssuers]  issuer SPKI base64 keys to trust;
 *        empty means "verify with this process's configured issuer keys"
 * @param {string} [args.file]  optional NDJSON persistence file (append per accepted anchor)
 * @param {Map} [args.store]  injected store (tests)
 */
export function createWitnessHandler({ expectedIssuers = [], file = '', store = new Map() } = {}) {
  const pinned = expectedIssuers.filter(Boolean);

  if (file && existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const anchor = JSON.parse(line);
        const result = verifyDailyAnchor(anchor, { pinnedIssuers: pinned.length ? pinned : undefined });
        if (result.valid) store.set(anchor.date, anchor);
      } catch {
        /* a torn line from a killed process is skipped, never guessed at */
      }
    }
  }

  return async function witness(req, res) {
    let pathname;
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      pathname = req.url || '';
    }

    if (req.method === 'POST' && pathname === '/anchor-push') {
      let raw;
      try {
        raw = await readBody(req);
      } catch (err) {
        return sendJson(res, err.status ?? 400, { stored: false, reason: String(err.message || err) });
      }
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return sendJson(res, 400, { stored: false, reason: 'body is not JSON' });
      }
      const anchor = body?.anchor;
      if (!anchor || typeof anchor !== 'object') {
        return sendJson(res, 400, { stored: false, reason: 'anchor is required' });
      }
      const result = verifyDailyAnchor(anchor, { pinnedIssuers: pinned.length ? pinned : undefined });
      if (!result.valid) {
        return sendJson(res, 422, { stored: false, reason: result.reason });
      }
      store.set(anchor.date, anchor);
      if (file) {
        try {
          mkdirSync(dirname(file), { recursive: true });
          appendFileSync(file, JSON.stringify(anchor) + '\n');
        } catch {
          /* persistence is best-effort; the in-memory copy still serves */
        }
      }
      return sendJson(res, 200, { stored: true, date: anchor.date, root: anchor.root, count: anchor.count });
    }

    const match = pathname.match(DATE_PATH_RE);
    if (req.method === 'GET' && match) {
      const anchor = store.get(match[1]);
      if (!anchor) return sendJson(res, 404, { error: 'no anchor stored for that date' });
      return sendJson(res, 200, { anchor });
    }

    return sendJson(res, 404, { error: 'not found' });
  };
}

/** Client side: publish one anchor to a witness URL. */
export function createAnchorPublisher({ fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  return {
    async publish({ url, anchor } = {}) {
      if (typeof url !== 'string' || !/^https?:\/\//.test(url)) throw new TypeError('witness url must be http(s)');
      if (!anchor || typeof anchor !== 'object') throw new TypeError('anchor is required');
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ anchor }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if (!response.ok || json === null) {
        const err = new Error(`witness answered HTTP ${response.status}`);
        err.status = response.status;
        err.payload = json;
        throw err;
      }
      return json;
    },
  };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const port = Number(process.env.PI_WITNESS_PORT || 4100);
  const host = String(process.env.PI_WITNESS_HOST || '127.0.0.1');
  const expectedIssuers = String(process.env.PI_WITNESS_ISSUERS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const server = createServer(
    createWitnessHandler({ expectedIssuers, file: String(process.env.PI_WITNESS_FILE || '') })
  );
  server.listen(port, host, () => {
    process.stderr.write(`anchor witness listening on http://${host}:${port} (${expectedIssuers.length} trusted issuer(s))\n`);
  });
}
