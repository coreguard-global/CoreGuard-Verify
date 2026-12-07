/**
 * SLH-DSA (FIPS 205) — stateless hash-based signatures, pure JS.
 *
 * The third post-quantum signature family in the engine, and the
 * conservative one: security rests only on hash-function preimage
 * resistance (SHA-2 or SHAKE), not on lattice assumptions. Stateless
 * (no one-time-key counter to desynchronize, unlike XMSS) at the cost of
 * large signatures (7,856 B for SHA2-128s) and slower signing.
 *
 * Scope: all twelve FIPS 205 parameter sets (SHA2 and SHAKE ×
 * 128/192/256 × s/f), defaulting to SLH-DSA-SHA2-128s (category 1,
 * smallest signatures). Construction follows FIPS 205: ADRS-tweakable
 * hash functions (compressed ADRS for SHA2, full ADRS for SHAKE),
 * WOTS+ with PRF-derived chain secrets, FORS few-time leaves, the
 * hypertree of XMSS trees, Hmsg/PRFmsg constructions (MGF1-based for
 * SHA2), and the pure external framing (0x00 || |ctx| || ctx || M).
 *
 * Validated against NIST ACVP vectors (fixtures in test/):
 * deterministic key generation from (skSeed, skPrf, pkSeed) for every
 * set, deterministic internal signing and verification of valid and
 * modified signatures/messages for SHA2/SHAKE-128s. Signing in pure JS
 * takes seconds for the -s sets (auth-path subtree roots are recomputed
 * on demand); the -f sets are much faster. Key generation only builds
 * the top hypertree tree, so it is cheap.
 *
 * Honest limits: test-vector validated, not audited, not a
 * FIPS-validated module; no side-channel hardening (JS JIT/GC). The
 * pre-hash external interface is exposed only through the internal
 * message input — callers needing hash_slh_sign must frame PH(M)
 * themselves per FIPS 205 §10 (documented in docs/POST-QUANTUM.md).
 */

import { createHash, createHmac, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";

export class SlhDsaError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "SlhDsaError";
    this.code = code;
  }
}
const fail = (code, message) => new SlhDsaError(code, message);

/* ------------------------------------------------------------ parameter sets */

const SETS = {
  "SLH-DSA-SHA2-128s": { family: "SHA2", n: 16, h: 63, d: 7, a: 12, k: 14 },
  "SLH-DSA-SHA2-128f": { family: "SHA2", n: 16, h: 66, d: 22, a: 6, k: 33 },
  "SLH-DSA-SHA2-192s": { family: "SHA2", n: 24, h: 63, d: 7, a: 14, k: 17 },
  "SLH-DSA-SHA2-192f": { family: "SHA2", n: 24, h: 66, d: 22, a: 8, k: 33 },
  "SLH-DSA-SHA2-256s": { family: "SHA2", n: 32, h: 64, d: 8, a: 14, k: 22 },
  "SLH-DSA-SHA2-256f": { family: "SHA2", n: 32, h: 68, d: 17, a: 9, k: 35 },
  "SLH-DSA-SHAKE-128s": { family: "SHAKE", n: 16, h: 63, d: 7, a: 12, k: 14 },
  "SLH-DSA-SHAKE-128f": { family: "SHAKE", n: 16, h: 66, d: 22, a: 6, k: 33 },
  "SLH-DSA-SHAKE-192s": { family: "SHAKE", n: 24, h: 63, d: 7, a: 14, k: 17 },
  "SLH-DSA-SHAKE-192f": { family: "SHAKE", n: 24, h: 66, d: 22, a: 8, k: 33 },
  "SLH-DSA-SHAKE-256s": { family: "SHAKE", n: 32, h: 64, d: 8, a: 14, k: 22 },
  "SLH-DSA-SHAKE-256f": { family: "SHAKE", n: 32, h: 68, d: 17, a: 9, k: 35 },
};

export const SLHDSA_PARAMETER_SETS = Object.freeze(Object.keys(SETS));

