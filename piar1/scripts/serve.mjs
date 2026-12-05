#!/usr/bin/env node
/**
 * Tiny static server for local development.
 *
 * ESM imports do not load over file:// in most browsers, so the verifier needs
 * an HTTP origin. This server is for development only: no auth, no caching, no
 * production hardening.
 */

import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? "127.0.0.1";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

function safePath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const target = resolve(ROOT, "." + decoded);
  return target === ROOT || target.startsWith(ROOT + sep) ? target : null;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    let pathname = url.pathname;
    if (pathname === "/") {
      res.writeHead(302, { Location: "/apps/verify/" });
      res.end();
      return;
    }
    let file = safePath(pathname);
    if (!file) {
      res.writeHead(400).end("bad path");
      return;
    }
    let info = await stat(file).catch(() => null);
    if (info?.isDirectory()) {
      if (!pathname.endsWith("/")) {
        res.writeHead(301, { Location: pathname + "/" });
        res.end();
        return;
      }
      file = resolve(file, "index.html");
      info = await stat(file).catch(() => null);
    }
    if (!info?.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("not found");
      return;
    }
    const data = await readFile(file);
    res.writeHead(200, {
      "Content-Type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(data);
  } catch {
    if (!res.headersSent) res.writeHead(500).end("internal error");
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`CoreGuard-Verify dev server`);
  console.log(`  verifier: http://${HOST}:${PORT}/apps/verify/`);
  console.log(`  merchant: http://${HOST}:${PORT}/apps/merchant/public/ (API needs the merchant server)`);
});
