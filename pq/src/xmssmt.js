/**
 * XMSS^MT (RFC 8391 section 4.2) — multi-tree hash-based signatures, pure
 * Node (node:crypto SHA-256). Post-quantum for the same reason XMSS is:
 * security rests on SHA-256, not on factoring or discrete logarithms.
 *
 * A hypertree of d layers, each layer an XMSS tree of height h/d. The
 * bottom layer signs messages; every higher layer signs the root of the
 * tree below it. One public key therefore covers 2^h signatures with a
 * key-generation cost of one h/d-height tree, not one h-height tree.
 * The parameter sets of RFC 8391 section 5.4 (SHA2-256) carry their real
 * IANA OIDs; other (h, d) pairs use the same construction for tests and
 * cannot be encoded as an RFC public key.
 *
 * Stateful exactly like XMSS: every one-time key signs once. This module
 * burns the index before signing, persists the advanced state before a
 * file-backed signature is released, and refuses at exhaustion.
 *
 * Key derivation follows RFC 8391 section 4.2.6 (one tree seed per
 * (layer, tree) pair, derived through PRF) with the same per-leaf
 * derivation pattern as `pq/src/xmss.js`. It is the same construction,
 * not a re-implementation of the reference PRFkeygen byte layout, so it
 * is self-consistent and regression-pinned rather than byte-identical to
 * the xmss-reference codebase.
 */

import { createHash, createHmac, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";

const N = 32; // SHA-256 output, bytes
const W = 16; // Winternitz parameter (every RFC 8391 set)
const LEN = 67; // LEN1 (64) + LEN2 (3) for n=32, w=16

/** RFC 8391 section 5.4, SHA2-256 sets (n=32). */
export const XMSSMT_ALGORITHMS = Object.freeze({
  "20/2": { oid: 1, h: 20, d: 2 },
  "20/4": { oid: 2, h: 20, d: 4 },
  "40/2": { oid: 3, h: 40, d: 2 },
  "40/4": { oid: 4, h: 40, d: 4 },
  "40/8": { oid: 5, h: 40, d: 8 },
  "60/3": { oid: 6, h: 60, d: 3 },
  "60/6": { oid: 7, h: 60, d: 6 },
  "60/12": { oid: 8, h: 60, d: 12 },
});

const OID_BY_SET = new Map(Object.entries(XMSSMT_ALGORITHMS).map(([key, set]) => [set.oid, { key, ...set }]));
const CUSTOM_OID = null;

export class XmssMtError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "XmssMtError";
    this.code = code;
  }
}

const fail = (code, message) => new XmssMtError(code, message);

/* ------------------------------------------------------------------ hashes */

const sha256 = (...parts) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};

const INFO_F = Buffer.alloc(N, 0);
const INFO_H = Buffer.alloc(N, 0); INFO_H[N - 1] = 1;
const INFO_HMSG = Buffer.alloc(N, 0); INFO_HMSG[N - 1] = 2;
const INFO_PRF = Buffer.alloc(N, 0); INFO_PRF[N - 1] = 3;

const hashF = (key, msg) => sha256(INFO_F, key, msg);
const hashH = (key, msg) => sha256(INFO_H, key, msg);
const hashHmsg = (key, msg) => sha256(INFO_HMSG, key, msg);
const prf = (key, msg) => sha256(INFO_PRF, key, msg);

const xorBytes = (a, b) => {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i];
  return out;
};

/** toByte(i, n) for a 32-bit value (RFC 8391 section 2.4). */
const toByte32 = (value) => {
  const out = Buffer.alloc(32);
  out.writeUInt32BE(value >>> 0, 28);
  return out;
};

/** toByte(i, n) for a value that can exceed 2^32 (h up to 60). */
const toByte32Big = (value) => {
  const out = Buffer.alloc(32);
  out.writeBigUInt64BE(BigInt(value) & 0xffffffffffffffffn, 24);
  return out;
};

const hexToBuffer = (hex, label) => {
  if (typeof hex !== "string" || !/^[0-9a-f]*$/.test(hex) || hex.length % 2 !== 0) {
    throw fail("MALFORMED_INPUT", `${label} must be even-length lowercase hex`);
  }
  return Buffer.from(hex, "hex");
};

const hex32 = (value, label) => {
  const buf = hexToBuffer(value, label);
  if (buf.length !== N) throw fail("MALFORMED_INPUT", `${label} must be ${N} bytes (64 hex chars)`);
  return buf;
};

