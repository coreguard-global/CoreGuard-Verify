/**
 * Merchant demo server.
 *
 * Serves the merchant console, the offline verifier, and the modules they
 * import. The API issues PIAR/1 receipts with a demo issuer key and can check
 * execution read-only against Horizon. There is no custody, no auth and no
 * mainnet automation.
 */

import { createServer as createHttpServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { createIssuer } from "../../packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../packages/core/src/keys.js";
import { createPaymentIntent } from "../../packages/core/src/intent.js";
import { createPaymentPolicy } from "../../packages/core/src/policy.js";
import { issueReceipt, verifyReceipt, receiptId } from "../../packages/core/src/receipt.js";
import { requireNetwork } from "../../packages/core/src/networks.js";
import { inspectEnvelopeXdr } from "../../packages/pi/src/xdr.js";
import { createHorizon } from "../../packages/pi/src/horizon.js";
import { verifyExecution } from "../../packages/pi/src/verify-onchain.js";
import { buildBundle, encodeBundle } from "../../packages/verify/src/bundle.js";
import { MerchantStore } from "./lib/store.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const MERCHANT_PUBLIC = resolve(HERE, "public");
const VERIFY_APP = resolve(REPO_ROOT, "apps/verify");

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

const MAX_BODY_BYTES = 1_048_576;

function json(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload, null, 2) + "\n";
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function text(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store" });
  res.end(body);
}

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("request body too large");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("request body is not valid JSON");
    error.status = 400;
    throw error;
  }
}

function safeJoin(root, pathname) {
  const decoded = decodeURIComponent(pathname);
  const target = resolve(root, "." + decoded);
  if (target !== root && !target.startsWith(root + sep)) return null;
  return target;
}