function paramsFor(parameterSet) {
  const base = SETS[parameterSet];
  if (!base) throw fail("MALFORMED_INPUT", `unknown SLH-DSA parameter set: ${parameterSet}`);
  const hp = base.h / base.d;
  const w = 16;
  const ell1 = (8 * base.n) / 4;
  const mc = ell1 * (w - 1);
  let ell2 = 1;
  for (let p = 16; p <= mc; p *= 16) ell2 += 1;
  return {
    ...base,
    name: parameterSet,
    hp,
    w,
    ell1,
    ell2,
    ell: ell1 + ell2,
    forsMsgBytes: Math.ceil((base.k * base.a) / 8),
    treeBits: hp * (base.d - 1),
  };
}

export function slhdsaSizes(parameterSet) {
  const p = paramsFor(parameterSet);
  return Object.freeze({
    parameterSet,
    publicKeyLength: 2 * p.n,
    secretKeyLength: 4 * p.n,
    signatureLength: p.n + p.k * (1 + p.a) * p.n + p.d * (p.ell + p.hp) * p.n,
  });
}

/* ------------------------------------------------------------------ inputs */

function toBuffer(value, label) {
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && /^[0-9a-fA-F]*$/.test(value) && value.length % 2 === 0) return Buffer.from(value, "hex");
  throw fail("MALFORMED_INPUT", `${label} must be bytes or even-length hex`);
}
function toBufferN(value, label, n) {
  const buf = toBuffer(value, label);
  if (buf.length !== n) throw fail("MALFORMED_INPUT", `${label} must be exactly ${n} bytes`);
  return buf;
}
function randomN(rng, n, label) {
  const produced = rng(n);
  if (!(produced instanceof Uint8Array) || produced.length !== n) throw fail("MALFORMED_INPUT", `randomBytes for ${label} must return ${n} bytes`);
  return Buffer.from(produced);
}
const utf8OrBytes = (value, label) => {
  if (typeof value === "string") return Buffer.from(value, "utf8");
  if (value instanceof Uint8Array) return Buffer.from(value);
  throw fail("MALFORMED_INPUT", `${label} must be bytes or a string`);
};

/* -------------------------------------------------------------------- ADRS */

const ADRS_TYPE = Object.freeze({ WOTS_HASH: 0, WOTS_PK: 1, TREE: 2, FORS_TREE: 3, FORS_ROOTS: 4, WOTS_PRF: 5, FORS_PRF: 6 });

function makeAdrs({ layer = 0, tree = 0n, type = 0, kp = 0, a = 0, b = 0 } = {}) {
  const ad = Buffer.alloc(32);
  ad.writeUInt32BE(layer >>> 0, 0);
  // tree: 12-byte big-endian (values < 2^64 occupy the last 8 bytes)
  let t = BigInt(tree);
  for (let i = 15; i >= 4 && t > 0n; i--) {
    ad[i] = Number(t & 255n);
    t >>= 8n;
  }
  ad.writeUInt32BE(type >>> 0, 16);
  ad.writeUInt32BE(kp >>> 0, 20);
  ad.writeUInt32BE(a >>> 0, 24);
  ad.writeUInt32BE(b >>> 0, 28);
  return ad;
}

function compressAdrs(ad) {
  return Buffer.concat([ad.subarray(3, 4), ad.subarray(8, 16), ad.subarray(19, 20), ad.subarray(20, 32)]);
}

/* ---------------------------------------------------------- hash functions */

function sha2Hash(algo, parts) {
  const h = createHash(algo);
  for (const part of parts) h.update(part);
  return h.digest();
}
const shake256 = (input, outLen) => createHash("shake256", { outputLength: outLen }).update(input).digest();

