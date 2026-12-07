/**
 * XMSS-SHA2 (RFC 8391) — hash-based signatures, pure Node (node:crypto SHA-256).
 *
 * This is a post-quantum signature scheme: its security rests on SHA-256,
 * not on factoring/discrete-log problems, so Shor's algorithm does not
 * apply. It is STATEFUL: every WOTS+ one-time key must sign exactly one
 * message. Reusing an index destroys security, so this module
 *
 *   - burns the index in the state object BEFORE computing the signature,
 *   - offers signWithStateFile(), which persists the advanced state to disk
 *     BEFORE the signature is released to the caller (a failed persist
 *     returns no signature at all), and
 *   - refuses to sign once the tree is exhausted (2^h signatures).
 *
 * Parameter sets: the RFC 8391 REQUIRED sets XMSS-SHA2_10_256 (OID 1),
 * XMSS-SHA2_16_256 (OID 2) and XMSS-SHA2_20_256 (OID 3) carry the real IANA
 * OIDs. Other heights use the identical construction for small/fast tests
 * and are labelled non-standard; they have no OID and cannot be encoded as
 * an RFC public key.
 *
 * XMSS^MT (the multi-tree variant for 2^20+ signatures) is NOT implemented
 * here. The operational answer at this layer is key rotation: when a tree
 * is exhausted, generate a new key pair and publish the new public key.
 * Verification of old signatures needs only the old public key.
 *
 * Construction follows RFC 8391 sections 2.5-2.6 (addresses, base_w),
 * 3.1 (WOTS+), 4.1 (XMSS, treeHash, ltree) and 5.1 (SHA2 instantiations).
 */

import { createHash, createHmac, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";

const N = 32; // SHA-256 output, bytes
const W = 16; // Winternitz parameter (RFC 8391 sets all use w=16)
const LEN = 67; // LEN1 (64) + LEN2 (3) for n=32, w=16

const OID_BY_H = new Map([
  [10, 1],
  [16, 2],
  [20, 3],
]);
// Reserved word used in *our* byte encoding for non-standard heights. It is
// never emitted for a standard set, and decode refuses to invent an OID.
const CUSTOM_OID = 0xffffffff;

export class XmssError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "XmssError";
    this.code = code;
  }
}

const fail = (code, message) => new XmssError(code, message);

/* ------------------------------------------------------------------ hashes */

const sha256 = (...parts) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};

// RFC 8391 section 5.1: F/H/H_msg/PRF for SHA2-256, identifier = toByte(i, 32).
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

const toByte32 = (value) => {
  const out = Buffer.alloc(32);
  out.writeUInt32BE(value >>> 0, 28);
  return out;
};

const hexToBuffer = (hex, label) => {
  if (typeof hex !== "string" || !/^[0-9a-f]*$/.test(hex) || hex.length % 2 !== 0) {
    throw fail("MALFORMED_INPUT", `${label} must be even-length lowercase hex`);
  }
  return Buffer.from(hex, "hex");
};

const buffer32 = (value, label) => {
  const buf = value instanceof Uint8Array ? Buffer.from(value) : null;
  if (!buf || buf.length !== N) throw fail("MALFORMED_INPUT", `${label} must be ${N} bytes`);
  return buf;
};

const hex32 = (value, label) => {
  const buf = hexToBuffer(value, label);
  if (buf.length !== N) throw fail("MALFORMED_INPUT", `${label} must be ${N} bytes (64 hex chars)`);
  return buf;
};

/* ------------------------------------------------------------- ADRS (2.5) */

const setWord = (adrs, word, value) => adrs.writeUInt32BE(value >>> 0, word * 4);
const getWord = (adrs, word) => adrs.readUInt32BE(word * 4);

// Word layout: 0 layer | 1-2 tree | 3 type | 4 ots/ltree/pad | 5 chain/height
//              6 hash/index | 7 keyAndMask
const setType = (adrs, type) => {
  setWord(adrs, 3, type);
  for (let word = 4; word < 8; word++) setWord(adrs, word, 0);
};

/* ---------------------------------------------------------- base_w (2.6) */

