import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ZK_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const BUILD_DIR = join(ZK_DIR, "build");
export const VECTORS_DIR = join(ZK_DIR, "vectors");
export const CIRCUIT_NAME = "receipt_amount_binding";
export const CIRCUIT_SOURCE = join(ZK_DIR, "circuits", `${CIRCUIT_NAME}.circom`);
export const R1CS_PATH = join(BUILD_DIR, `${CIRCUIT_NAME}.r1cs`);
export const WASM_PATH = join(BUILD_DIR, `${CIRCUIT_NAME}_js`, `${CIRCUIT_NAME}.wasm`);
export const ZKEY_PATH = join(BUILD_DIR, `${CIRCUIT_NAME}.zkey`);
export const VK_PATH = join(BUILD_DIR, "verification_key.json");

export function tool(name) {
  return join(ZK_DIR, "node_modules", ".bin", name);
}

export function ensureDir(path) {
  mkdirSync(path, { recursive: true });
}

export function run(command, args, options = {}) {
  const started = Date.now();
  const result = spawnSync(command, args, { cwd: ZK_DIR, stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
  return Math.round((Date.now() - started) / 100) / 10;
}

export function capture(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: ZK_DIR, encoding: "utf8", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}: ${result.stderr || result.stdout}`);
  return result.stdout;
}

export function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export function blake2bFile(path) {
  return createHash("blake2b512").update(readFileSync(path)).digest("hex");
}

export function describeFile(path) {
  return { path: path.replace(`${ZK_DIR}/`, ""), sha256: sha256File(path), bytes: statSync(path).size };
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function argument(name, fallback) {
  const prefix = `--${name}=`;
  const inline = process.argv.find((entry) => entry.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) return process.argv[index + 1];
  return fallback;
}

export function flag(name) {
  return process.argv.includes(`--${name}`);
}

export function requireFile(path, label) {
  if (!existsSync(path)) throw new Error(`${label} is missing at ${path}; run the compile/setup step first`);
}

export function parseR1csInfo(text) {
  const number = (label) => {
    const match = text.match(new RegExp(`# of ${label}:\\s*(\\d+)`));
    return match ? Number(match[1]) : null;
  };
  return {
    curve: /Curve:\s*(\S+)/.exec(text)?.[1] ?? null,
    wires: number("Wires"),
    constraints: number("Constraints"),
    privateInputs: number("Private Inputs"),
    publicInputs: number("Public Inputs"),
    outputs: number("Outputs"),
  };
}
