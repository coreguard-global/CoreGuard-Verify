#!/usr/bin/env node
/**
 * coreguard-verify — PIAR/1 command line.
 *
 * Offline by default. `verify-onchain` is the only command that touches the
 * network, and it only reads Horizon.
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { issueReceipt, verifyReceipt, receiptId } from "../../core/src/receipt.js";
import { createPaymentIntent, normalizePaymentIntent } from "../../core/src/intent.js";
import { createPaymentPolicy, normalizePolicy, DEFAULT_TTL_SECONDS } from "../../core/src/policy.js";
import { createIssuer, publicKeyFromSeed, generateSeedHex } from "../../core/src/issuer.js";
import { publicKeyToStrKey, seedToSecretStrKey } from "../../core/src/keys.js";
import { buildBundle, encodeBundle, decodeBundle } from "../../verify/src/bundle.js";
import { verifyExecution } from "../../pi/src/verify-onchain.js";

const EXIT = { PASS: 0, BLOCK: 1, ERROR: 2, HOLD: 3 };

function usage() {
  return `coreguard-verify — Pi payment authorization receipts (PIAR/1)

Usage:
  coreguard-verify keygen [--seed <hex>] [--out <file>] [--show-secret]
  coreguard-verify pubkey --seed <hex>
  coreguard-verify issue  --seed <hex> --network <testnet|mainnet> \\
                          (--intent <file|json> | --xdr <string>) \\
                          [--policy <file|json>] [--max <amount>] [--to <G...|*>] \\
                          [--ttl <seconds>] [--out <file>]
  coreguard-verify verify (--bundle <file|link> | --receipt <file> --context <file>) \\
                          --issuer <hex> [--issuer <hex>...] [--now <seconds>] [--json]
  coreguard-verify verify-onchain (--bundle <file|link> | --receipt <file> --context <file>) \\
                          --issuer <hex> --tx <hash> [--now <seconds>] [--json]
  coreguard-verify link   --receipt <file> --context <file> [--issuer <hex>] [--base <url>]
  coreguard-verify status

Notes:
  - Amounts are decimal strings with at most 7 fractional digits.
  - The issuer seed may also come from PIAR_ISSUER_SEED.
  - verify is offline and fail-closed; execution proof is never included.
`;
}

function parseArgs(argv) {
  const opts = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const key = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
    if (eq !== -1) {
      opts[key] = arg.slice(eq + 1);
      continue;
    }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      if (key === "issuer") opts[key] = [...(Array.isArray(opts[key]) ? opts[key] : opts[key] ? [opts[key]] : []), next];
      else opts[key] = next;
      i++;
    } else {
      opts[key] = true;
    }
  }
  return { opts, positional };
}

function readJsonArg(value) {
  if (typeof value !== "string") throw new Error("expected a file path or an inline JSON value");
  const trimmed = value.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return JSON.parse(trimmed);
  return JSON.parse(readFileSync(resolve(value), "utf8"));
}

function writeJson(path, value, mode) {
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(resolve(path), JSON.stringify(value, null, 2) + "\n", mode ? { mode } : undefined);
}

function nowFrom(opts) {
  if (opts.now === undefined) return Math.floor(Date.now() / 1000);
  const n = Number(opts.now);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("--now must be a non-negative integer (Unix seconds)");
  return n;
}

function resolveSeed(opts) {
  const seed = typeof opts.seed === "string" ? opts.seed : process.env.PIAR_ISSUER_SEED;
  if (!seed) throw new Error("missing issuer seed: pass --seed or set PIAR_ISSUER_SEED");
  return seed;
}

function printVerdict(result, asJson) {
  if (asJson) {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return;
  }
  console.log(`decision: ${result.decision}${result.code ? ` (${result.code})` : ""}`);
  console.log(`receipt:  ${result.receiptId ?? "n/a"}`);
  console.log(`proof:    ${result.executionProof}`);
  if (result.executionProof !== "NOT_INCLUDED" && result.execution) {
    console.log(`tx:       ${result.execution.txHash ?? "n/a"} @ ledger ${result.execution.ledger ?? "n/a"}`);
  }
  console.log("checks:");
  for (const check of result.checks) {
    console.log(`  ${check.ok ? "ok  " : "FAIL"} ${check.id}${check.detail ? ` — ${check.detail}` : ""}`);
  }
  if (result.reasons.length > 1) {
    console.log("reasons:");
    for (const reason of result.reasons) console.log(`  - ${reason.code}: ${reason.message}`);
  }
}

async function main() {
  const { opts, positional } = parseArgs(process.argv.slice(2));
  const command = positional[0] ?? "help";

  if (command === "help" || opts.help) {
    process.stdout.write(usage());
    return EXIT.PASS;
  }

  if (command === "status") {
    console.log(
      JSON.stringify(
        {
          product: "CoreGuard-Verify",
          protocol: "PIAR/1",
          version: "0.1.0",
          networks: ["pinet:testnet", "pinet:mainnet"],
          offlineVerify: "BUILT",
          onchainVerify: "BUILT (Horizon read-only; live mainnet NOT_EXERCISED)",
          issue: "BUILT (Ed25519 issuer)",
          merchant: "DEMO",
          executionProofOffline: "NOT_INCLUDED",
        },
        null,
        2
      )
    );
    return EXIT.PASS;
  }

  if (command === "keygen") {
    const seedHex = typeof opts.seed === "string" ? opts.seed : generateSeedHex();
    const publicKeyHex = publicKeyFromSeed(seedHex);
    const payload = {
      seedHex,
      publicKeyHex,
      address: publicKeyToStrKey(publicKeyHex),
      secretStrKey: seedToSecretStrKey(seedHex),
    };
    if (typeof opts.out === "string") {
      writeJson(opts.out, payload, 0o600);
      console.log(`public key: ${publicKeyHex}`);
      console.log(`address:    ${payload.address}`);
      console.log(`written:    ${resolve(opts.out)} (mode 0600)`);
      return EXIT.PASS;
    }
    if (opts["show-secret"]) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(`public key: ${publicKeyHex}`);
      console.log(`address:    ${payload.address}`);
      console.log("(seed suppressed; rerun with --show-secret or --out to store it)");
    }
    return EXIT.PASS;
  }

  if (command === "pubkey") {
    const seed = resolveSeed(opts);
    const publicKeyHex = publicKeyFromSeed(seed);
    console.log(JSON.stringify({ publicKeyHex, address: publicKeyToStrKey(publicKeyHex) }, null, 2));
    return EXIT.PASS;
  }

  if (command === "issue") {
    const seed = resolveSeed(opts);
    const issuer = createIssuer({ seedHex: seed });
    const network = opts.network ?? "testnet";
    const ttlSeconds = opts.ttl === undefined ? DEFAULT_TTL_SECONDS : Number(opts.ttl);

    let intent = null;
    let xdr = null;
    if (opts.intent !== undefined) {
      const parsed = readJsonArg(opts.intent);
      intent = parsed.intent ? normalizePaymentIntent(parsed.intent) : normalizePaymentIntent(parsed);
    } else if (typeof opts.xdr === "string") {
      xdr = opts.xdr;
    } else {
      throw new Error("issue requires --intent or --xdr");
    }

    let policy;
    if (opts.policy !== undefined) {
      policy = readJsonArg(opts.policy);
    } else if (intent) {
      policy = createPaymentPolicy({
        amountMax: opts.max ?? intent.amount,
        destination: opts.to ?? intent.destination,
        maxTtlSeconds: String(ttlSeconds),
      });
    } else {
      if (opts.max === undefined) throw new Error("XDR issuance requires --policy or --max");
      policy = createPaymentPolicy({
        amountMax: opts.max,
        destination: opts.to ?? "*",
        maxTtlSeconds: String(ttlSeconds),
      });
    }

    const result = issueReceipt({
      network,
      intent: intent ?? undefined,
      xdr: xdr ?? undefined,
      policy,
      issuer,
      nowSeconds: nowFrom(opts),
      ttlSeconds,
    });

    if (!result.ok) {
      console.error(`issue failed: ${result.code} ${result.error}`);
      if (result.policyEvaluation) console.error(JSON.stringify(result.policyEvaluation, null, 2));
      return EXIT.ERROR;
    }

    if (typeof opts.out === "string") writeJson(opts.out, result.receipt);
    const output = {
      receipt: result.receipt,
      receiptId: receiptId(result.receipt),
      binding: result.binding,
      policyEnforcement: result.policyEnforcement,
      issuedBy: issuer.publicKeyHex,
      address: publicKeyToStrKey(issuer.publicKeyHex),
    };
    process.stdout.write(JSON.stringify(output, null, 2) + "\n");
    return EXIT.PASS;
  }

  if (command === "verify" || command === "verify-onchain") {
    const issuers = opts.issuer
      ? (Array.isArray(opts.issuer) ? opts.issuer : [opts.issuer]).flatMap((v) => String(v).split(",")).map((v) => v.trim()).filter(Boolean)
      : [];
    if (issuers.length === 0) throw new Error("verify requires --issuer <hex> (the key you trust out of band)");

    let bundle = null;
    let receipt;
    let context;
    if (opts.bundle !== undefined) {
      bundle = decodeBundle(String(opts.bundle));
      receipt = bundle.receipt;
      context = bundle.context;
    } else {
      if (opts.receipt === undefined || opts.context === undefined) {
        throw new Error("provide --bundle, or both --receipt and --context");
      }
      receipt = readJsonArg(String(opts.receipt));
      context = readJsonArg(String(opts.context));
    }

    if (command === "verify") {
      const result = verifyReceipt({
        receipt,
        context,
        issuerPublicKeys: issuers,
        nowSeconds: nowFrom(opts),
      });
      printVerdict(result, Boolean(opts.json));
      return result.decision === "PASS" ? EXIT.PASS : EXIT.BLOCK;
    }

    if (typeof opts.tx !== "string") throw new Error("verify-onchain requires --tx <hash>");
    const result = await verifyExecution({
      receipt,
      context,
      issuerPublicKeys: issuers,
      nowSeconds: nowFrom(opts),
      txHash: opts.tx,
    });
    printVerdict(result, Boolean(opts.json));
    return result.decision === "PASS" ? EXIT.PASS : result.decision === "HOLD" ? EXIT.HOLD : EXIT.BLOCK;
  }

  if (command === "link") {
    if (opts.receipt === undefined || opts.context === undefined) {
      throw new Error("link requires --receipt and --context");
    }
    const receipt = readJsonArg(String(opts.receipt));
    const context = readJsonArg(String(opts.context));
    const issuerKey = Array.isArray(opts.issuer) ? opts.issuer[0] : opts.issuer;
    const bundle = buildBundle({
      receipt,
      context,
      issuerPublicKey: typeof issuerKey === "string" ? issuerKey : undefined,
    });
    const encoded = encodeBundle(bundle);
    const base = typeof opts.base === "string" ? opts.base : "";
    const url = base ? `${base.replace(/#.*$/, "")}#${encoded}` : `#${encoded}`;
    if (typeof opts.out === "string") {
      writeFileSync(resolve(opts.out), url + "\n");
      console.log(`written: ${resolve(opts.out)}`);
    } else {
      console.log(url);
    }
    return EXIT.PASS;
  }

  console.error(`unknown command: ${command}\n`);
  process.stderr.write(usage());
  return EXIT.ERROR;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`error: ${error?.message ?? error}`);
    process.exit(EXIT.ERROR);
  });