/* ------------------------------------------------------------- ADRS (2.5) */

const setWord = (adrs, word, value) => adrs.writeUInt32BE(value >>> 0, word * 4);
const setType = (adrs, type) => {
  setWord(adrs, 3, type);
  for (let word = 4; word < 8; word++) setWord(adrs, word, 0);
};
const setLayer = (adrs, layer) => setWord(adrs, 0, layer);
/** 64-bit tree address held in words 1-2. */
const setTree = (adrs, tree) => {
  const value = BigInt(tree);
  setWord(adrs, 1, Number(value >> 32n));
  setWord(adrs, 2, Number(value & 0xffffffffn));
};

/* ---------------------------------------------------------- base_w (2.6) */

function baseW(bytes, outLen) {
  const bitsPerDigit = 4; // log2(w)
  if (outLen > (bytes.length * 8) / bitsPerDigit) throw fail("MALFORMED_INPUT", "base_w output too long");
  const out = new Array(outLen);
  let inputIndex = 0;
  let total = 0;
  let bits = 0;
  for (let consumed = 0; consumed < outLen; consumed++) {
    if (bits === 0) {
      total = bytes[inputIndex++];
      bits += 8;
    }
    bits -= bitsPerDigit;
    out[consumed] = (total >> bits) & (W - 1);
  }
  return out;
}

function wotsMessageDigits(message32) {
  const len1 = 64;
  const len2 = 3;
  const msg = baseW(message32, len1);
  let csum = 0;
  for (let i = 0; i < len1; i++) csum += W - 1 - msg[i];
  csum <<= 8 - ((len2 * Math.log2(W)) % 8);
  const csumBytes = Buffer.alloc(2);
  csumBytes.writeUInt16BE(csum, 0);
  return [...msg, ...baseW(csumBytes, len2)];
}

/* ------------------------------------------------------------ chain (3.1) */

function chain(input, start, steps, seed, adrs) {
  if (steps === 0) return Buffer.from(input);
  if (start + steps > W - 1) throw fail("MALFORMED_INPUT", "hash chain overruns w-1");
  let tmp = Buffer.from(input);
  for (let j = start; j < start + steps; j++) {
    setWord(adrs, 6, j);
    setWord(adrs, 7, 0);
    const key = prf(seed, adrs);
    setWord(adrs, 7, 1);
    const bitmask = prf(seed, adrs);
    tmp = hashF(key, xorBytes(tmp, bitmask));
  }
  return tmp;
}

function randHash(left, right, seed, adrs) {
  setWord(adrs, 7, 0);
  const key = prf(seed, adrs);
  setWord(adrs, 7, 1);
  const mask0 = prf(seed, adrs);
  setWord(adrs, 7, 2);
  const mask1 = prf(seed, adrs);
  return hashH(key, Buffer.concat([xorBytes(left, mask0), xorBytes(right, mask1)]));
}

/* ------------------------------------------------------------------ WOTS+ */

/** Tree seed for one (layer, tree) pair (RFC 8391 section 4.2.6 shape). */
function treeSeedFor(secretSeed, layer, tree) {
  const layerSeed = prf(secretSeed, toByte32(layer));
  return prf(layerSeed, toByte32Big(tree));
}

/** WOTS+ secret key for one leaf inside one tree. */
function wotsSecretKey(treeSeed, leafIndex) {
  const otsSeed = prf(treeSeed, toByte32(leafIndex));
  const sk = new Array(LEN);
  for (let i = 0; i < LEN; i++) sk[i] = prf(otsSeed, toByte32(i));
  return sk;
}

function wotsGenPublicKey(sk, seed, adrs) {
  const pk = new Array(LEN);
  for (let i = 0; i < LEN; i++) {
    setWord(adrs, 5, i);
    pk[i] = chain(sk[i], 0, W - 1, seed, adrs);
  }
  return pk;
}

function wotsSign(sk, message32, seed, adrs) {
  const digits = wotsMessageDigits(message32);
  const sig = new Array(LEN);
  for (let i = 0; i < LEN; i++) {
    setWord(adrs, 5, i);
    sig[i] = chain(sk[i], 0, digits[i], seed, adrs);
  }
  return sig;
}

