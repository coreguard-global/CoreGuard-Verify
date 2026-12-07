import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createHttpHandler } from "../packages/mcp/http-server.mjs";
import { createGuardTools } from "../packages/mcp/server.mjs";
import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

async function start(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/mcp` };
}

function toolsFor(dir) {
  const keys = makeRobotKeys();
  const task = makeTask(keys);
  const token = issueCapabilityToken({ task, issuer: keys.operator }).token;
  const tokenFile = join(dir, "token.json");
  const guardSeedFile = join(dir, "guard.seed");
  writeFileSync(tokenFile, JSON.stringify(token));
  writeFileSync(guardSeedFile, createHash("sha256").update("coreguard-robot-test:guard-mcp-http").digest("hex"));
  const tools = createGuardTools({
    PI_ROBOT_TOKEN_FILE: tokenFile,
    PI_ROBOT_OPERATOR_PUBLIC_KEYS: keys.operator.publicKeyHex,
    PI_ROBOT_GUARD_SEED_FILE: guardSeedFile,
    PI_ROBOT_NOW_SECONDS: String(NOW + 20),
  });
  return { keys, task, tools };
}

async function rpc(url, body, headers = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, text };
}

test("initialize and tools/list over HTTP", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-mcp-http-"));
  const { server, url } = await start(createHttpHandler({ tools: toolsFor(dir).tools }));
  try {
    const init = await rpc(url, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    assert.equal(init.status, 200);
    assert.equal(init.json.result.serverInfo.name, "coreguard-robot-guard");
    const list = await rpc(url, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    assert.deepEqual(list.json.result.tools.map((tool) => tool.name), [
      "authorize_robot_operation",
      "verify_robot_completion",
      "verify_robot_ack",
      "verify_capability_token",
      "audit_chain",
    ]);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("authorize over HTTP: ALLOW for an in-budget job, BLOCK over the ceiling", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-mcp-http-"));
  const { keys, task, tools } = toolsFor(dir);
  const { server, url } = await start(createHttpHandler({ tools }));
  try {
    const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
    const call = (amount) =>
      rpc(url, {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "authorize_robot_operation",
          arguments: { operation: "deliver.parcel", amount, destination: keys.destination, measurement, sensorSignature: signMeasurement(keys.sensor, task, measurement) },
        },
      });
    const okCall = await call("1.5");
    assert.equal(okCall.json.result.isError, false, okCall.text);
    const payload = JSON.parse(okCall.json.result.content[0].text);
    assert.equal(payload.decision, "ALLOW");
    const over = await call("99");
    assert.equal(over.json.result.isError, true);
    assert.equal(JSON.parse(over.json.result.content[0].text).code, "AMOUNT_OVER_LIMIT");
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bearer auth is enforced when a key is configured", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-mcp-http-"));
  const { server, url } = await start(createHttpHandler({ tools: toolsFor(dir).tools, apiKey: "test-key" }));
  try {
    const body = { jsonrpc: "2.0", id: 1, method: "ping" };
    assert.equal((await rpc(url, body)).status, 401);
    assert.equal((await rpc(url, body, { Authorization: "Bearer wrong" })).status, 401);
    const okCall = await rpc(url, body, { Authorization: "Bearer test-key" });
    assert.equal(okCall.status, 200);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wrong path is 404, GET opens an SSE stream, notifications are 202", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-mcp-http-"));
  const { server, url } = await start(createHttpHandler({ tools: toolsFor(dir).tools }));
  const controller = new AbortController();
  try {
    const other = url.replace("/mcp", "/elsewhere");
    assert.equal((await rpc(other, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 404);
    const get = await fetch(url, { signal: controller.signal });
    assert.equal(get.status, 200);
    assert.match(get.headers.get("content-type") || "", /text\/event-stream/);
    const reader = get.body.getReader();
    const first = await Promise.race([
      reader.read(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("no SSE chunk")), 2000)),
    ]);
    assert.match(new TextDecoder().decode(first.value), /: connected/);
    controller.abort();
    const notification = await rpc(url, { jsonrpc: "2.0", method: "notifications/initialized" });
    assert.equal(notification.status, 202);
    assert.equal(notification.text, "");
  } finally {
    controller.abort();
    server.closeAllConnections?.();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sessions: initialize issues an id, unknown ids 404, DELETE terminates", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-mcp-http-"));
  const { server, url } = await start(createHttpHandler({ tools: toolsFor(dir).tools }));
  try {
    const initRes = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    const sessionId = initRes.headers.get("mcp-session-id");
    assert.ok(sessionId && sessionId.length >= 16, "initialize must return Mcp-Session-Id");
    await initRes.text();

    const ping = (headers) =>
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }) });
    assert.equal((await ping({ "Mcp-Session-Id": sessionId })).status, 200);
    assert.equal((await ping({ "Mcp-Session-Id": "bogus-session" })).status, 404);
    assert.equal((await ping({})).status, 200, "stateless requests still work");

    const deleted = await fetch(url, { method: "DELETE", headers: { "Mcp-Session-Id": sessionId } });
    assert.equal(deleted.status, 204);
    assert.equal((await ping({ "Mcp-Session-Id": sessionId })).status, 404);
    const noHeader = await fetch(url, { method: "DELETE" });
    assert.equal(noHeader.status, 405);
  } finally {
    server.closeAllConnections?.();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a JSON-RPC batch answers each message", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-mcp-http-"));
  const { server, url } = await start(createHttpHandler({ tools: toolsFor(dir).tools }));
  try {
    const batch = await rpc(url, [
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
    ]);
    assert.equal(batch.status, 200);
    assert.equal(batch.json.length, 2);
    assert.equal(batch.json[1].result.tools.length, 5);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("malformed JSON is a parse error, not a pass", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cg-mcp-http-"));
  const { server, url } = await start(createHttpHandler({ tools: toolsFor(dir).tools }));
  try {
    const bad = await rpc(url, "{oops");
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, -32700);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