function baseW(bytes, outLen) {
  const bitsPerDigit = Math.log2(W); // 4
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

/** Message digits for WOTS+ signing/verification (RFC 8391 algorithm 5/6). */
function wotsMessageDigits(message32) {
  const len1 = 64;
  const len2 = 3;
  const msg = baseW(message32, len1);
  let csum = 0;
  for (let i = 0; i < len1; i++) csum += W - 1 - msg[i];
  csum <<= 8 - ((len2 * Math.log2(W)) % 8); // << 4 for len2=3, w=16
  const len2Bytes = Math.ceil((len2 * Math.log2(W)) / 8); // 2
  const csumBytes = Buffer.alloc(len2Bytes);
  csumBytes.writeUInt16BE(csum, 0);
  return [...msg, ...baseW(csumBytes, len2)];
}

/* ------------------------------------------------------------ chain (3.1.2) */

function chain(input, start, steps, seed, adrs) {
  if (steps === 0) return Buffer.from(input);
  if (start + steps > W - 1) throw fail("MALFORMED_INPUT", "hash chain overruns w-1");
  let tmp = Buffer.from(input);
  for (let j = start; j < start + steps; j++) {
    setWord(adrs, 6, j); // hash address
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

/** WOTS+ secret key for one leaf, derived as in RFC 8391 3.1.7 + 4.1.11. */
function wotsSecretKey(secretSeed, otsIndex) {
  const otsSeed = prf(secretSeed, toByte32(otsIndex));
  const sk = new Array(LEN);
  for (let i = 0; i < LEN; i++) sk[i] = prf(otsSeed, toByte32(i));
  return sk;
}

function wotsGenPublicKey(sk, seed, adrs) {
  const pk = new Array(LEN);
  for (let i = 0; i < LEN; i++) {
    setWord(adrs, 5, i); // chain address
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
  setWord(adrs, 5, 0); // tree height
  while (length > 1) {
    const pairs = Math.floor(length / 2);
    for (let i = 0; i < pairs; i++) {
      setWord(adrs, 6, i); // tree index
      pk[i] = randHash(pk[2 * i], pk[2 * i + 1], seed, adrs);
    }
    if (length % 2 === 1) pk[pairs] = pk[length - 1];
    length = Math.ceil(length / 2);
    setWord(adrs, 5, getWord(adrs, 5) + 1);
  }
  return pk[0];
}

function leafNode(secretSeed, publicSeed, leafIndex) {
  const adrs = Buffer.alloc(32);
  setType(adrs, 0);
  setWord(adrs, 4, leafIndex);
  const pk = wotsGenPublicKey(wotsSecretKey(secretSeed, leafIndex), publicSeed, adrs);
  setType(adrs, 1);
  setWord(adrs, 4, leafIndex);
  return ltree(pk, publicSeed, adrs);
}

/* ---------------------------------------------------------------- treeHash */

function treeHash(secretSeed, publicSeed, startIndex, targetHeight) {
  if (startIndex % (1 << targetHeight) !== 0) {
    throw fail("MALFORMED_INPUT", "treeHash start index must be aligned");
  }
  const stack = []; // { node, height }
  let nodeHeight;
  for (let i = 0; i < 1 << targetHeight; i++) {
    const leafIndex = startIndex + i;
    let node = leafNode(secretSeed, publicSeed, leafIndex);
    nodeHeight = 0;
    const adrs = Buffer.alloc(32);
    setType(adrs, 2);
    setWord(adrs, 5, 0);
    let treeIndex = leafIndex;
    setWord(adrs, 6, treeIndex);
    while (stack.length && stack[stack.length - 1].height === nodeHeight) {
      treeIndex = Math.floor((treeIndex - 1) / 2);
      setWord(adrs, 6, treeIndex);
      node = randHash(stack.pop().node, node, publicSeed, adrs);
      nodeHeight += 1;
      setWord(adrs, 5, nodeHeight);
    }
    stack.push({ node, height: nodeHeight });
  }
  return stack.pop().node;
}

/** All levels of the tree; level 0 = leaves, level h = [root]. */
function buildTreeLevels(secretSeed, publicSeed, h) {
  const levels = [];
  let level = [];
  for (let i = 0; i < 1 << h; i++) level.push(leafNode(secretSeed, publicSeed, i));
  levels.push(level);
  for (let height = 0; height < h; height++) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const adrs = Buffer.alloc(32);
      setType(adrs, 2);
      setWord(adrs, 5, height);
      setWord(adrs, 6, Math.floor(i / 2));
      next.push(randHash(level[i], level[i + 1], publicSeed, adrs));
    }
    levels.push(next);
    level = next;
  }
  return levels;
}

/* ------------------------------------------------------------------- keys */

export const XMSS_ALGORITHMS = Object.freeze({
  10: "XMSS-SHA2_10_256",
  16: "XMSS-SHA2_16_256",
  20: "XMSS-SHA2_20_256",
});

export function xmssAlgorithmName(h) {
  return XMSS_ALGORITHMS[h] || `XMSS-SHA2_${h}_256-custom`;
}

function validateHeight(h) {
  if (!Number.isInteger(h) || h < 1 || h > 20) {
    throw fail("MALFORMED_INPUT", "XMSS tree height h must be an integer in [1, 20]");
  }
  return h;
}

function random32(randomBytesFn, label) {
  const produced = randomBytesFn(32);
  if (!(produced instanceof Uint8Array) || produced.length !== 32) {
    throw fail("MALFORMED_INPUT", `randomBytes for ${label} must return 32 bytes`);
  }
  return Buffer.from(produced);
}

/**
 * Generate an XMSS key pair.
 *
 * @param {object} [options]
 * @param {number} [options.h=10] tree height; 10/16/20 are the RFC 8391
 *   REQUIRED sets. h=20 key generation computes 2^20 leaves and is
 *   operationally impractical in this layer — rotate a smaller tree, or
 *   add XMSS^MT before claiming 2^20 signatures from one key.
 * @param {(n:number)=>Uint8Array} [options.randomBytes] injectable RNG.
 * @param {{secretSeedHex?:string, skPrfHex?:string, publicSeedHex?:string}} [options.seeds]
 *   deterministic seeds (tests/vectors only; production uses the RNG).
 * @returns {{state: object, publicKey: object}}
 */
export function generateXmssKeyPair({ h = 10, randomBytes: rng = nodeRandomBytes, seeds = {} } = {}) {
  validateHeight(h);
  const secretSeed = seeds.secretSeedHex !== undefined ? hex32(seeds.secretSeedHex, "secretSeedHex") : random32(rng, "secretSeed");
  const skPrf = seeds.skPrfHex !== undefined ? hex32(seeds.skPrfHex, "skPrfHex") : random32(rng, "skPrf");
  const publicSeed = seeds.publicSeedHex !== undefined ? hex32(seeds.publicSeedHex, "publicSeedHex") : random32(rng, "publicSeed");

  const levels = buildTreeLevels(secretSeed, publicSeed, h);
  const root = levels[h][0];
  const oid = OID_BY_H.get(h) ?? null;

  const state = {
    v: 1,
    algorithm: xmssAlgorithmName(h),
    h,
    oid,
    secretSeedHex: secretSeed.toString("hex"),
    skPrfHex: skPrf.toString("hex"),
    publicSeedHex: publicSeed.toString("hex"),
    rootHex: root.toString("hex"),
    idx: 0,
  };
  Object.defineProperty(state, "_treeLevels", { value: levels, enumerable: false, writable: true });

  return { state, publicKey: xmssPublicKeyFromState(state) };
}

export function xmssPublicKeyFromState(state) {
  validateStateShape(state);
  return {
    v: 1,
    algorithm: state.algorithm,
    h: state.h,
    oid: state.oid ?? null,
    rootHex: state.rootHex,
    seedHex: state.publicSeedHex,
  };
}

const STATE_FIELDS = ["v", "algorithm", "h", "oid", "secretSeedHex", "skPrfHex", "publicSeedHex", "rootHex", "idx"];

function validateStateShape(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) {
    throw fail("MALFORMED_STATE", "XMSS state must be an object");
  }
  if (state.v !== 1) throw fail("MALFORMED_STATE", "unsupported XMSS state version");
  validateHeight(state.h);
  if (state.algorithm !== xmssAlgorithmName(state.h)) {
    throw fail("MALFORMED_STATE", "state algorithm does not match its tree height");
  }
  const expectedOid = OID_BY_H.get(state.h) ?? null;
  if ((state.oid ?? null) !== expectedOid) throw fail("MALFORMED_STATE", "state OID does not match its tree height");
  hex32(state.secretSeedHex, "state.secretSeedHex");
  hex32(state.skPrfHex, "state.skPrfHex");
  hex32(state.publicSeedHex, "state.publicSeedHex");
  hex32(state.rootHex, "state.rootHex");
  if (!Number.isSafeInteger(state.idx) || state.idx < 0 || state.idx > 1 << state.h) {
    throw fail("MALFORMED_STATE", "state index out of range");
  }
  return state;
}

/* ------------------------------------------------------- state (de)coding */

function stateCore(state) {
  const core = {};
  for (const field of STATE_FIELDS) core[field] = state[field] ?? null;
  return core;
}

function stateMac(state) {
  const macKey = sha256(Buffer.from("COREGUARD-XMSS-STATE-v1", "utf8"), hexToBuffer(state.secretSeedHex, "secretSeedHex"));
  return createHmac("sha256", macKey).update(JSON.stringify(stateCore(state))).digest("hex");
}

export function serializeXmssState(state) {
  validateStateShape(state);
  return JSON.stringify({ ...stateCore(state), macHex: stateMac(state) });
}

export function parseXmssState(text) {
  let parsed;
  try {
    parsed = typeof text === "string" ? JSON.parse(text) : text;
  } catch {
    throw fail("MALFORMED_STATE", "XMSS state is not valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw fail("MALFORMED_STATE", "XMSS state must be an object");
  }
  const expected = new Set([...STATE_FIELDS, "macHex"]);
  const keys = Object.keys(parsed);
  if (keys.length !== expected.size || keys.some((key) => !expected.has(key))) {
    throw fail("MALFORMED_STATE", `XMSS state must contain exactly: ${[...expected].join(", ")}`);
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
    throw fail("STATE_INTEGRITY", "XMSS state MAC mismatch (tampered or rolled-back state)");
  }
  return { ...rest };
}

/* ------------------------------------------------------------ state files */

function fsyncFileAndDir(path) {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function saveXmssStateFile(path, state) {
  const text = serializeXmssState(state);
  const tmpPath = `${path}.tmp-${process.pid}`;
  writeFileSync(tmpPath, `${text}\n`, { flag: "w", mode: 0o600 });
  fsyncFileAndDir(tmpPath);
  renameSync(tmpPath, path);
}

export function loadXmssStateFile(path) {
  return parseXmssState(readFileSync(path, "utf8"));
}

/* ---------------------------------------------- tree cache (derived data)
 *
 * Rebuilding all 2^h leaves per signature is the naive RFC 8391 buildAuth
 * cost. The levels are deterministic derived data, so the state-file signer
 * caches them next to the state file, authenticated with a secret-derived
 * MAC and cross-checked against the state root. A missing/corrupt cache is
 * simply rebuilt from the secrets — it can waste time, never forge trust.
 */

const TREE_CACHE_MAX_H = 12;

function treeCacheMac(state, levelsHex) {
  const macKey = sha256(Buffer.from("COREGUARD-XMSS-TREE-CACHE-v1", "utf8"), Buffer.from(state.secretSeedHex, "hex"));
  return createHmac("sha256", macKey).update(JSON.stringify({ h: state.h, rootHex: state.rootHex, levelsHex })).digest("hex");
}

function loadTreeCache(state, cachePath) {
  try {
    const parsed = JSON.parse(readFileSync(cachePath, "utf8"));
    if (!parsed || parsed.v !== 1 || parsed.h !== state.h || parsed.rootHex !== state.rootHex) return null;
    if (!Array.isArray(parsed.levelsHex) || parsed.levelsHex.length !== state.h + 1) return null;
    const expectedMac = treeCacheMac(state, parsed.levelsHex);
    const given = Buffer.from(String(parsed.macHex ?? ""), "hex");
    const expected = Buffer.from(expectedMac, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    const levels = parsed.levelsHex.map((levelHex, height) => {
      if (!Array.isArray(levelHex) || levelHex.length !== 1 << (state.h - height)) throw new Error("bad level");
      return levelHex.map((nodeHex) => hex32(nodeHex, "cache node"));
    });
    if (levels[state.h][0].toString("hex") !== state.rootHex) return null;
    return levels;
  } catch {
    return null;
  }
}

function saveTreeCache(state, cachePath, levels) {
  if (state.h > TREE_CACHE_MAX_H) return;
  const levelsHex = levels.map((level) => level.map((node) => node.toString("hex")));
  const payload = { v: 1, h: state.h, rootHex: state.rootHex, levelsHex, macHex: treeCacheMac(state, levelsHex) };
  const tmpPath = `${cachePath}.tmp-${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(payload)}\n`, { flag: "w", mode: 0o600 });
  fsyncFileAndDir(tmpPath);
  renameSync(tmpPath, cachePath);
}

function attachTreeLevels(state, levels) {
  Object.defineProperty(state, "_treeLevels", { value: levels, enumerable: false, writable: true, configurable: true });
}

/** Create a fresh state file; refuses to overwrite an existing one. */
export function createXmssStateFile(path, options = {}) {
  if (statSync(path, { throwIfNoEntry: false })) {
    throw fail("STATE_EXISTS", `refusing to overwrite existing XMSS state file: ${path}`);
  }
  const { state, publicKey } = generateXmssKeyPair(options);
  saveXmssStateFile(path, state);
  try { saveTreeCache(state, `${path}.tree-cache.json`, state._treeLevels); } catch { /* derived data; rebuilt on demand */ }
  return { state, publicKey };
}

/**
 * Sign with a state file. The advanced state (next index) is persisted
 * BEFORE the signature is returned; if persistence fails, no signature is
 * released. The index is burned either way — fail closed, never reused.
 */
export function signWithXmssStateFile(path, message, { treeCachePath = `${path}.tree-cache.json` } = {}) {
  const state = loadXmssStateFile(path);
  if (state.h <= TREE_CACHE_MAX_H) {
    const cached = loadTreeCache(state, treeCachePath);
    if (cached) attachTreeLevels(state, cached);
  }
  const { signature, idx } = xmssSign(state, message);
  try {
    saveXmssStateFile(path, state);
  } catch (e) {
    throw fail("STATE_PERSIST_FAILED", `state persist failed; signature withheld: ${e.message}`);
  }
  try { saveTreeCache(state, treeCachePath, state._treeLevels); } catch { /* derived data; rebuilt on demand */ }
  return { signature, idx, publicKey: xmssPublicKeyFromState(state) };
}

/* ------------------------------------------------------------ sign/verify */

function buildAuthPath(secretSeed, publicSeed, h, idxSig, treeLevels) {
  const auth = [];
  for (let j = 0; j < h; j++) {
    const sibling = Math.floor(idxSig / 2 ** j) ^ 1;
    if (treeLevels) {
      auth.push(treeLevels[j][sibling]);
    } else {
      auth.push(treeHash(secretSeed, publicSeed, sibling * 2 ** j, j));
    }
  }
  return auth;
}

/**
 * Sign a message. MUTATES state.idx (burns the one-time key) before any
 * signature bytes are produced — callers using the in-memory API must
 * persist serializeXmssState(state) before releasing the signature, or use
 * signWithXmssStateFile which does it for them.
 *
 * @param {object} state XMSS state (see generateXmssKeyPair)
 * @param {Uint8Array} message
 * @returns {{signature: Buffer, idx: number}}
 */
export function xmssSign(state, message) {
  validateStateShape(state);
  const msg = bufferFromMessage(message);
  if (state.idx >= 1 << state.h) {
    throw fail("XMSS_STATE_EXHAUSTED", `XMSS tree exhausted after ${1 << state.h} signatures; rotate the key pair`);
  }

  const idxSig = state.idx;
  state.idx += 1; // burn first: MUST NOT output a signature before the update (RFC 8391, 4.1.9)

  const secretSeed = Buffer.from(state.secretSeedHex, "hex");
  const publicSeed = Buffer.from(state.publicSeedHex, "hex");
  const root = Buffer.from(state.rootHex, "hex");
  const r = prf(Buffer.from(state.skPrfHex, "hex"), toByte32(idxSig));
  const messageDigest = hashHmsg(Buffer.concat([r, root, toByte32(idxSig)]), msg);

  if (!state._treeLevels) {
    Object.defineProperty(state, "_treeLevels", { value: buildTreeLevels(secretSeed, publicSeed, state.h), enumerable: false, writable: true });
  }
  const auth = buildAuthPath(secretSeed, publicSeed, state.h, idxSig, state._treeLevels);

  const adrs = Buffer.alloc(32);
  setType(adrs, 0);
  setWord(adrs, 4, idxSig);
  const sigOts = wotsSign(wotsSecretKey(secretSeed, idxSig), messageDigest, publicSeed, adrs);

  const idxBytes = Buffer.alloc(4);
  idxBytes.writeUInt32BE(idxSig, 0);
  const signature = Buffer.concat([idxBytes, r, ...sigOts, ...auth]);
  return { signature, idx: idxSig };
}

function bufferFromMessage(message) {
  if (typeof message === "string") return Buffer.from(message, "utf8");
  if (message instanceof Uint8Array) return Buffer.from(message);
  throw fail("MALFORMED_INPUT", "message must be bytes or a string");
}

function validatePublicKey(pk) {
  if (!pk || typeof pk !== "object" || Array.isArray(pk)) throw fail("MALFORMED_INPUT", "XMSS public key must be an object");
  if (pk.v !== 1) throw fail("MALFORMED_INPUT", "unsupported XMSS public key version");
  validateHeight(pk.h);
  if (pk.algorithm !== xmssAlgorithmName(pk.h)) throw fail("MALFORMED_INPUT", "public key algorithm does not match its height");
  const expectedOid = OID_BY_H.get(pk.h) ?? null;
  if ((pk.oid ?? null) !== expectedOid) throw fail("MALFORMED_INPUT", "public key OID does not match its height");
  hex32(pk.rootHex, "publicKey.rootHex");
  hex32(pk.seedHex, "publicKey.seedHex");
  return pk;
}

/**
 * Verify an XMSS signature. Returns false (never throws) on any malformed
 * input: a verifier must fail closed, not crash open.
 */
export function xmssVerify(publicKey, message, signature) {
  try {
    const pk = validatePublicKey(publicKey);
    const msg = bufferFromMessage(message);
    const sig = signature instanceof Uint8Array ? Buffer.from(signature) : null;
    if (!sig) return false;
    const { h } = pk;
    const expectedLength = 4 + N + LEN * N + h * N;
    if (sig.length !== expectedLength) return false;

    const idxSig = sig.readUInt32BE(0);
    if (idxSig >= 1 << h) return false;
    const r = sig.subarray(4, 4 + N);
    const sigOts = [];
    for (let i = 0; i < LEN; i++) sigOts.push(sig.subarray(4 + N + i * N, 4 + N + (i + 1) * N));
    const auth = [];
    for (let j = 0; j < h; j++) {
      const start = 4 + N + LEN * N + j * N;
      auth.push(sig.subarray(start, start + N));
    }

    const root = Buffer.from(pk.rootHex, "hex");
    const seed = Buffer.from(pk.seedHex, "hex");
    const messageDigest = hashHmsg(Buffer.concat([r, root, toByte32(idxSig)]), msg);

    const adrs = Buffer.alloc(32);
    setType(adrs, 0);
    setWord(adrs, 4, idxSig);
    const pkOts = wotsPublicKeyFromSignature(sigOts, messageDigest, seed, adrs);
    setType(adrs, 1);
    setWord(adrs, 4, idxSig);
    let node = ltree(pkOts, seed, adrs);

    setType(adrs, 2);
    let treeIndex = idxSig;
    for (let k = 0; k < h; k++) {
      setWord(adrs, 5, k); // height
      if (Math.floor(idxSig / 2 ** k) % 2 === 0) {
        treeIndex = Math.floor(treeIndex / 2);
        setWord(adrs, 6, treeIndex);
        node = randHash(node, auth[k], seed, adrs);
      } else {
        treeIndex = Math.floor((treeIndex - 1) / 2);
        setWord(adrs, 6, treeIndex);
        node = randHash(auth[k], node, seed, adrs);
      }
    }
    return node.length === root.length && timingSafeEqual(node, root);
  } catch {
    return false;
  }
}

export function xmssSignatureLength(h) {
  validateHeight(h);
  return 4 + N + LEN * N + h * N;
}

/* ------------------------------------------------- public key byte format */

/** RFC 8391 format: OID (4 bytes BE) || root (32) || seed (32). Standard sets only. */
export function encodeXmssPublicKey(publicKey) {
  const pk = validatePublicKey(publicKey);
  if (pk.oid === null) {
    throw fail("NO_OID", `no RFC 8391 OID exists for ${pk.algorithm}; use the object form`);
  }
  const oid = Buffer.alloc(4);
  oid.writeUInt32BE(pk.oid, 0);
  return Buffer.concat([oid, Buffer.from(pk.rootHex, "hex"), Buffer.from(pk.seedHex, "hex")]);
}

const H_BY_OID = new Map([...OID_BY_H.entries()].map(([h, oid]) => [oid, h]));

export function decodeXmssPublicKey(bytes) {
  const buf = bytes instanceof Uint8Array ? Buffer.from(bytes) : null;
  if (!buf || buf.length !== 4 + 2 * N) throw fail("MALFORMED_INPUT", "XMSS public key must be 68 bytes");
  const oid = buf.readUInt32BE(0);
  if (oid === CUSTOM_OID) throw fail("MALFORMED_INPUT", "custom-OID public keys have no byte form; use the object form");
  const h = H_BY_OID.get(oid);
  if (!h) throw fail("MALFORMED_INPUT", `unknown XMSS OID ${oid}`);
  return validatePublicKey({
    v: 1,
    algorithm: xmssAlgorithmName(h),
    h,
    oid,
    rootHex: buf.subarray(4, 4 + N).toString("hex"),
    seedHex: buf.subarray(4 + N).toString("hex"),
  });
}