function wotsPublicKeyFromSignature(sig, message32, seed, adrs) {
  const digits = wotsMessageDigits(message32);
  const pk = new Array(LEN);
  for (let i = 0; i < LEN; i++) {
    setWord(adrs, 5, i);
    pk[i] = chain(sig[i], digits[i], W - 1 - digits[i], seed, adrs);
  }
  return pk;
}

/* ----------------------------------------------------------------- l-tree */

function ltree(pkInput, seed, adrs) {
  let pk = [...pkInput];
  let length = LEN;
  setWord(adrs, 5, 0);
  while (length > 1) {
    const pairs = Math.floor(length / 2);
    for (let i = 0; i < pairs; i++) {
      setWord(adrs, 6, i);
      pk[i] = randHash(pk[2 * i], pk[2 * i + 1], seed, adrs);
    }
    if (length % 2 === 1) pk[pairs] = pk[length - 1];
    length = Math.ceil(length / 2);
    setWord(adrs, 5, adrs.readUInt32BE(5 * 4) + 1);
  }
  return pk[0];
}

function leafNode(treeSeed, publicSeed, layer, tree, leafIndex) {
  const adrs = Buffer.alloc(32);
  setType(adrs, 0);
  setLayer(adrs, layer);
  setTree(adrs, tree);
  setWord(adrs, 4, leafIndex);
  const pk = wotsGenPublicKey(wotsSecretKey(treeSeed, leafIndex), publicSeed, adrs);
  setType(adrs, 1);
  setLayer(adrs, layer);
  setTree(adrs, tree);
  setWord(adrs, 4, leafIndex);
  return ltree(pk, publicSeed, adrs);
}

/* ---------------------------------------------------------------- treeHash */

/** All levels of one tree: level 0 = leaves, level hPrime = [root]. */
function buildTreeLevels(secretSeed, publicSeed, layer, tree, hPrime) {
  const treeSeed = treeSeedFor(secretSeed, layer, tree);
  const count = 2 ** hPrime;
  const levels = [];
  let level = new Array(count);
  for (let i = 0; i < count; i++) level[i] = leafNode(treeSeed, publicSeed, layer, tree, i);
  levels.push(level);
  for (let height = 0; height < hPrime; height++) {
    const next = new Array(level.length / 2);
    for (let i = 0; i < level.length; i += 2) {
      const adrs = Buffer.alloc(32);
      setType(adrs, 2);
      setLayer(adrs, layer);
      setTree(adrs, tree);
      setWord(adrs, 5, height);
      setWord(adrs, 6, i / 2);
      next[i / 2] = randHash(level[i], level[i + 1], publicSeed, adrs);
    }
    levels.push(next);
    level = next;
  }
  return levels;
}

/*
 * Derived-data cache. Rebuilding a 2^h' tree per signature is the naive
 * RFC cost. Levels are deterministic derived data, so caching them can
 * waste memory but can never forge trust. Kept small and keyed by the
 * public root so two keys never share an entry.
 */
const LEVEL_CACHE_LIMIT = 8;
const levelCache = new Map();

function cachedLevels(state, layer, tree) {
  const key = `${state.rootHex}:${layer}:${tree}`;
  const hit = levelCache.get(key);
  if (hit) {
    levelCache.delete(key);
    levelCache.set(key, hit);
    return hit;
  }
  const levels = buildTreeLevels(
    Buffer.from(state.secretSeedHex, "hex"),
    Buffer.from(state.publicSeedHex, "hex"),
    layer,
    tree,
    state.hPrime,
  );
  levelCache.set(key, levels);
  if (levelCache.size > LEVEL_CACHE_LIMIT) {
    const oldest = levelCache.keys().next().value;
    levelCache.delete(oldest);
  }
  return levels;
}

/* ------------------------------------------------------------------ sets */

export function xmssmtAlgorithmName(h, d) {
  const key = `${h}/${d}`;
  return XMSSMT_ALGORITHMS[key] ? `XMSSMT-SHA2_${h}/${d}_256` : `XMSSMT-SHA2_${h}/${d}_256-custom`;
}

function validateParameters(h, d) {
  if (!Number.isInteger(h) || h < 2 || h > 60) {
    throw fail("MALFORMED_INPUT", "XMSS^MT total height h must be an integer in [2, 60]");
  }
  if (!Number.isInteger(d) || d < 1 || d > 12) {
    throw fail("MALFORMED_INPUT", "XMSS^MT layer count d must be an integer in [1, 12]");
  }
  if (h % d !== 0) throw fail("MALFORMED_INPUT", "XMSS^MT layer count d must divide h");
  const hPrime = h / d;
  if (hPrime > 20) throw fail("MALFORMED_INPUT", "XMSS^MT layer height h/d must be at most 20");
  return { h, d, hPrime };
}