function makeHashContext(pkSeed, params) {
  const n = params.n;
  const isShake = params.family === "SHAKE";
  const adrsBytes = (adrs) => (isShake ? adrs : compressAdrs(adrs));

  // Precomputed PK.seed || 0-pad prefixes (one SHA-256/SHA-512 block).
  const prefix256 = isShake ? null : Buffer.concat([pkSeed, Buffer.alloc(64 - n)]);
  const prefix512 = isShake ? null : Buffer.concat([pkSeed, Buffer.alloc(128 - n)]);

  // thash(input): F-style single-block and multi-block T/H share this with
  // the SHA2 split: >1 block inputs (and n>=24) use SHA-512, else SHA-256.
  function thash(adrs, input) {
    if (isShake) {
      return shake256(Buffer.concat([pkSeed, adrs, input]), n);
    }
    const use512 = n >= 24 && input.length > n;
    const algo = use512 ? "sha512" : "sha256";
    const out = sha2Hash(algo, [use512 ? prefix512 : prefix256, compressAdrs(adrs), input]);
    return out.subarray(0, n);
  }
  function prf(adrs, skSeed) {
    if (isShake) {
      return shake256(Buffer.concat([pkSeed, adrs, skSeed]), n);
    }
    const out = sha2Hash("sha256", [prefix256, compressAdrs(adrs), skSeed]);
    return out.subarray(0, n);
  }
  return { thash, prf };
}

function prfMsg(skPrf, optRand, messagePrime, params) {
  const n = params.n;
  if (params.family === "SHAKE") {
    return shake256(Buffer.concat([skPrf, optRand, messagePrime]), n);
  }
  const algo = n >= 24 ? "sha512" : "sha256";
  return createHmac(algo, skPrf).update(optRand).update(messagePrime).digest().subarray(0, n);
}

function mgf1(algo, seed, outLen) {
  const parts = [];
  let produced = 0;
  for (let counter = 0; produced < outLen; counter++) {
    const counterBytes = Buffer.alloc(4);
    counterBytes.writeUInt32BE(counter >>> 0, 0);
    const block = sha2Hash(algo, [seed, counterBytes]);
    parts.push(block);
    produced += block.length;
  }
  return Buffer.concat(parts).subarray(0, outLen);
}

function hashMessage(R, pk, messagePrime, params) {
  const n = params.n;
  const digestBytes = params.forsMsgBytes + Math.ceil(params.treeBits / 8) + Math.ceil(params.hp / 8);
  let digest;
  if (params.family === "SHAKE") {
    digest = shake256(Buffer.concat([R, pk, messagePrime]), digestBytes);
  } else {
    const algo = n >= 24 ? "sha512" : "sha256";
    const seedHash = sha2Hash(algo, [R, pk, messagePrime]);
    const mgfSeed = Buffer.concat([R, pk.subarray(0, n), seedHash]);
    digest = mgf1(algo, mgfSeed, digestBytes);
  }
  const forsBytes = digest.subarray(0, params.forsMsgBytes);
  let tree = 0n;
  const treeBytesLen = Math.ceil(params.treeBits / 8);
  if (params.d > 1) {
    for (const byte of digest.subarray(params.forsMsgBytes, params.forsMsgBytes + treeBytesLen)) {
      tree = (tree << 8n) | BigInt(byte);
    }
    if (params.treeBits < 64) tree &= (1n << BigInt(params.treeBits)) - 1n;
  }
  const leafBytesLen = Math.ceil(params.hp / 8);
  let leafIdx = 0;
  for (const byte of digest.subarray(params.forsMsgBytes + treeBytesLen)) {
    leafIdx = leafIdx * 256 + byte;
  }
  leafIdx &= (1 << params.hp) - 1;
  return { forsBytes, tree, leafIdx };
}

/* --------------------------------------------------------------------- WOTS */

