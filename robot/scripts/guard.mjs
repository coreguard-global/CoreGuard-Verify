#!/usr/bin/env node
// Robot Payment Guard CLI.
//
//   node scripts/guard.mjs issue-token  --key <seedHexFile> --params params.json
//   node scripts/guard.mjs authorize    --token token.json --request request.json --issuer seedHexFile --operator-pub pub.txt --spent-today 0
//   node scripts/guard.mjs verify       --file authorization.json --guard-pub pub.txt
//   node scripts/guard.mjs complete     --authorization authorization.json --outcome outcome.json --sensor seedHexFile --issuer seedHexFile
//   node scripts/guard.mjs audit        --file chain.json --guard-pub pub.txt
//
// Keys are read from files, never from argv. Output is JSON on stdout.

import { readFileSync, writeFileSync } from "node:fs";
import { createIssuer } from "../../piar1/packages/core/src/issuer.js";
import { publicKeyToStrKey } from "../../piar1/packages/core/src/keys.js";
import { issueCapabilityToken, verifyCapabilityToken } from "../packages/core/src/robot-task.js";
import { authorizeOperation, verifyAuthorization, auditChain } from "../packages/core/src/robot-guard.js";
import { issueCompletion, verifyCompletion } from "../packages/core/src/robot-completion.js";

function flag(name, fallback = "") {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function readJson(path, label) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`cannot read ${label} (${path}): ${e.message}`);
  }
}

function readSeed(path) {
  const value = readFileSync(path, "utf8").trim();
  if (!/^[0-9a-fA-F]{64}$/.test(value)) throw new Error(`seed file ${path} must contain 32 bytes of hex`);
  return value.toLowerCase();
}

function pubKeys(path) {
  if (!path) return [];
  return readFileSync(path, "utf8").split(",").map((s) => s.trim()).filter(Boolean);
}

function print(obj) {
  process.stdout.write(JSON.stringify(obj, null, 2) + "\n");
}

const command = process.argv[2];

try {
  if (command === "issue-token") {
    const issuer = createIssuer({ seedHex: readSeed(flag("--key")) });
    const params = readJson(flag("--params"), "params");
    const issued = issueCapabilityToken({ task: params, issuer });
    if (!issued.ok) { print({ ok: false, code: issued.code, error: issued.error }); process.exit(1); }
    const out = flag("--out");
    if (out) writeFileSync(out, JSON.stringify(issued.token, null, 2) + "\n");
    print({ ok: true, token: issued.token });
  } else if (command === "authorize") {
    const token = readJson(flag("--token"), "token");
    const request = readJson(flag("--request"), "request");
    const issuer = createIssuer({ seedHex: readSeed(flag("--issuer")) });
    const result = authorizeOperation({
      token,
      issuerPublicKeys: pubKeys(flag("--operator-pub")),
      request,
      issuer,
      nowSeconds: Number(flag("--now", String(Math.floor(Date.now() / 1000)))),
      spentToday: flag("--spent-today", "0"),
      ttlSeconds: Number(flag("--ttl", "600")),
    });
    if (!result.ok) { print({ ok: false, code: result.code, error: result.error }); process.exit(1); }
    const out = flag("--out");
    if (out) writeFileSync(out, JSON.stringify(result.authorization, null, 2) + "\n");
    print({ ok: true, authorization: result.authorization, receipt: result.receipt });
  } else if (command === "verify") {
    const authorization = readJson(flag("--file"), "authorization");
    const result = verifyAuthorization({
      authorization,
      issuerPublicKeys: pubKeys(flag("--guard-pub")),
      nowSeconds: Number(flag("--now", String(Math.floor(Date.now() / 1000)))),
    });
    print(result);
    process.exit(result.decision === "PASS" ? 0 : 1);
  } else if (command === "complete") {
    const authorization = readJson(flag("--authorization"), "authorization");
    const outcome = readJson(flag("--outcome"), "outcome");
    const sensor = createIssuer({ seedHex: readSeed(flag("--sensor")) });
    const issuer = createIssuer({ seedHex: readSeed(flag("--issuer")) });
    const issued = issueCompletion({
      authorization,
      outcome,
      sensor,
      issuer,
      startedAt: Number(flag("--started")),
      finishedAt: Number(flag("--finished")),
    });
    if (!issued.ok) { print({ ok: false, code: issued.code, error: issued.error }); process.exit(1); }
    const out = flag("--out");
    if (out) writeFileSync(out, JSON.stringify(issued.completion, null, 2) + "\n");
    const verified = verifyCompletion({ completion: issued.completion, authorization, issuerPublicKeys: pubKeys(flag("--guard-pub")) });
    print({ ok: true, completion: issued.completion, verification: verified.decision });
  } else if (command === "audit") {
    const chain = readJson(flag("--file"), "chain");
    const list = Array.isArray(chain) ? chain : chain.authorizations;
    const result = auditChain({
      authorizations: list,
      issuerPublicKeys: pubKeys(flag("--guard-pub")),
      nowSeconds: Number(flag("--now", String(Math.floor(Date.now() / 1000)))),
    });
    print(result);
    process.exit(result.decision === "PASS" ? 0 : 1);
  } else {
    console.error("usage: issue-token | authorize | verify | complete | audit (see header)");
    process.exit(2);
  }
} catch (e) {
  console.error(`guard: ${e.message}`);
  process.exit(1);
}

// Re-exported for scripts that want the destination derived from a key.
export { publicKeyToStrKey, verifyCapabilityToken };