const indexBytes = (h) => Math.ceil(h / 8);

export function xmssmtSignatureLength(h, d) {
  const { hPrime } = validateParameters(h, d);
  return indexBytes(h) + N + d * (LEN + hPrime) * N;
}

export function xmssmtPublicKeyLength() {
  return 4 + 2 * N;
}

const readIndex = (buf, length) => {
  let value = 0n;
  for (let i = 0; i < length; i++) value = (value << 8n) | BigInt(buf[i]);
  return value;
};

const writeIndex = (value, length) => {
  const out = Buffer.alloc(length);
  let remaining = BigInt(value);
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  if (remaining !== 0n) throw fail("MALFORMED_INPUT", "signature index does not fit its byte length");
  return out;
};

/* ------------------------------------------------------------------- keys */

function random32(randomBytesFn, label) {
  const produced = randomBytesFn(32);
  if (!(produced instanceof Uint8Array) || produced.length !== 32) {
    throw fail("MALFORMED_INPUT", `randomBytes for ${label} must return 32 bytes`);
  }
  return Buffer.from(produced);
}

/**
 * Generate an XMSS^MT key pair. Only the top-layer tree is computed, so
 * key generation costs one (h/d)-height tree.
 *
 * @param {object} [options]
 * @param {number} [options.h=20] total height
 * @param {number} [options.d=2] number of layers (must divide h)
 * @param {(n:number)=>Uint8Array} [options.randomBytes] injectable RNG
 * @param {{secretSeedHex?:string, skPrfHex?:string, publicSeedHex?:string}} [options.seeds]
 * @returns {{state: object, publicKey: object}}
 */
export function generateXmssmtKeyPair({ h = 20, d = 2, randomBytes: rng = nodeRandomBytes, seeds = {} } = {}) {
  const { hPrime } = validateParameters(h, d);
  const secretSeed = seeds.secretSeedHex !== undefined ? hex32(seeds.secretSeedHex, "secretSeedHex") : random32(rng, "secretSeed");
  const skPrf = seeds.skPrfHex !== undefined ? hex32(seeds.skPrfHex, "skPrfHex") : random32(rng, "skPrf");
  const publicSeed = seeds.publicSeedHex !== undefined ? hex32(seeds.publicSeedHex, "publicSeedHex") : random32(rng, "publicSeed");

  const topLayer = d - 1;
  const levels = buildTreeLevels(secretSeed, publicSeed, topLayer, 0, hPrime);
  const root = levels[hPrime][0];
  const oid = XMSSMT_ALGORITHMS[`${h}/${d}`]?.oid ?? CUSTOM_OID;

  const state = {
    v: 1,
    algorithm: xmssmtAlgorithmName(h, d),
    h,
    d,
    hPrime,
    oid,
    secretSeedHex: secretSeed.toString("hex"),
    skPrfHex: skPrf.toString("hex"),
    publicSeedHex: publicSeed.toString("hex"),
    rootHex: root.toString("hex"),
    idx: "0",
  };
  return { state, publicKey: xmssmtPublicKeyFromState(state) };
}

export function xmssmtPublicKeyFromState(state) {
  validateStateShape(state);
  return {
    v: 1,
    algorithm: state.algorithm,
    h: state.h,
    d: state.d,
    hPrime: state.hPrime,
    oid: state.oid ?? null,
    rootHex: state.rootHex,
    seedHex: state.publicSeedHex,
  };
}

const STATE_FIELDS = ["v", "algorithm", "h", "d", "hPrime", "oid", "secretSeedHex", "skPrfHex", "publicSeedHex", "rootHex", "idx"];

