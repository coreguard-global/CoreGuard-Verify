#!/usr/bin/env node
// Release assets: signed checksums + SBOM.
//
//   node scripts/release-assets.mjs --out releases/v0.15.0 --tag v0.15.0 --seed-file issuer.seed
//   node scripts/release-assets.mjs --verify releases/v0.15.0 --public-key-hex <hex>
//
// Generate writes three files into --out:
//   SHA256SUMS          "<sha256>  <path>" lines, sorted
//   SHA256SUMS.sig      Ed25519 hex signature over the exact SHA256SUMS bytes
//   sbom.json           CycloneDX 1.5 inventory (this repo's packages + declared deps)
//   public-key.txt      the signing public key (raw 32-byte hex)
//
// Signing key: --seed-file (32-byte hex seed, via the PIAR/1 issuer) or the
// PI_ISSUER_KEY environment variable (base64 PKCS#8 DER or PEM). The private
// key never leaves the caller; only the signature and public key are written.
//
// Verify recomputes every checksum from the repo root, parses the SBOM, and
// checks the signature. Any mismatch exits non-zero.

import { createHash, createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createIssuer } from "../piar1/packages/core/src/issuer.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

const DEFAULT_FILES = [
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "docs/BENCHMARKS.md",
  "docs/OFFICIAL-SURFACES.md",
  "fabric/conformance/official-vectors.json",
  "python/vectors.json",
  "robot/conformance/pilot-evidence.json",
  "x402/conformance/pi-vectors.json",
];

function flag(name, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function signerFromSeedFile(path) {
  const seedHex = readFileSync(path, "utf8").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(seedHex)) throw new Error(`seed file ${path} must contain 32 bytes of hex`);
  const issuer = createIssuer({ seedHex });
  return { publicKeyHex: issuer.publicKeyHex, sign: (bytes) => Buffer.from(issuer.sign(bytes), "hex") };
}

function signerFromEnv() {
  const material = String(process.env.PI_ISSUER_KEY || "").trim();
  if (!material) return null;
  const privateKey = material.includes("BEGIN")
    ? createPrivateKey({ key: material })
    : createPrivateKey({ key: Buffer.from(material, "base64"), format: "der", type: "pkcs8" });
  const der = createPublicKey(privateKey).export({ format: "der", type: "spki" });
  return {
    publicKeyHex: der.subarray(der.length - 32).toString("hex"),
    sign: (bytes) => cryptoSign(null, Buffer.from(bytes), privateKey),
  };
}

function readJsonIfExists(path) {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}

