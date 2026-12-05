import test from "node:test";
import assert from "node:assert/strict";

import { createMerchantServer } from "../apps/merchant/server.js";
import { MerchantStore } from "../apps/merchant/lib/store.js";
import { createIssuer } from "../packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../packages/core/src/keys.js";
import { makeTx, paymentOp, seed } from "./fixtures.js";

const ISSUER = createIssuer({ seedHex: seed("merchant-server-issuer") });
const MERCHANT = createIssuer({ seedHex: seed("merchant-server-wallet") });
const MERCHANT_ADDRESS = publicKeyToStrKey(MERCHANT.publicKeyHex);
const TX_HASH = "d".repeat(64);

async function withServer(run) {
  const store = new MerchantStore();
  const tx = makeTx({ hash: TX_HASH, createdAt: new Date().toISOString(), memo: "order-77", memoType: "text" });
  const horizonFactory = () => ({
    network: "pinet:testnet",
    async getTransaction(hash) {
      return { found: true, tx: { ...tx, hash }, status: 200 };
    },
    async getTransactionPayments() {
      return [paymentOp({ to: MERCHANT_ADDRESS, amount: "2.5000000" })];
    },
  });
  const server = createMerchantServer({
    store,
    issuer: ISSUER,
    merchantAddress: MERCHANT_ADDRESS,
    network: "testnet",
    horizonFactory,
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run({ base, store });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function jsonRequest(base, path, { method = "GET", body } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: response.status, data, headers: response.headers };
}

test("merchant demo API issues, links, verifies and checks execution", async () => {
  await withServer(async ({ base, store }) => {
    const health = await jsonRequest(base, "/api/health");
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.mode, "DEMO");
    assert.equal(health.data.network, "pinet:testnet");
    assert.equal(health.data.issuerPublicKey, ISSUER.publicKeyHex);
    assert.equal(health.data.merchantAddress, MERCHANT_ADDRESS);

    const created = await jsonRequest(base, "/api/requests", {
      method: "POST",
      body: { amount: "2.5", memo: "order-77", ttlSeconds: 600 },
    });
    assert.equal(created.status, 201);
    assert.equal(created.data.request.status, "CREATED");
    assert.equal(created.data.request.amount, "2.5");
    assert.equal(created.data.request.memo, "order-77");
    const id = created.data.request.id;

    const listed = await jsonRequest(base, "/api/requests");
    assert.equal(listed.data.requests.length, 1);

    const before = await jsonRequest(base, `/api/requests/${id}/receipt`);
    assert.equal(before.status, 404);

    const authorized = await jsonRequest(base, `/api/requests/${id}/authorize`, { method: "POST", body: {} });
    assert.equal(authorized.status, 200);
    assert.equal(authorized.data.request.status, "AUTHORIZED");
    assert.match(authorized.data.receiptId, /^[0-9a-f]{64}$/);
    assert.equal(authorized.data.receipt.issuer, ISSUER.publicKeyHex);
    assert.equal(authorized.data.policyEnforcement, "OBSERVABLE");
    assert.ok(authorized.data.link.startsWith("/verify/#v1."));

    const again = await jsonRequest(base, `/api/requests/${id}/authorize`, { method: "POST", body: {} });
    assert.equal(again.status, 409);

    const receipt = await jsonRequest(base, `/api/requests/${id}/receipt`);
    assert.equal(receipt.status, 200);
    assert.equal(receipt.data.receipt.receiptId ?? receipt.data.receipt.digest, authorized.data.receipt.digest);

    const link = await jsonRequest(base, `/api/requests/${id}/link`);
    assert.equal(link.status, 200);
    assert.ok(link.data.link.startsWith("/verify/#v1."));
    assert.equal(link.data.receiptId, authorized.data.receiptId);

    const verified = await jsonRequest(base, "/api/verify", {
      method: "POST",
      body: { receipt: authorized.data.receipt, context: { network: "testnet", intent: store.get(id).intent } },
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.data.verification.decision, "PASS");
    assert.equal(verified.data.verification.executionProof, "NOT_INCLUDED");

    const completed = await jsonRequest(base, `/api/requests/${id}/complete`, {
      method: "POST",
      body: { txHash: TX_HASH },
    });
    assert.equal(completed.status, 200);
    assert.equal(completed.data.verification.decision, "PASS");
    assert.equal(completed.data.request.status, "VERIFIED");
    assert.equal(completed.data.request.execution.txHash, TX_HASH);

    const after = await jsonRequest(base, "/api/requests");
    assert.equal(after.data.requests[0].status, "VERIFIED");
  });
});

test("merchant demo rejects malformed requests without crashing", async () => {
  await withServer(async ({ base }) => {
    const missing = await jsonRequest(base, "/api/requests", { method: "POST", body: {} });
    assert.equal(missing.status, 400);

    const badAmount = await jsonRequest(base, "/api/requests", {
      method: "POST",
      body: { amount: "not-money" },
    });
    assert.equal(badAmount.status, 400);
    assert.match(badAmount.data.error, /amount/i);

    const badAddress = await jsonRequest(base, "/api/requests", {
      method: "POST",
      body: { amount: "1", destination: "Gshort" },
    });
    assert.equal(badAddress.status, 400);

    const unknown = await jsonRequest(base, "/api/requests/00000000-0000-0000-0000-000000000000");
    assert.equal(unknown.status, 404);

    const badJson = await fetch(base + "/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });
    assert.equal(badJson.status, 400);

    const created = await jsonRequest(base, "/api/requests", { method: "POST", body: { amount: "1" } });
    const badXdr = await jsonRequest(base, `/api/requests/${created.data.request.id}/authorize`, {
      method: "POST",
      body: { xdr: "AAAA" },
    });
    assert.equal(badXdr.status, 400);
    assert.match(badXdr.data.error, /invalid XDR/);
  });
});

test("merchant demo serves the verifier and refuses path traversal", async () => {
  await withServer(async ({ base }) => {
    const page = await fetch(base + "/verify/");
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type"), /text\/html/);
    assert.match(await page.text(), /PIAR\/1/);

    const module = await fetch(base + "/packages/verify/src/bundle.js");
    assert.equal(module.status, 200);
    assert.match(module.headers.get("content-type"), /javascript/);

    const traversal = await fetch(base + "/verify/..%2f..%2fpackage.json");
    assert.equal(traversal.status, 404);
  });
});