function validateStateShape(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    throw fail("MALFORMED_STATE", "XMSS^MT state must be an object");
  }
  if (state.v !== 1) throw fail("MALFORMED_STATE", "unsupported XMSS^MT state version");
  const { hPrime } = validateParameters(state.h, state.d);
  if (state.hPrime !== hPrime) throw fail("MALFORMED_STATE", "state hPrime does not match h/d");
  if (state.algorithm !== xmssmtAlgorithmName(state.h, state.d)) {
    throw fail("MALFORMED_STATE", "state algorithm does not match its parameters");
  }
  const expectedOid = XMSSMT_ALGORITHMS[`${state.h}/${state.d}`]?.oid ?? CUSTOM_OID;
  if ((state.oid ?? null) !== expectedOid) throw fail("MALFORMED_STATE", "state OID does not match its parameters");
  hex32(state.secretSeedHex, "state.secretSeedHex");
  hex32(state.skPrfHex, "state.skPrfHex");
  hex32(state.publicSeedHex, "state.publicSeedHex");
  hex32(state.rootHex, "state.rootHex");
  let idx;
  try {
    idx = BigInt(state.idx);
  } catch {
    throw fail("MALFORMED_STATE", "state index is not an integer");
  }
  if (idx < 0n || idx > 1n << BigInt(state.h)) throw fail("MALFORMED_STATE", "state index out of range");
  return state;
}

/* ------------------------------------------------------- state (de)coding */

function stateCore(state) {
  const core = {};
  for (const field of STATE_FIELDS) core[field] = state[field] ?? null;
  return core;
}

function stateMac(state) {
  const macKey = sha256(Buffer.from("COREGUARD-XMSSMT-STATE-v1", "utf8"), hexToBuffer(state.secretSeedHex, "secretSeedHex"));
  return createHmac("sha256", macKey).update(JSON.stringify(stateCore(state))).digest("hex");
}

export function serializeXmssmtState(state) {
  validateStateShape(state);
  return JSON.stringify({ ...stateCore(state), macHex: stateMac(state) });
}