function wotsChainLengths(message, params) {
  const lengths = new Array(params.ell);
  for (let i = 0; i < params.ell1; i++) {
    const byte = message[i >> 1];
    lengths[i] = i % 2 === 0 ? byte >> 4 : byte & 0x0f;
  }
  let csum = 0;
  for (let i = 0; i < params.ell1; i++) csum += params.w - 1 - lengths[i];
  const shift = 8 - ((params.ell2 * 4) % 8);
  csum <<= shift;
  const csumBytesLen = Math.ceil((params.ell2 * 4) / 8);
  const csumBytes = Buffer.alloc(csumBytesLen);
  csumBytes.writeUIntBE(csum, 0, csumBytesLen);
  for (let i = 0; i < params.ell2; i++) {
    const byte = csumBytes[i >> 1];
    lengths[params.ell1 + i] = i % 2 === 0 ? byte >> 4 : byte & 0x0f;
  }
  return lengths;
}

function wotsBaseAdrs(base, type, chain, hash) {
  return makeAdrs({ layer: base.layer, tree: base.tree, type, kp: base.kp, a: chain, b: hash });
}

function wotsChain(x, start, steps, ctx, base, chainIdx) {
  let value = Buffer.from(x);
  for (let j = start; j < start + steps; j++) {
    value = ctx.thash(wotsBaseAdrs(base, ADRS_TYPE.WOTS_HASH, chainIdx, j), value);
  }
  return value;
}

function wotsSecretElement(skSeed, ctx, base, chainIdx) {
  return ctx.prf(wotsBaseAdrs(base, ADRS_TYPE.WOTS_PRF, chainIdx, 0), skSeed);
}

function wotsPkFromSig(sigChunks, message, ctx, base, params) {
  const lengths = wotsChainLengths(message, params);
  const parts = [];
  for (let i = 0; i < params.ell; i++) {
    parts.push(wotsChain(sigChunks[i], lengths[i], params.w - 1 - lengths[i], ctx, base, i));
  }
  // Raw endpoints (ell*n bytes); the caller compresses with T_ell (WOTS_PK).
  return Buffer.concat(parts);
}

function wotsPkCompressed(skSeed, ctx, base, params) {
  const parts = [];
  for (let i = 0; i < params.ell; i++) {
    const secret = wotsSecretElement(skSeed, ctx, base, i);
    parts.push(wotsChain(secret, 0, params.w - 1, ctx, base, i));
  }
  return ctx.thash(wotsBaseAdrs(base, ADRS_TYPE.WOTS_PK, 0, 0), Buffer.concat(parts));
}

function wotsSign(skSeed, message, ctx, base, params) {
  const lengths = wotsChainLengths(message, params);
  const parts = [];
  for (let i = 0; i < params.ell; i++) {
    const secret = wotsSecretElement(skSeed, ctx, base, i);
    parts.push(wotsChain(secret, 0, lengths[i], ctx, base, i));
  }
  return Buffer.concat(parts);
}

/* -------------------------------------------------------- tree node helpers */

function treeNodeHash(ctx, adrsBase, height, index, left, right) {
  const adrs = makeAdrs({ layer: adrsBase.layer, tree: adrsBase.tree, type: ADRS_TYPE.TREE, kp: 0, a: height, b: index });
  return ctx.thash(adrs, Buffer.concat([left, right]));
}

function xmssLeafNode(skSeed, ctx, base, params) {
  return wotsPkCompressed(skSeed, ctx, base, params);
}

function xmssSubtreeRoot(skSeed, ctx, base, height, nodeIdx, params) {
  if (height === 0) {
    return xmssLeafNode(skSeed, ctx, { layer: base.layer, tree: base.tree, kp: nodeIdx }, params);
  }
  const left = xmssSubtreeRoot(skSeed, ctx, base, height - 1, nodeIdx * 2, params);
  const right = xmssSubtreeRoot(skSeed, ctx, base, height - 1, nodeIdx * 2 + 1, params);
  return treeNodeHash(ctx, base, height, nodeIdx, left, right);
}

