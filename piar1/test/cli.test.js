import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { createIssuer } from "../packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../packages/core/src/keys.js";
import { createPaymentIntent } from "../packages/core/src/intent.js";
import { decodeBundle } from "../packages/verify/src/bundle.js";
import { seed, NOW } from "./fixtures.js";

const CLI = resolve("packages/cli/src/index.js");

function run(args) {
  return new Promise((resolvePromise) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: resolve(".") });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

test("CLI issues, links and verifies a receipt end to end", async () => {
  const dir = await mkdtemp(join(tmpdir(), "piar-cli-"));
  try {
    const issuer = createIssuer({ seedHex: seed("cli-issuer") });
    const destination = publicKeyToStrKey(createIssuer({ seedHex: seed("cli-dest") }).publicKeyHex);
    const intent = createPaymentIntent({
      network: "testnet",
      paymentId: "cli_pay_1",
      amount: "1.5",
      destination,
      memo: "cli",
    });

    const status = await run(["status"]);
    assert.equal(status.code, 0);
    assert.equal(JSON.parse(status.stdout).offlineVerify, "BUILT");

    const keygen = await run(["keygen", "--seed", seed("cli-issuer")]);
    assert.equal(keygen.code, 0);
    assert.match(keygen.stdout, /public key:/);
    assert.equal(keygen.stdout.includes(seed("cli-issuer")), false);

    const issue = await run([
      "issue",
      "--seed",
      seed("cli-issuer"),
      "--network",
      "testnet",
      "--intent",
      JSON.stringify(intent),
      "--max",
      "2",
      "--to",
      destination,
      "--ttl",
      "600",
      "--now",
      String(NOW),
    ]);
    assert.equal(issue.code, 0, issue.stderr);
    const issued = JSON.parse(issue.stdout);
    assert.equal(issued.issuedBy, issuer.publicKeyHex);
    assert.equal(issued.policyEnforcement, "OBSERVABLE");
    assert.equal(issued.receipt.binding.kind, "PAYMENT");

    const receiptFile = join(dir, "receipt.json");
    const contextFile = join(dir, "context.json");
    await writeFile(receiptFile, JSON.stringify(issued.receipt));
    await writeFile(contextFile, JSON.stringify({ network: "testnet", intent }));

    const pass = await run([
      "verify",
      "--receipt",
      receiptFile,
      "--context",
      contextFile,
      "--issuer",
      issuer.publicKeyHex,
      "--now",
      String(NOW + 10),
    ]);
    assert.equal(pass.code, 0, pass.stderr);
    assert.match(pass.stdout, /decision: PASS/);
    assert.match(pass.stdout, /NOT_INCLUDED/);

    const blocked = await run([
      "verify",
      "--receipt",
      receiptFile,
      "--context",
      contextFile,
      "--issuer",
      "e".repeat(64),
      "--now",
      String(NOW + 10),
    ]);
    assert.equal(blocked.code, 1);
    assert.match(blocked.stdout, /ISSUER_MISMATCH/);

    const link = await run([
      "link",
      "--receipt",
      receiptFile,
      "--context",
      contextFile,
      "--issuer",
      issuer.publicKeyHex,
      "--base",
      "https://verify.example/#old",
    ]);
    assert.equal(link.code, 0, link.stderr);
    const url = link.stdout.trim();
    assert.ok(url.startsWith("https://verify.example/#v1."));
    const bundle = decodeBundle(url);
    assert.deepEqual(bundle.receipt, issued.receipt);
    assert.equal(bundle.context.intent.paymentId, "cli_pay_1");
    assert.equal(bundle.issuerPublicKey, issuer.publicKeyHex);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI fails closed with a usage error for unknown commands", async () => {
  const unknown = await run(["nonsense"]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /unknown command/);

  const noIssuer = await run(["verify", "--receipt", "x", "--context", "y"]);
  assert.equal(noIssuer.code, 2);
  assert.match(noIssuer.stderr, /--issuer/);
});