export function parseXmssmtState(text) {
  let parsed;
  try {
    parsed = typeof text === "string" ? JSON.parse(text) : text;
  } catch {
    throw fail("MALFORMED_STATE", "XMSS^MT state is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw fail("MALFORMED_STATE", "XMSS^MT state must be an object");
  }
  const expected = new Set([...STATE_FIELDS, "macHex"]);
  const keys = Object.keys(parsed);
  if (keys.length !== expected.size || keys.some((key) => !expected.has(key))) {
    throw fail("MALFORMED_STATE", `XMSS^MT state must contain exactly: ${[...expected].join(", ")}`);
  }
  const { macHex, ...rest } = parsed;
  validateStateShape(rest);
  const expectedMac = Buffer.from(stateMac(rest), "hex");
  let givenMac;
  try {
    givenMac = hexToBuffer(macHex, "state.macHex");
  } catch {
    throw fail("MALFORMED_STATE", "state MAC is malformed");
  }
  if (givenMac.length !== expectedMac.length || !timingSafeEqual(givenMac, expectedMac)) {
    throw fail("STATE_INTEGRITY", "XMSS^MT state MAC mismatch (tampered or rolled-back state)");
  }
  return { ...rest };
}

/* ------------------------------------------------------------ state files */

function fsyncFileAndDir(path) {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function saveXmssmtStateFile(path, state) {
  const text = serializeXmssmtState(state);
  const tmpPath = `${path}.tmp-${process.pid}`;
  writeFileSync(tmpPath, `${text}\n`, { flag: "w", mode: 0o600 });
  fsyncFileAndDir(tmpPath);
  renameSync(tmpPath, path);
}

export function loadXmssmtStateFile(path) {
  return parseXmssmtState(readFileSync(path, "utf8"));
}

/** Create a fresh state file; refuses to overwrite an existing one. */
export function createXmssmtStateFile(path, options = {}) {
  if (statSync(path, { throwIfNoEntry: false })) {
    throw fail("STATE_EXISTS", `refusing to overwrite existing XMSS^MT state file: ${path}`);
  }
  const { state, publicKey } = generateXmssmtKeyPair(options);
  saveXmssmtStateFile(path, state);
  return { state, publicKey };
}

/* ------------------------------------------------------------ sign/verify */

function bufferFromMessage(message) {
  if (typeof message === "string") return Buffer.from(message, "utf8");
  if (message instanceof Uint8Array) return Buffer.from(message);
  throw fail("MALFORMED_INPUT", "message must be bytes or a string");
}

function authPath(levels, hPrime, leafIndex) {
  const auth = [];
  for (let j = 0; j < hPrime; j++) {
    const sibling = Math.floor(leafIndex / 2 ** j) ^ 1;
    auth.push(levels[j][sibling]);
  }
  return auth;
}

/**
 * Sign a message. MUTATES state.idx (burns the one-time key) before any
 * signature bytes are produced. Persist state before releasing the
 * signature, or use signWithXmssmtStateFile.
 */
export function xmssmtSign(state, message) {
  validateStateShape(state);
  const msg = bufferFromMessage(message);
  const idx = BigInt(state.idx);
  if (idx >= 1n << BigInt(state.h)) {
    throw fail("XMSSMT_STATE_EXHAUSTED", `XMSS^MT tree exhausted after 2^${state.h} signatures; rotate the key pair`);
  }

  state.idx = (idx + 1n).toString(); // burn first (RFC 8391, 4.2.4)

  const { h, d, hPrime } = state;
  const secretSeed = Buffer.from(state.secretSeedHex, "hex");
  const publicSeed = Buffer.from(state.publicSeedHex, "hex");
  const root = Buffer.from(state.rootHex, "hex");
  const r = prf(Buffer.from(state.skPrfHex, "hex"), toByte32Big(idx));
  const digest = hashHmsg(Buffer.concat([r, root, toByte32Big(idx)]), msg);

  const parts = [writeIndex(idx, indexBytes(h)), r];
  let value = digest;
  let idxTree = idx >> BigInt(hPrime);
  let idxLeaf = Number(idx & ((1n << BigInt(hPrime)) - 1n));
  const mask = (1n << BigInt(hPrime)) - 1n;

  for (let layer = 0; layer < d; layer++) {
    const levels = cachedLevels(state, layer, idxTree);
    const adrs = Buffer.alloc(32);
    setType(adrs, 0);
    setLayer(adrs, layer);
    setTree(adrs, idxTree);
    setWord(adrs, 4, idxLeaf);
    const sigOts = wotsSign(wotsSecretKey(treeSeedFor(secretSeed, layer, idxTree), idxLeaf), value, publicSeed, adrs);
    parts.push(...sigOts, ...authPath(levels, hPrime, idxLeaf));
    value = levels[hPrime][0]; // root of this tree, signed by the parent layer
    idxLeaf = Number(idxTree & mask);
    idxTree >>= BigInt(hPrime);
  }

  const signature = Buffer.concat(parts);
  return { signature, idx: idx.toString(), publicKey: xmssmtPublicKeyFromState(state) };
}

/**
 * Sign with a state file. The advanced state is persisted BEFORE the
 * signature is returned; a failed persist releases nothing.
 */
export function signWithXmssmtStateFile(path, message) {
  const state = loadXmssmtStateFile(path);
  const { signature, idx, publicKey } = xmssmtSign(state, message);
  try {
    saveXmssmtStateFile(path, state);
  } catch (e) {
    throw fail("STATE_PERSIST_FAILED", `state persist failed; signature withheld: ${e.message}`);
  }
  return { signature, idx, publicKey };
}

function validatePublicKey(pk) {
  if (!pk || typeof pk !== "object" || Array.isArray(pk)) throw fail("MALFORMED_INPUT", "XMSS^MT public key must be an object");
  if (pk.v !== 1) throw fail("MALFORMED_INPUT", "unsupported XMSS^MT public key version");
  const { hPrime } = validateParameters(pk.h, pk.d);
  if (pk.hPrime !== undefined && pk.hPrime !== hPrime) {
    throw fail("MALFORMED_INPUT", "public key hPrime does not match h/d");
  }
  if (pk.algorithm !== xmssmtAlgorithmName(pk.h, pk.d)) {
    throw fail("MALFORMED_INPUT", "public key algorithm does not match its parameters");
  }
  const expectedOid = XMSSMT_ALGORITHMS[`${pk.h}/${pk.d}`]?.oid ?? CUSTOM_OID;
  if ((pk.oid ?? null) !== expectedOid) throw fail("MALFORMED_INPUT", "public key OID does not match its parameters");
  hex32(pk.rootHex, "publicKey.rootHex");
  hex32(pk.seedHex, "publicKey.seedHex");
  return pk;
}

/** Compute one tree root from a reduced signature (RFC 8391 algorithm 13). */
function rootFromSignature(leafIndex, sigOts, auth, value, seed, layer, tree) {
  const adrs = Buffer.alloc(32);
  setType(adrs, 0);
  setLayer(adrs, layer);
  setTree(adrs, tree);
  setWord(adrs, 4, leafIndex);
  const pkOts = wotsPublicKeyFromSignature(sigOts, value, seed, adrs);

  setType(adrs, 1);
  setLayer(adrs, layer);
  setTree(adrs, tree);
  setWord(adrs, 4, leafIndex);
  let node = ltree(pkOts, seed, adrs);

  setType(adrs, 2);
  setLayer(adrs, layer);
  setTree(adrs, tree);
  let treeIndex = leafIndex;
  for (let k = 0; k < auth.length; k++) {
    setWord(adrs, 5, k);
    if (Math.floor(leafIndex / 2 ** k) % 2 === 0) {
      treeIndex = Math.floor(treeIndex / 2);
      setWord(adrs, 6, treeIndex);
      node = randHash(node, auth[k], seed, adrs);
    } else {
      treeIndex = Math.floor((treeIndex - 1) / 2);
      setWord(adrs, 6, treeIndex);
      node = randHash(auth[k], node, seed, adrs);
    }
  }
  return node;
}

/**
 * Verify an XMSS^MT signature. Returns false (never throws) on any
 * malformed input: a verifier must fail closed, not crash open.
 */
export function xmssmtVerify(publicKey, message, signature) {
  try {
    const pk = validatePublicKey(publicKey);
    const msg = bufferFromMessage(message);
    const sig = signature instanceof Uint8Array ? Buffer.from(signature) : null;
    if (!sig) return false;
    const { h, d, hPrime } = pk;
    if (sig.length !== xmssmtSignatureLength(h, d)) return false;

    const idxLen = indexBytes(h);
    const idx = readIndex(sig.subarray(0, idxLen), idxLen);
    if (idx >= 1n << BigInt(h)) return false;
    let offset = idxLen;
    const r = sig.subarray(offset, offset + N);
    offset += N;

    const root = Buffer.from(pk.rootHex, "hex");
    const seed = Buffer.from(pk.seedHex, "hex");
    const digest = hashHmsg(Buffer.concat([r, root, toByte32Big(idx)]), msg);

    let value = digest;
    let idxTree = idx >> BigInt(hPrime);
    let idxLeaf = Number(idx & ((1n << BigInt(hPrime)) - 1n));
    const mask = (1n << BigInt(hPrime)) - 1n;
    const reducedLength = (LEN + hPrime) * N;

    for (let layer = 0; layer < d; layer++) {
      if (offset + reducedLength > sig.length) return false;
      const sigOts = [];
      for (let i = 0; i < LEN; i++) {
        const start = offset + i * N;
        sigOts.push(sig.subarray(start, start + N));
      }
      offset += LEN * N;
      const auth = [];
      for (let j = 0; j < hPrime; j++) {
        const start = offset + j * N;
        auth.push(sig.subarray(start, start + N));
      }
      offset += hPrime * N;

      value = rootFromSignature(idxLeaf, sigOts, auth, value, seed, layer, idxTree);
      idxLeaf = Number(idxTree & mask);
      idxTree >>= BigInt(hPrime);
    }

    return offset === sig.length && value.length === root.length && timingSafeEqual(value, root);
  } catch {
    return false;
  }
}

/* ------------------------------------------------- public key byte format */

/** RFC 8391 format: OID (4 bytes BE) || root (32) || seed (32). */
export function encodeXmssmtPublicKey(publicKey) {
  const pk = validatePublicKey(publicKey);
  if (pk.oid === null) {
    throw fail("NO_OID", `no RFC 8391 OID exists for ${pk.algorithm}; use the object form`);
  }
  const oid = Buffer.alloc(4);
  oid.writeUInt32BE(pk.oid, 0);
  return Buffer.concat([oid, Buffer.from(pk.rootHex, "hex"), Buffer.from(pk.seedHex, "hex")]);
}

export function decodeXmssmtPublicKey(bytes) {
  const buf = bytes instanceof Uint8Array ? Buffer.from(bytes) : null;
  if (!buf || buf.length !== 4 + 2 * N) throw fail("MALFORMED_INPUT", "XMSS^MT public key must be 68 bytes");
  const oid = buf.readUInt32BE(0);
  const set = OID_BY_SET.get(oid);
  if (!set) throw fail("MALFORMED_INPUT", `unknown XMSS^MT OID ${oid}`);
  return validatePublicKey({
    v: 1,
    algorithm: xmssmtAlgorithmName(set.h, set.d),
    h: set.h,
    d: set.d,
    hPrime: set.h / set.d,
    oid,
    rootHex: buf.subarray(4, 4 + N).toString("hex"),
    seedHex: buf.subarray(4 + N).toString("hex"),
  });
}