function makeCombine(ctx) {
  return (node, authPath, leafIdx, adrsForLevel) => {
    let current = node;
    let idx = leafIdx;
    for (let level = 0; level < authPath.length; level++) {
      const adrs = adrsForLevel(level + 1, idx >> 1);
      current = idx % 2 === 1
        ? ctx.thash(adrs, Buffer.concat([authPath[level], current]))
        : ctx.thash(adrs, Buffer.concat([current, authPath[level]]));
      idx >>= 1;
    }
    return current;
  };
}
function xmssAuthPath(skSeed, ctx, base, leafIdx, treeHeight, params) {
  const path = [];
  for (let level = 0; level < treeHeight; level++) {
    const siblingIdx = (leafIdx >> level) ^ 1;
    path.push(xmssSubtreeRoot(skSeed, ctx, base, level, siblingIdx, params));
  }
  return path;
}

/* -------------------------------------------------------------------- FORS */

function forsIndices(forsBytes, params) {
  // FIPS 205: indices are read MSB-first from the digest bitstring
  // (each a-bit index is big-endian). NB: the pre-standard SPHINCS+
  // reference used LSB-first here; ACVP vectors arbitrate for MSB-first.
  const indices = new Array(params.k);
  let offset = 0;
  for (let i = 0; i < params.k; i++) {
    let idx = 0;
    for (let j = 0; j < params.a; j++) {
      const bit = (forsBytes[offset >> 3] >> (7 - (offset & 7))) & 1;
      idx = (idx << 1) | bit;
      offset++;
    }
    indices[i] = idx;
  }
  return indices;
}

function forsLeafSecret(skSeed, ctx, base, globalIdx) {
  return ctx.prf(
    makeAdrs({ layer: base.layer, tree: base.tree, type: ADRS_TYPE.FORS_PRF, kp: base.kp, a: 0, b: globalIdx }),
    skSeed,
  );
}
function forsLeafNode(secret, ctx, base, globalIdx) {
  return ctx.thash(
    makeAdrs({ layer: base.layer, tree: base.tree, type: ADRS_TYPE.FORS_TREE, kp: base.kp, a: 0, b: globalIdx }),
    secret,
  );
}
function forsSubtreeRoot(skSeed, ctx, base, height, nodeIdx, params) {
  if (height === 0) {
    return forsLeafNode(forsLeafSecret(skSeed, ctx, base, nodeIdx), ctx, base, nodeIdx);
  }
  const adrs = makeAdrs({ layer: base.layer, tree: base.tree, type: ADRS_TYPE.FORS_TREE, kp: base.kp, a: height, b: nodeIdx });
  const left = forsSubtreeRoot(skSeed, ctx, base, height - 1, nodeIdx * 2, params);
  const right = forsSubtreeRoot(skSeed, ctx, base, height - 1, nodeIdx * 2 + 1, params);
  return ctx.thash(adrs, Buffer.concat([left, right]));
}
function forsAuthPath(skSeed, ctx, base, globalIdx, params) {
  const combine = makeCombine(ctx);
  void combine;
  const path = [];
  for (let level = 0; level < params.a; level++) {
    path.push(forsSubtreeRoot(skSeed, ctx, base, level, (globalIdx >> level) ^ 1, params));
  }
  return path;
}
function forsRootsAdrs(base) {
  return makeAdrs({ layer: base.layer, tree: base.tree, type: ADRS_TYPE.FORS_ROOTS, kp: base.kp, a: 0, b: 0 });
}

function forsSign(forsBytes, skSeed, ctx, base, params) {
  const indices = forsIndices(forsBytes, params);
  const combine = makeCombine(ctx);
  const parts = [];
  const roots = [];
  for (let i = 0; i < params.k; i++) {
    const globalIdx = indices[i] + i * (1 << params.a);
    const secret = forsLeafSecret(skSeed, ctx, base, globalIdx);
    parts.push(secret);
    const auth = forsAuthPath(skSeed, ctx, base, globalIdx, params);
    const leaf = forsLeafNode(secret, ctx, base, globalIdx);
    const root = combine(leaf, auth, globalIdx, (height, idx) =>
      makeAdrs({ layer: base.layer, tree: base.tree, type: ADRS_TYPE.FORS_TREE, kp: base.kp, a: height, b: idx }));
    roots.push(root);
    parts.push(...auth);
  }
  const pkFors = ctx.thash(forsRootsAdrs(base), Buffer.concat(roots));
  return { signature: Buffer.concat(parts), pkFors };
}