async function serveFile(res, filePath) {
  try {
    const data = await readFile(filePath);
    const type = CONTENT_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Length": data.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

function parseJsonInput(value, label) {
  if (value === undefined || value === null) return null;
  if (typeof value === "object") return value;
  if (typeof value !== "string") throw Object.assign(new TypeError(`${label} must be an object or JSON string`), { status: 400 });
  try {
    return JSON.parse(value);
  } catch {
    throw Object.assign(new TypeError(`${label} is not valid JSON`), { status: 400 });
  }
}

function buildVerificationLink({ receipt, context, issuerPublicKey }) {
  return "/verify/#" + encodeBundle(buildBundle({ receipt, context, issuerPublicKey }));
}

/**
 * @param {object} options
 * @param {MerchantStore} options.store
 * @param {{publicKeyHex:string, sign:Function}} options.issuer
 * @param {string} options.merchantAddress
 * @param {string} options.network
 * @param {Function} [options.horizonFactory]
 * @param {Function} [options.now]
 */
export function createMerchantServer({
  store,
  issuer,
  merchantAddress,
  network = "testnet",
  horizonFactory = (net) => createHorizon({ network: net }),
  now = () => Math.floor(Date.now() / 1000),
}) {
  const net = requireNetwork(network);

  const server = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;

    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");

    try {
      if (path.startsWith("/api/")) {
        await handleApi(req, res, url);
        return;
      }

      // Static surfaces.
      if (path === "/" || path === "/index.html") {
        if (await serveFile(res, resolve(MERCHANT_PUBLIC, "index.html"))) return;
        text(res, 404, "not found");
        return;
      }
      if (path === "/verify" || path === "/verify/") {
        if (await serveFile(res, resolve(VERIFY_APP, "index.html"))) return;
        text(res, 404, "not found");
        return;
      }
      if (path.startsWith("/verify/")) {
        const file = safeJoin(VERIFY_APP, path.slice("/verify".length));
        if (file && (await serveFile(res, file))) return;
        text(res, 404, "not found");
        return;
      }
      if (path.startsWith("/packages/") || path.startsWith("/vendor/")) {
        const file = safeJoin(REPO_ROOT, path);
        if (file && (await serveFile(res, file))) return;
        text(res, 404, "not found");
        return;
      }
      if (path === "/favicon.svg") {
        if (await serveFile(res, resolve(MERCHANT_PUBLIC, "favicon.svg"))) return;
      }

      const file = safeJoin(MERCHANT_PUBLIC, path);
      if (file && (await serveFile(res, file))) return;
      text(res, 404, "not found");
    } catch (error) {
      // TypeErrors from the core validators are client mistakes, not crashes.
      const status = error?.status ?? (error instanceof TypeError ? 400 : 500);
      if (!res.headersSent) json(res, status, { error: error?.message ?? "internal error" });
      else res.end();
    }
  });

  async function handleApi(req, res, url) {
    const path = url.pathname;
    const method = req.method ?? "GET";

    if (method === "GET" && path === "/api/health") {
      json(res, 200, {
        ok: true,
        product: "CoreGuard-Verify",
        mode: "DEMO",
        protocol: "PIAR/1",
        network: net.caip2,
        networkLabel: net.label,
        mainnet: net.mainnet,
        issuerPublicKey: issuer.publicKeyHex,
        issuerAddress: publicKeyToStrKey(issuer.publicKeyHex),
        merchantAddress,
      });
      return;
    }

    if (method === "GET" && path === "/api/issuer") {
      json(res, 200, {
        issuerPublicKey: issuer.publicKeyHex,
        issuerAddress: publicKeyToStrKey(issuer.publicKeyHex),
      });
      return;
    }

    if (method === "GET" && path === "/api/requests") {
      json(res, 200, { requests: store.list().map((r) => store.summary(r)) });
      return;
    }

    if (method === "POST" && path === "/api/requests") {
      const body = await readJson(req);
      const amount = body.amount;
      if (amount === undefined) throw Object.assign(new Error("amount is required"), { status: 400 });
      const destination = body.destination ?? merchantAddress;
      const paymentId = body.paymentId ?? `demo_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      const ttlSeconds = body.ttlSeconds === undefined ? 600 : Number(body.ttlSeconds);
      const intent = createPaymentIntent({
        network: net.caip2,
        paymentId: String(paymentId),
        amount: String(amount),
        destination: String(destination),
        memo: body.memo === undefined ? "" : String(body.memo),
      });
      const policy = createPaymentPolicy({
        amountMax: body.amountMax === undefined ? intent.amount : String(body.amountMax),
        destination: body.policyDestination === undefined ? intent.destination : String(body.policyDestination),
        maxTtlSeconds: String(ttlSeconds),
      });
      const request = store.createRequest({
        network: net.caip2,
        intent,
        policy,
        paymentId: intent.paymentId,
        ttlSeconds,
      });
      json(res, 201, { request: store.summary(request) });
      return;
    }

    const match = path.match(/^\/api\/requests\/([0-9a-f-]{36})(?:\/(authorize|complete|receipt|link))?$/);
    if (match) {
      const [, id, action] = match;
      const request = store.get(id);
      if (!request) {
        json(res, 404, { error: "request not found" });
        return;
      }

      if (method === "GET" && !action) {
        json(res, 200, { request: store.summary(request), receipt: request.receipt });
        return;
      }

      if (method === "GET" && action === "receipt") {
        if (!request.receipt) json(res, 404, { error: "not authorized yet" });
        else json(res, 200, { receipt: request.receipt });
        return;
      }

      if (method === "GET" && action === "link") {
        if (!request.receipt) {
          json(res, 409, { error: "not authorized yet" });
          return;
        }
        const link = buildVerificationLink({
          receipt: request.receipt,
          context: request.receipt.binding.kind === "PAYMENT"
            ? { network: request.network, intent: request.intent }
            : { network: request.network, xdr: request.xdr },
          issuerPublicKey: issuer.publicKeyHex,
        });
        json(res, 200, { link, receiptId: request.receiptId });
        return;
      }

      if (method === "POST" && action === "authorize") {
        if (request.receipt) {
          json(res, 409, { error: "request already authorized", receipt: request.receipt });
          return;
        }
        const body = await readJson(req);
        let context;
        let xdr = null;
        if (body.xdr !== undefined && body.xdr !== null) {
          const info = inspectEnvelopeXdr(String(body.xdr));
          if (!info.valid) throw Object.assign(new Error(`invalid XDR: ${info.reason}`), { status: 400 });
          xdr = String(body.xdr);
          context = { network: request.network, xdr };
        } else {
          context = { network: request.network, intent: request.intent };
        }

        const result = issueReceipt({
          network: request.network,
          intent: xdr ? undefined : request.intent,
          xdr: xdr ?? undefined,
          policy: request.policy,
          issuer,
          nowSeconds: now(),
          ttlSeconds: request.ttlSeconds,
        });
        if (!result.ok) {
          json(res, 422, { error: result.error, code: result.code, policyEvaluation: result.policyEvaluation });
          return;
        }
        const rid = receiptId(result.receipt);
        const updated = store.update(id, {
          status: "AUTHORIZED",
          receipt: result.receipt,
          receiptId: rid,
          xdr,
        });
        json(res, 200, {
          request: store.summary(updated),
          receipt: result.receipt,
          receiptId: rid,
          policyEnforcement: result.policyEnforcement,
          link: buildVerificationLink({ receipt: result.receipt, context, issuerPublicKey: issuer.publicKeyHex }),
        });
        return;
      }

      if (method === "POST" && action === "complete") {
        if (!request.receipt) {
          json(res, 409, { error: "authorize before completing" });
          return;
        }
        const body = await readJson(req);
        if (typeof body.txHash !== "string") throw Object.assign(new Error("txHash is required"), { status: 400 });
        const context = request.receipt.binding.kind === "PAYMENT"
          ? { network: request.network, intent: request.intent }
          : { network: request.network, xdr: request.xdr };
        const result = await verifyExecution({
          receipt: request.receipt,
          context,
          issuerPublicKeys: [issuer.publicKeyHex],
          nowSeconds: now(),
          txHash: body.txHash,
          horizon: horizonFactory(request.network),
        });
        const status = result.decision === "PASS" ? "VERIFIED" : result.decision === "HOLD" ? "HOLD" : "BLOCKED";
        store.update(id, { status, execution: result.execution ?? request.execution });
        json(res, 200, { request: store.summary(store.get(id)), verification: result });
        return;
      }

      json(res, 405, { error: "method not allowed" });
      return;
    }

    if (method === "POST" && path === "/api/verify") {
      const body = await readJson(req);
      const receipt = parseJsonInput(body.receipt, "receipt");
      const context = parseJsonInput(body.context, "context");
      if (!receipt || !context) throw Object.assign(new Error("receipt and context are required"), { status: 400 });
      const pinned = body.issuerPublicKey ? [String(body.issuerPublicKey)] : [issuer.publicKeyHex];
      const result = verifyReceipt({ receipt, context, issuerPublicKeys: pinned, nowSeconds: now(), expectedPolicy: body.expectedPolicy });
      json(res, 200, { verification: result });
      return;
    }

    json(res, 404, { error: "not found" });
  }

  return server;
}

/* ------------------------------- startup -------------------------------- */

async function loadOrCreateSeed(file, envName) {
  if (process.env[envName]) return process.env[envName];
  if (existsSync(file)) {
    const data = JSON.parse(readFileSync(file, "utf8"));
    if (typeof data.seedHex === "string") return data.seedHex;
  }
  const seedHex = (await import("node:crypto")).randomBytes(32).toString("hex");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ seedHex }, null, 2) + "\n", { mode: 0o600 });
  return seedHex;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const dataDir = resolve(REPO_ROOT, process.env.PIAR_DATA_DIR ?? ".data");
  const seedHex = await loadOrCreateSeed(resolve(dataDir, "issuer.json"), "PIAR_ISSUER_SEED");
  const merchantSeed = await loadOrCreateSeed(resolve(dataDir, "merchant-wallet.json"), "PIAR_MERCHANT_SEED");
  const issuer = createIssuer({ seedHex });
  const merchantAddress = publicKeyToStrKey(
    (await import("../../packages/core/src/issuer.js")).publicKeyFromSeed(merchantSeed)
  );
  const network = process.env.PIAR_NETWORK ?? "testnet";
  const store = new MerchantStore({ file: process.env.PIAR_DATA_FILE ?? resolve(dataDir, "merchant-store.json") });
  const server = createMerchantServer({ store, issuer, merchantAddress, network });
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? "127.0.0.1";

  server.listen(port, host, () => {
    const net = requireNetwork(network);
    console.log(`CoreGuard-Verify merchant demo — ${net.label} (${net.caip2})`);
    console.log(`  console:  http://${host}:${port}/`);
    console.log(`  verifier: http://${host}:${port}/verify/`);
    console.log(`  issuer:   ${publicKeyToStrKey(issuer.publicKeyHex)}`);
    console.log("  DEMO ONLY: no auth, no custody, no mainnet automation.");
  });
}
