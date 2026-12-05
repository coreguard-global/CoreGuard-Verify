import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { handleRpc, serve, TOOLS } from "../packages/mcp/server.mjs";
import { issueCapabilityToken } from "../packages/core/src/robot-task.js";
import { NOW, makeRobotKeys, makeTask, signMeasurement } from "./fixtures.js";

test("initialize and tools/list answer the MCP shape", () => {
  const init = handleRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal(init.result.serverInfo.name, "coreguard-robot-guard");
  const list = handleRpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(
    list.result.tools.map((tool) => tool.name),
    TOOLS.map((tool) => tool.name)
  );
  assert.ok(list.result.tools.every((tool) => tool.inputSchema?.type === "object"));
});

test("notifications get no response", () => {
  assert.equal(handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
});

test("unknown methods and malformed requests are errors", () => {
  assert.equal(handleRpc({ jsonrpc: "2.0", id: 3, method: "nope" }).error.code, -32601);
  assert.equal(handleRpc({ id: 4 }).error.code, -32600);
  assert.equal(handleRpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "missing" } }).error.code, -32602);
});

test("an unconfigured guard refuses instead of passing", () => {
  const response = handleRpc(
    { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "authorize_robot_operation", arguments: {} } },
    { tools: { authorize_robot_operation: () => { throw new Error("PI_ROBOT_TOKEN_FILE is not configured"); } } }
  );
  assert.equal(response.result.isError, true);
  const payload = JSON.parse(response.result.content[0].text);
  assert.equal(payload.decision, "BLOCK");
  assert.match(payload.error, /PI_ROBOT_TOKEN_FILE/);
});

test("a full stdio session authorizes through the MCP server", async () => {
  const keys = makeRobotKeys();
  const dir = mkdtempSync(join(tmpdir(), "cg-mcp-"));
  try {
    const token = issueCapabilityToken({ task: makeTask(keys), issuer: keys.operator }).token;
    const tokenFile = join(dir, "token.json");
    const guardSeed = join(dir, "guard.seed");
    writeFileSync(tokenFile, JSON.stringify(token));
    // The fixture issuer does not expose its seed, so the guard uses its own.
    const { createHash } = await import("node:crypto");
    const seed = createHash("sha256").update("coreguard-robot-test:guard-mcp").digest("hex");
    const guardIssuer = (await import("../../piar1/packages/core/src/issuer.js")).createIssuer({ seedHex: seed });
    writeFileSync(guardSeed, seed);

    const env = {
      PI_ROBOT_TOKEN_FILE: tokenFile,
      PI_ROBOT_OPERATOR_PUBLIC_KEYS: keys.operator.publicKeyHex,
      PI_ROBOT_GUARD_SEED_FILE: guardSeed,
      PI_ROBOT_NOW_SECONDS: String(NOW + 20),
    };
    const { createGuardTools } = await import("../packages/mcp/server.mjs");
    const tools = createGuardTools(env);
    const measurement = { value: "42", unit: "cm", timestamp: NOW + 10 };
    const call = handleRpc(
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: {
          name: "authorize_robot_operation",
          arguments: {
            operation: "deliver.parcel",
            amount: "1.5",
            destination: keys.destination,
            measurement,
            sensorSignature: signMeasurement(keys.sensor, makeTask(keys), measurement),
          },
        },
      },
      { tools }
    );
    assert.equal(call.result.isError, false, call.result.content[0].text);
    const payload = JSON.parse(call.result.content[0].text);
    assert.equal(payload.decision, "ALLOW");
    assert.equal(payload.authorization.receipt.binding.kind, "PAYMENT");
    assert.equal(payload.authorization.receipt.issuer, guardIssuer.publicKeyHex);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("serve() streams NDJSON over a pipe", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  let text = "";
  output.on("data", (chunk) => (text += chunk));
  serve({ input, output, tools: {} });
  input.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
  input.write("not json\n");
  input.end();
  await new Promise((resolve) => setImmediate(resolve));
  output.end();
  await new Promise((resolve) => output.on("end", resolve));
  const lines = text.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines[0].result.serverInfo.name, "coreguard-robot-guard");
  assert.equal(lines[1].error.code, -32700);
});