function forsPkFromSig(sigFors, forsBytes, ctx, base, params) {
  const combine = makeCombine(ctx);
  const indices = forsIndices(forsBytes, params);
  const roots = [];
  const perTree = (1 + params.a) * params.n;
  for (let i = 0; i < params.k; i++) {
    const seg = sigFors.subarray(i * perTree, (i + 1) * perTree);
    const secret = seg.subarray(0, params.n);
    const auth = [];
    for (let level = 0; level < params.a; level++) {
      auth.push(seg.subarray(params.n + level * params.n, params.n + (level + 1) * params.n));
    }
    const globalIdx = indices[i] + i * (1 << params.a);
    const leaf = forsLeafNode(secret, ctx, base, globalIdx);
    roots.push(combine(leaf, auth, globalIdx, (height, idx) =>
      makeAdrs({ layer: base.layer, tree: base.tree, type: ADRS_TYPE.FORS_TREE, kp: base.kp, a: height, b: idx })));
  }
  return ctx.thash(forsRootsAdrs(base), Buffer.concat(roots));
}

/* ---------------------------------------------------------------- hypertree */

function hypertreeSign(nodeToSign, idxTree, idxLeafStart, skSeed, ctx, params) {
  const combine = makeCombine(ctx);
  const parts = [];
  let node = nodeToSign;
  let tree = idxTree;
  let idxLeaf = idxLeafStart;
  const mask = (1n << BigInt(params.hp)) - 1n;
  for (let layer = 0; layer < params.d; layer++) {
    const base = { layer, tree };
    const wotsBase = { layer, tree, kp: idxLeaf };
    parts.push(wotsSign(skSeed, node, ctx, wotsBase, params));
    const auth = xmssAuthPath(skSeed, ctx, base, idxLeaf, params.hp, params);
    parts.push(...auth);

    const leafNode = xmssLeafNode(skSeed, ctx, wotsBase, params);
    node = combine(leafNode, auth, idxLeaf, (height, idx) =>
      makeAdrs({ layer, tree, type: ADRS_TYPE.TREE, kp: 0, a: height, b: idx }));
    idxLeaf = Number(tree & mask);
    tree >>= BigInt(params.hp);
  }
  return Buffer.concat(parts);
}

function hypertreeVerify(nodeToSign, idxTree, idxLeafStart, pkRoot, sigHt, ctx, pkSeedParams) {
  const params = pkSeedParams;
  const combine = makeCombine(ctx);
  let node = nodeToSign;
  let tree = idxTree;
  let idxLeaf = idxLeafStart;
  const mask = (1n << BigInt(params.hp)) - 1n;
  let offset = 0;
  const wotsBytes = params.ell * params.n;
  for (let layer = 0; layer < params.d; layer++) {
    const base = { layer, tree };
    const wotsBase = { layer, tree, kp: idxLeaf };
    const wotsChunks = [];
    for (let i = 0; i < params.ell; i++) {
      wotsChunks.push(sigHt.subarray(offset + i * params.n, offset + (i + 1) * params.n));
    }
    offset += wotsBytes;
    const wotsPk = wotsPkFromSig(wotsChunks, node, ctx, wotsBase, params);
    const leafNode = ctx.thash(
      makeAdrs({ layer, tree, type: ADRS_TYPE.WOTS_PK, kp: idxLeaf, a: 0, b: 0 }),
      wotsPk,
    );
    const auth = [];
    for (let level = 0; level < params.hp; level++) {
      auth.push(sigHt.subarray(offset + level * params.n, offset + (level + 1) * params.n));
    }
    offset += params.hp * params.n;
    node = combine(leafNode, auth, idxLeaf, (height, idx) =>
      makeAdrs({ layer, tree, type: ADRS_TYPE.TREE, kp: 0, a: height, b: idx }));
    void base;
    idxLeaf = Number(tree & mask);
    tree >>= BigInt(params.hp);
  }
  return node.length === pkRoot.length && timingSafeEqual(node, pkRoot);
}