function buildSbom({ tag, timestamp, root }) {
  const components = [];
  const packages = [
    ["package.json", "application"],
    ["piar1/package.json", "application"],
    ["robot/package.json", "application"],
    ["x402/package.json", "application"],
    ["fabric/package.json", "application"],
  ];
  for (const [relative, type] of packages) {
    const pkg = readJsonIfExists(join(root, relative));
    if (!pkg) continue;
    components.push({
      type,
      "bom-ref": `pkg:coreguard/${pkg.name}`,
      name: pkg.name,
      version: pkg.version || "0.0.0",
      licenses: [{ license: { id: typeof pkg.license === "string" ? pkg.license : "MIT" } }],
      description: pkg.description || "",
    });
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      for (const [name, version] of Object.entries(pkg[field] || {})) {
        components.push({
          type: "library",
          "bom-ref": `pkg:npm/${name}@${version}`,
          name,
          version: String(version).replace(/^[\^~>=<\s]+/, ""),
          scope: field === "optionalDependencies" ? "optional" : "required",
        });
      }
    }
  }
  if (existsSync(join(root, "piar1/vendor/piproof"))) {
    components.push({
      type: "library",
      "bom-ref": "vendor:web-ed25519",
      name: "web-ed25519 (PiProof, vendored)",
      licenses: [{ license: { name: "PiOS — see piar1/vendor/piproof/NOTICE" } }],
    });
  }
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:coreguard:sbom:${tag || "dev"}`,
    version: 1,
    metadata: {
      timestamp,
      tools: [{ vendor: "CoreGuard", name: "release-assets", version: "1" }],
      component: {
        type: "application",
        "bom-ref": "pkg:coreguard/root",
        name: "CoreGuard Verify",
        version: tag || "dev",
      },
    },
    components,
  };
}

function generate() {
  const out = flag("--out");
  if (!out) throw new Error("--out <dir> is required for generation");
  const tag = flag("--tag", "dev");
  const timestamp = flag("--timestamp", new Date().toISOString());
  const root = flag("--root", ROOT);
  const seedFile = flag("--seed-file");
  const unsigned = process.argv.includes("--unsigned");
  const signer = unsigned ? null : seedFile ? signerFromSeedFile(seedFile) : signerFromEnv();
  if (!signer && !unsigned) throw new Error("a signer is required: --seed-file <hex seed file>, PI_ISSUER_KEY, or --unsigned");

  const files = DEFAULT_FILES.filter((relative) => existsSync(join(root, relative))).sort();
  if (files.length < 3) throw new Error(`only ${files.length} default release files found under ${root}`);
  const sums = files.map((relative) => `${sha256File(join(root, relative))}  ${relative}`).join("\n") + "\n";

  const sbom = buildSbom({ tag, timestamp, root });

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "SHA256SUMS"), sums);
  if (signer) {
    const signature = signer.sign(Buffer.from(sums, "utf8")).toString("hex");
    writeFileSync(join(out, "SHA256SUMS.sig"), signature + "\n");
    writeFileSync(join(out, "public-key.txt"), signer.publicKeyHex + "\n");
  }
  writeFileSync(join(out, "sbom.json"), JSON.stringify(sbom, null, 2) + "\n");

  return {
    ok: true,
    mode: "generate",
    out,
    tag,
    files,
    components: sbom.components.length,
    unsigned: !signer,
    publicKeyHex: signer ? signer.publicKeyHex : null,
  };
}

function verify() {
  const dir = flag("--verify");
  if (!dir) throw new Error("--verify <dir> is required");
  const root = flag("--root", ROOT);
  const publicKeyHex = flag("--public-key-hex", "").trim().toLowerCase();

  const sumsPath = join(dir, "SHA256SUMS");
  const sums = readFileSync(sumsPath, "utf8");
  const lines = sums.split("\n").filter(Boolean);
  if (!lines.length) throw new Error("SHA256SUMS is empty");

  const mismatches = [];
  for (const line of lines) {
    const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
    if (!match) {
      mismatches.push(`malformed line: ${line.slice(0, 40)}`);
      continue;
    }
    const [, expected, relative] = match;
    const filePath = join(root, relative);
    if (!existsSync(filePath) || sha256File(filePath) !== expected) mismatches.push(relative);
  }
  if (mismatches.length) {
    return { ok: false, mode: "verify", error: `checksum mismatch: ${mismatches.join(", ")}`, filesChecked: lines.length };
  }

  if (!existsSync(join(dir, "SHA256SUMS.sig"))) {
    const sbom = JSON.parse(readFileSync(join(dir, "sbom.json"), "utf8"));
    if (sbom.bomFormat !== "CycloneDX" || !Array.isArray(sbom.components)) {
      return { ok: false, mode: "verify", error: "sbom.json is not a CycloneDX document" };
    }
    return { ok: true, mode: "verify", filesChecked: lines.length, components: sbom.components.length, signatureValid: null, unsigned: true };
  }
  if (!/^[0-9a-f]{64}$/.test(publicKeyHex)) throw new Error("--public-key-hex must be 32 bytes of hex");
  const signatureHex = readFileSync(join(dir, "SHA256SUMS.sig"), "utf8").trim();
  if (!/^[0-9a-f]{128}$/.test(signatureHex)) return { ok: false, mode: "verify", error: "signature is not 64 bytes of hex" };
  const key = createPublicKey({
    key: Buffer.concat([SPKI_PREFIX, Buffer.from(publicKeyHex, "hex")]),
    format: "der",
    type: "spki",
  });
  const signatureValid = cryptoVerify(null, Buffer.from(sums, "utf8"), key, Buffer.from(signatureHex, "hex"));
  if (!signatureValid) return { ok: false, mode: "verify", error: "signature does not verify" };

  const sbom = JSON.parse(readFileSync(join(dir, "sbom.json"), "utf8"));
  if (sbom.bomFormat !== "CycloneDX" || !Array.isArray(sbom.components)) {
    return { ok: false, mode: "verify", error: "sbom.json is not a CycloneDX document" };
  }

  return { ok: true, mode: "verify", filesChecked: lines.length, components: sbom.components.length, signatureValid: true };
}

try {
  const result = flag("--verify") ? verify() : generate();
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
} catch (err) {
  console.log(JSON.stringify({ ok: false, error: String(err?.message || err) }, null, 2));
  process.exit(1);
}
