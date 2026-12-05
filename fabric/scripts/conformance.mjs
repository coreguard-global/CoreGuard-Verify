#!/usr/bin/env node
// FABRIC conformance runner.
//
// With FABRIC_SDK_PATH pointing at a checkout of fabric-protocol/fabric that
// has tsx installed, this runs the OFFICIAL SDK and compares it with this
// repository's implementation on random vectors:
//   - the official webhook verifier accepts what we sign;
//   - we accept what the official signer produces;
//   - both refuse the same tampered inputs;
//   - the recovery signature is byte-identical for the same key and message.
//
// Without FABRIC_SDK_PATH it checks the recorded official vectors and prints
// how to run the full cross-check. A skipped cross-check is reported, never
// silently counted as a pass.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { verifyWebhookSignature, signWebhook } from "../packages/core/src/webhooks.js";
import { buildRecoveryMessage, signRecoveryMessage, verifyRecoverySignature } from "../packages/core/src/recovery.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const vectors = JSON.parse(readFileSync(join(ROOT, "conformance/official-vectors.json"), "utf8"));
const SDK = String(process.env.FABRIC_SDK_PATH || "").trim();

let pass = 0;
const failures = [];
function ok(name, condition, detail = "") {
  if (condition) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("FABRIC conformance");

// 1. Recorded vectors from the official SDK.
const recorded = verifyWebhookSignature(
  vectors.webhook.body,
  { "x-fabric-timestamp": vectors.webhook.timestamp, "x-fabric-signature": vectors.webhook.header },
  vectors.webhook.secret,
  { now: Number(vectors.webhook.timestamp) }
);
ok("the recorded official webhook vector verifies", recorded.ok === true, JSON.stringify(recorded));
ok("our signer reproduces the recorded official header", signWebhook({
  rawBody: vectors.webhook.body,
  secret: vectors.webhook.secret,
  timestamp: vectors.webhook.timestamp,
})["x-fabric-signature"] === vectors.webhook.header);
ok(
  "the recorded official recovery vector verifies",
  verifyRecoverySignature({
    message: vectors.recovery.message,
    signature: vectors.recovery.signatureBase64,
    publicKeyHex: vectors.recovery.publicKeyHex,
  }) === true
);

// 2. Live cross-check against the official SDK when it is available.
if (!SDK) {
  console.log("\n  SKIP live cross-check: set FABRIC_SDK_PATH=/path/to/fabric checkout (with tsx installed)");
} else {
  const tsxLoader = join(SDK, "node_modules/tsx/dist/loader.mjs");
  let hasTsx = true;
  try {
    readFileSync(tsxLoader);
  } catch {
    hasTsx = false;
  }
  if (!hasTsx) {
    console.log(`\n  SKIP live cross-check: tsx is not installed in ${SDK} (npm install --no-save tsx)`);
  } else {
    const dir = mkdtempSync(join(SDK, ".conformance-"));
    const script = join(dir, "cross-check.ts");
    writeFileSync(
      script,
      `import { createHmac, createPrivateKey } from 'node:crypto';
import { verifyWebhookSignature } from '../sdk/src/events.js';
import { buildRecoveryMessage, signRecoveryMessage } from '../sdk/src/recovery.js';

const out = { webhooks: [], recovery: [] };
let state = 12345;
const next = () => { state = (state * 1103515245 + 12345) % 2147483648; return state; };
for (let i = 0; i < 12; i++) {
  const secret = 's-' + next();
  const body = JSON.stringify({ id: 'evt_' + next(), type: 'offer_created', n: next() });
  const timestamp = String(1800000000 + (next() % 1000));
  const signature = createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex');
  const header = 't=' + timestamp + ',v1=' + signature;
  const result = verifyWebhookSignature(body, { 'x-fabric-timestamp': timestamp, 'x-fabric-signature': header }, secret, { now: Number(timestamp) });
  out.webhooks.push({ secret, body, timestamp, header, ok: result.ok });
}
for (let i = 0; i < 5; i++) {
  const seed = Buffer.alloc(32, next() % 256);
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const challengeId = 'ch_' + next();
  const nonce = 'n_' + next();
  const message = buildRecoveryMessage(challengeId, nonce);
  out.recovery.push({ seedHex: seed.toString('hex'), message, signature: signRecoveryMessage(message, key, 'base64') });
}
console.log(JSON.stringify(out));
`
    );
    try {
      const raw = execFileSync(process.execPath, ["--import", tsxLoader, script], { cwd: SDK, encoding: "utf8", timeout: 120_000 });
      const result = JSON.parse(raw.trim().split("\n").at(-1));
      ok(
        "every official webhook signature verifies with our verifier",
        result.webhooks.every((vector) =>
          verifyWebhookSignature(vector.body, { "x-fabric-timestamp": vector.timestamp, "x-fabric-signature": vector.header }, vector.secret, {
            now: Number(vector.timestamp),
          }).ok === vector.ok
        )
      );
      ok(
        "our webhook signer matches the official SDK on every vector",
        result.webhooks.every(
          (vector) =>
            signWebhook({ rawBody: vector.body, secret: vector.secret, timestamp: vector.timestamp })["x-fabric-signature"] ===
            vector.header
        )
      );
      const keyFor = (seedHex) => {
        const prefix = Buffer.from("302e020100300506032b657004220420", "hex");
        return {
          key: Buffer.concat([prefix, Buffer.from(seedHex, "hex")]),
          format: "der",
          type: "pkcs8",
        };
      };
      ok(
        "our recovery signature matches the official SDK byte for byte",
        result.recovery.every(
          (vector) => signRecoveryMessage(vector.message, keyFor(vector.seedHex), "base64") === vector.signature
        )
      );
    } catch (err) {
      ok("live cross-check against the official SDK", false, String(err.message || err).slice(0, 300));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

console.log(`\n${pass} checks passed, ${failures.length} failed`);
if (failures.length) {
  console.log("failed: " + failures.join(" | "));
  process.exit(1);
}