/* ------------------------------------------------------------- top-level API */

/** Internal key generation from the three seeds (FIPS 205 KeyGen_internal). */
export function slhdsaKeyGenInternal({ parameterSet = "SLH-DSA-SHA2-128s", skSeed, skPrf, pkSeed } = {}) {
  const params = paramsFor(parameterSet);
  const sk_s = toBufferN(skSeed, "skSeed", params.n);
  const sk_p = toBufferN(skPrf, "skPrf", params.n);
  const pk_s = toBufferN(pkSeed, "pkSeed", params.n);
  const ctx = makeHashContext(pk_s, params);
  const topBase = { layer: params.d - 1, tree: 0n };
  const pkRoot = xmssSubtreeRoot(sk_s, ctx, topBase, params.hp, 0, params);
  return {
    parameterSet,
    publicKey: Buffer.concat([pk_s, pkRoot]),
    secretKey: Buffer.concat([sk_s, sk_p, pk_s, pkRoot]),
  };
}

/** External key generation: fresh random seeds unless supplied. */
export function slhdsaKeyGen({ parameterSet = "SLH-DSA-SHA2-128s", skSeedHex, skPrfHex, pkSeedHex, randomBytes: rng = nodeRandomBytes } = {}) {
  const params = paramsFor(parameterSet);
  const n = params.n;
  return slhdsaKeyGenInternal({
    parameterSet,
    skSeed: skSeedHex !== undefined ? skSeedHex : randomN(rng, n, "skSeed"),
    skPrf: skPrfHex !== undefined ? skPrfHex : randomN(rng, n, "skPrf"),
    pkSeed: pkSeedHex !== undefined ? pkSeedHex : randomN(rng, n, "pkSeed"),
  });
}

function parseSecretKey(sk, params) {
  return {
    skSeed: sk.subarray(0, params.n),
    skPrf: sk.subarray(params.n, 2 * params.n),
    pkSeed: sk.subarray(2 * params.n, 3 * params.n),
    pkRoot: sk.subarray(3 * params.n, 4 * params.n),
  };
}

/** Internal signing (message already framed as M'). */
export function slhdsaSignInternal({ secretKey, messagePrime, optRand, parameterSet } = {}) {
  const sk = toBuffer(secretKey, "secretKey");
  let setName = parameterSet;
  if (!setName) {
    const found = Object.keys(SETS).filter((name) => slhdsaSizes(name).secretKeyLength === sk.length);
    if (found.length !== 1) throw fail("MALFORMED_SECRET_KEY", "secret key length does not identify a unique parameter set; pass parameterSet");
    setName = found[0];
  }
  const params = paramsFor(setName);
  if (sk.length !== 4 * params.n) throw fail("MALFORMED_SECRET_KEY", `secret key must be ${4 * params.n} bytes for ${setName}`);
  const { skSeed, skPrf, pkSeed, pkRoot } = parseSecretKey(sk, params);
  const pk = Buffer.concat([pkSeed, pkRoot]);
  const mPrime = utf8OrBytes(messagePrime, "messagePrime");
  const rand = optRand === undefined ? randomN(nodeRandomBytes, params.n, "optRand") : toBufferN(optRand, "optRand", params.n);
  const ctx = makeHashContext(pkSeed, params);

  const R = prfMsg(skPrf, rand, mPrime, params);
  const { forsBytes, tree, leafIdx } = hashMessage(R, pk, mPrime, params);
  const forsBase = { layer: 0, tree, kp: leafIdx };
  const { signature: sigFors, pkFors } = forsSign(forsBytes, skSeed, ctx, forsBase, params);
  const sigHt = hypertreeSign(pkFors, tree, leafIdx, skSeed, ctx, params);
  const signature = Buffer.concat([R, sigFors, sigHt]);
  if (signature.length !== slhdsaSizes(setName).signatureLength) throw fail("SIGN_FAILED", "internal signature length mismatch");
  return { parameterSet: setName, signature };
}

function framePure(message, context) {
  const msg = utf8OrBytes(message, "message");
  const ctx = context === undefined || context === null ? Buffer.alloc(0) : utf8OrBytes(context, "context");
  if (ctx.length > 255) throw fail("MALFORMED_INPUT", "context must be at most 255 bytes");
  return Buffer.concat([Buffer.from([0x00, ctx.length]), ctx, msg]);
}

/**
 * External signing (pure interface): frames M' = 0x00 || |ctx| || ctx || M.
 * Hedged by default (fresh random optRand); `deterministic: true` uses
 * optRand = pk.seed per FIPS 205 §9.2 (reproducible; side-channel caution
 * applies — see module header).
 */
export function slhdsaSign({ secretKey, message, context, deterministic = false, optRandHex, parameterSet } = {}) {
  const mPrime = framePure(message, context);
  if (optRandHex !== undefined) {
    return slhdsaSignInternal({ secretKey, messagePrime: mPrime, optRand: toBuffer(optRandHex, "optRandHex"), parameterSet });
  }
  if (deterministic) {
    const sk = toBuffer(secretKey, "secretKey");
    let setName = parameterSet;
    if (!setName) {
      const found = Object.keys(SETS).filter((name) => slhdsaSizes(name).secretKeyLength === sk.length);
      if (found.length !== 1) throw fail("MALFORMED_SECRET_KEY", "pass parameterSet for deterministic signing");
      setName = found[0];
    }
    const params = paramsFor(setName);
    const pkSeed = sk.subarray(2 * params.n, 3 * params.n);
    return slhdsaSignInternal({ secretKey, messagePrime: mPrime, optRand: pkSeed, parameterSet: setName });
  }
  return slhdsaSignInternal({ secretKey, messagePrime: mPrime, parameterSet });
}

/** Internal verification (message already framed as M'). Never throws. */
export function slhdsaVerifyInternal({ publicKey, messagePrime, signature, parameterSet } = {}) {
  try {
    const pk = toBuffer(publicKey, "publicKey");
    const sigForInfer = toBuffer(signature, "signature");
    let setName = parameterSet;
    if (!setName) {
      const found = Object.keys(SETS).filter((name) => {
        const sizes = slhdsaSizes(name);
        return sizes.publicKeyLength === pk.length && sizes.signatureLength === sigForInfer.length;
      });
      if (found.length !== 1) return false;
      setName = found[0];
    }
    const params = paramsFor(setName);
    if (pk.length !== 2 * params.n) return false;
    const sig = sigForInfer;
    if (sig.length !== slhdsaSizes(setName).signatureLength) return false;
    const pkSeed = pk.subarray(0, params.n);
    const pkRoot = pk.subarray(params.n, 2 * params.n);
    const ctx = makeHashContext(pkSeed, params);
    const mPrime = utf8OrBytes(messagePrime, "messagePrime");

    const R = sig.subarray(0, params.n);
    const forsLen = params.k * (1 + params.a) * params.n;
    const sigFors = sig.subarray(params.n, params.n + forsLen);
    const sigHt = sig.subarray(params.n + forsLen);

    const { forsBytes, tree, leafIdx } = hashMessage(R, pk, mPrime, params);
    const pkFors = forsPkFromSig(sigFors, forsBytes, ctx, { layer: 0, tree, kp: leafIdx }, params);
    return hypertreeVerify(pkFors, tree, leafIdx, pkRoot, sigHt, ctx, params);
  } catch {
    return false;
  }
}

/** External verification (pure framing). Never throws. */
export function slhdsaVerify({ publicKey, message, context, signature, parameterSet } = {}) {
  try {
    return slhdsaVerifyInternal({ publicKey, messagePrime: framePure(message, context), signature, parameterSet });
  } catch {
    return false;
  }
}
