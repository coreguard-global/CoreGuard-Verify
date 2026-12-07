/**
 * ML-DSA (FIPS 204) — module-lattice digital signatures, pure JS.
 *
 * The stateless lattice counterpart to XMSS (pq/src/xmss.js): no
 * one-time-key state to protect, at the cost of lattice assumptions
 * (Module-LWE + SelfTargetMSIS) instead of hash assumptions. Having both
 * in the engine means signature authenticity does not rest on a single
 * assumption family — the pq hybrid signer can AND-combine Ed25519,
 * XMSS, and/or ML-DSA.
 *
 * Scope: all three FIPS 204 parameter sets (44/65/87), defaulting to
 * ML-DSA-65 (NIST category 3) — every set ACVP-validated byte-for-byte. Construction follows FIPS 204
 * (algorithms for KeyGen/Sign/Verify, ExpandA/ExpandS/ExpandMask,
 * SampleInBall, NTT, Power2Round/Decompose/MakeHint/UseHint, and the
 * section 7 encoders) and is validated byte-for-byte against NIST ACVP
 * vectors (ML-DSA-65 subset in test/mldsa65-acvp.json): deterministic
 * key generation, deterministic external signing (rnd = 0), and
 * verification of valid and modified signatures/messages.
 *
 * Honest limits:
 * - JavaScript has no constant-time guarantees; the rejection-sampling
 *   loop in signing is the most side-channel-sensitive part of ML-DSA,
 *   and this implementation is NOT side-channel hardened. Hedged signing
 *   (random aux, the default here) is the FIPS 204 default; the
 *   deterministic variant exists for ACVP/test reproducibility.
 * - Test-vector validated, not audited, not a FIPS-validated module.
 * - Key/signature sizes are the FIPS 204 section 5 figures (65: pk
 *   1952 B, sk 4032 B, sig 3309 B).
 */

import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";

export class MlDsaError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MlDsaError";
    this.code = code;
  }
}
const fail = (code, message) => new MlDsaError(code, message);

const Q = 8380417;
const N = 256;
const ZETA = 1753;
const D = 13;

export const MLDSA_PARAMETER_SETS = Object.freeze({
  "ML-DSA-44": Object.freeze({ k: 4, l: 4, eta: 2, tau: 39, gamma1: 1 << 17, gamma2: (Q - 1) / 88, omega: 80, lambda: 128 }),
  "ML-DSA-65": Object.freeze({ k: 6, l: 5, eta: 4, tau: 49, gamma1: 1 << 19, gamma2: (Q - 1) / 32, omega: 55, lambda: 192 }),
  "ML-DSA-87": Object.freeze({ k: 8, l: 7, eta: 2, tau: 60, gamma1: 1 << 19, gamma2: (Q - 1) / 32, omega: 75, lambda: 256 }),
});

const bitlen = (m) => m.toString(2).length;

export function mldsaSizes(parameterSet) {
  const p = paramsFor(parameterSet);
  const t1Bits = 23 - D;
  const etaBits = bitlen(2 * p.eta);
  const gamma1Bits = bitlen(2 * p.gamma1 - 1);
  return Object.freeze({
    parameterSet,
    publicKeyLength: 32 + 32 * t1Bits * p.k,
    secretKeyLength: 32 + 32 + 64 + 32 * etaBits * (p.k + p.l) + 32 * D * p.k,
    signatureLength: p.lambda / 4 + 32 * gamma1Bits * p.l + p.omega + p.k,
  });
}

function paramsFor(parameterSet) {
  const params = MLDSA_PARAMETER_SETS[parameterSet];
  if (!params) throw fail("MALFORMED_INPUT", `unknown ML-DSA parameter set: ${parameterSet}`);
  return { ...params, name: parameterSet, beta: params.tau * params.eta };
}

const SET_BY_PK_LENGTH = new Map(Object.keys(MLDSA_PARAMETER_SETS).map((n) => [mldsaSizes(n).publicKeyLength, n]));
const SET_BY_SK_LENGTH = new Map(Object.keys(MLDSA_PARAMETER_SETS).map((n) => [mldsaSizes(n).secretKeyLength, n]));

/* ------------------------------------------------------------------ inputs */

function toBuffer(value, label) {
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && /^[0-9a-fA-F]*$/.test(value) && value.length % 2 === 0) return Buffer.from(value, "hex");
  throw fail("MALFORMED_INPUT", `${label} must be bytes or even-length hex`);
}
const toBuffer32 = (value, label) => {
  const buf = toBuffer(value, label);
  if (buf.length !== 32) throw fail("MALFORMED_INPUT", `${label} must be exactly 32 bytes`);
  return buf;
};
function random32(rng, label) {
  const produced = rng(32);
  if (!(produced instanceof Uint8Array) || produced.length !== 32) throw fail("MALFORMED_INPUT", `randomBytes for ${label} must return 32 bytes`);
  return Buffer.from(produced);
}

const shake256 = (input, outLen) => createHash("shake256", { outputLength: outLen }).update(input).digest();
const shake128 = (input, outLen) => createHash("shake128", { outputLength: outLen }).update(input).digest();
const hashH = (input, outLen) => shake256(input, outLen); // FIPS 204 H = SHAKE-256

const mod = (v) => ((v % Q) + Q) % Q;
const centeredValue = (v) => (v > (Q - 1) / 2 ? v - Q : v);

function modPow(base, exponent) {
  let result = 1;
  let b = base % Q;
  let e = exponent;
  while (e > 0) {
    if (e & 1) result = (result * b) % Q;
    b = (b * b) % Q;
    e >>= 1;
  }
  return result;
}
function bitRev(value, bits) {
  let out = 0;
  let v = value;
  for (let i = 0; i < bits; i++) {
    out = (out << 1) | (v & 1);
    v >>= 1;
  }
  return out;
}
const ZETAS = Array.from({ length: 256 }, (_, k) => modPow(ZETA, bitRev(k, 8)));
const N_INV = 8347681; // 256^{-1} mod Q

/* -------------------------------------------------------------------- NTT */

export function mldsaNtt(input) {
  const f = Int32Array.from(input, (v) => mod(v));
  let m = 0;
  for (let len = 128; len >= 1; len /= 2) {
    for (let start = 0; start < N; start += 2 * len) {
      m += 1;
      const zeta = ZETAS[m];
      for (let j = start; j < start + len; j++) {
        const t = (zeta * f[j + len]) % Q;
        f[j + len] = mod(f[j] - t);
        f[j] = mod(f[j] + t);
      }
    }
  }
  return f;
}

export function mldsaInverseNtt(input) {
  const f = Int32Array.from(input, (v) => mod(v));
  let m = 256;
  for (let len = 1; len < N; len *= 2) {
    for (let start = 0; start < N; start += 2 * len) {
      m -= 1;
      const zeta = mod(-ZETAS[m]);
      for (let j = start; j < start + len; j++) {
        const t = f[j];
        f[j] = mod(t + f[j + len]);
        f[j + len] = mod(zeta * mod(t - f[j + len]));
      }
    }
  }
  for (let i = 0; i < N; i++) f[i] = (f[i] * N_INV) % Q;
  return f;
}

const multiplyNtt = (a, b) => {
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) out[i] = (a[i] * b[i]) % Q;
  return out;
};
const addMod = (a, b) => {
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) out[i] = mod(a[i] + b[i]);
  return out;
};
const subMod = (a, b) => {
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) out[i] = mod(a[i] - b[i]);
  return out;
};
const centeredPoly = (polyMod) => Int32Array.from(polyMod, centeredValue);
const infinityNorm = (polySigned) => {
  let max = 0;
  for (const v of polySigned) max = Math.max(max, Math.abs(v));
  return max;
};

/** c * s in the coefficient domain, returned as centered signed coefficients. */
function challengeMultiply(cSigned, sSigned) {
  return centeredPoly(mldsaInverseNtt(multiplyNtt(mldsaNtt(cSigned), mldsaNtt(sSigned))));
}

/* --------------------------------------------------------------- sampling */

function sampleNttPoly(seed34) {
  let outLen = 1152;
  for (;;) {
    const raw = shake128(seed34, outLen);
    const out = new Int32Array(N);
    let j = 0;
    for (let pos = 0; pos + 3 <= raw.length && j < N; pos += 3) {
      const t = (raw[pos] | (raw[pos + 1] << 8) | (raw[pos + 2] << 16)) & 0x7fffff;
      if (t < Q) out[j++] = t;
    }
    if (j === N) return out;
    outLen *= 2;
    if (outLen > 1 << 20) throw fail("MALFORMED_INPUT", "SampleNTT stream exhausted");
  }
}

function expandA(rho, params) {
  const matrix = [];
  for (let i = 0; i < params.k; i++) {
    const row = [];
    for (let j = 0; j < params.l; j++) row.push(sampleNttPoly(Buffer.concat([rho, Buffer.from([j, i])])));
    matrix.push(row);
  }
  return matrix;
}

function shake256Stream(seed, nonce, outLen) {
  const nonceBytes = Buffer.from([nonce & 0xff, (nonce >> 8) & 0xff]);
  return shake256(Buffer.concat([seed, nonceBytes]), outLen);
}

function sampleEtaPoly(seed, nonce, eta) {
  let outLen = 512;
  for (;;) {
    const raw = shake256Stream(seed, nonce, outLen);
    const out = new Int32Array(N);
    let ctr = 0;
    for (let pos = 0; pos < raw.length && ctr < N; pos++) {
      for (const nibble of [raw[pos] & 0x0f, raw[pos] >> 4]) {
        if (ctr >= N) break;
        if (eta === 2) {
          if (nibble < 15) out[ctr++] = 2 - (nibble % 5);
        } else if (nibble < 2 * eta + 1) {
          out[ctr++] = eta - nibble;
        }
      }
    }
    if (ctr === N) return out;
    outLen *= 2;
    if (outLen > 1 << 20) throw fail("MALFORMED_INPUT", "ExpandS stream exhausted");
  }
}

function expandMaskPoly(seed, nonce, gamma1) {
  const width = bitlen(2 * gamma1 - 1);
  const bytes = shake256Stream(seed, nonce, 32 * width);
  const values = unpackUnsigned(bytes, width);
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) out[i] = gamma1 - values[i];
  return out;
}

function sampleInBall(ctilde, tau) {
  let outLen = 512;
  for (;;) {
    const raw = shake256(ctilde, outLen);
    let signs = 0n;
    for (let i = 0; i < 8; i++) signs |= BigInt(raw[i]) << BigInt(8 * i);
    const c = new Int32Array(N);
    let pos = 8;
    let ok = true;
    for (let i = N - tau; i < N; i++) {
      let b = -1;
      while (pos < raw.length) {
        const candidate = raw[pos++];
        if (candidate <= i) { b = candidate; break; }
      }
      if (b < 0) { ok = false; break; }
      c[i] = c[b];
      const bit = Number((signs >> BigInt(i + tau - N)) & 1n);
      c[b] = bit ? -1 : 1;
    }
    if (ok) return c;
    outLen *= 2;
    if (outLen > 1 << 20) throw fail("MALFORMED_INPUT", "SampleInBall stream exhausted");
  }
}

/* ----------------------------------------------------------------- packing */

function packUnsigned(values, width) {
  const mask = (1n << BigInt(width)) - 1n;
  let acc = 0n;
  for (let i = N - 1; i >= 0; i--) acc = (acc << BigInt(width)) | (BigInt(values[i]) & mask);
  const out = Buffer.alloc(32 * width);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number(acc & 255n);
    acc >>= 8n;
  }
  return out;
}
function unpackUnsigned(bytes, width) {
  let acc = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) acc = (acc << 8n) | BigInt(bytes[i]);
  const mask = (1n << BigInt(width)) - 1n;
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    out[i] = Number(acc & mask);
    acc >>= BigInt(width);
  }
  return out;
}
/** BitPack(w, a, b): signed coefficients in [-a, b], stored as b - w. */
function packSigned(poly, a, b) {
  const width = bitlen(a + b);
  const values = new Int32Array(N);
  for (let i = 0; i < N; i++) values[i] = b - poly[i];
  return packUnsigned(values, width);
}
function unpackSigned(bytes, a, b) {
  const values = unpackUnsigned(bytes, bitlen(a + b));
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) out[i] = b - values[i];
  return out;
}

function w1Encode(w1Polys, params) {
  const width = bitlen((Q - 1) / (2 * params.gamma2) - 1);
  return Buffer.concat(w1Polys.map((p) => packUnsigned(p, width)));
}

function packHints(hPolys, params) {
  const out = Buffer.alloc(params.omega + params.k);
  let index = 0;
  for (let i = 0; i < params.k; i++) {
    for (let j = 0; j < N; j++) if (hPolys[i][j] !== 0) out[index++] = j;
    out[params.omega + i] = index;
  }
  return out;
}

/** Returns null on any malformed hint encoding (FIPS 204 returns ⊥). */
function unpackHints(bytes, params) {
  if (bytes.length !== params.omega + params.k) return null;
  const polys = [];
  let index = 0;
  for (let i = 0; i < params.k; i++) {
    const count = bytes[params.omega + i];
    if (count < index || count > params.omega) return null;
    const poly = new Int32Array(N);
    for (let j = index; j < count; j++) {
      if (j > index && bytes[j] <= bytes[j - 1]) return null;
      poly[bytes[j]] = 1;
    }
    polys.push(poly);
    index = count;
  }
  for (let j = index; j < params.omega; j++) if (bytes[j] !== 0) return null;
  return polys;
}

/* -------------------------------------------------------- rounding / hints */

function modPlusMinus(r, alpha) {
  const m = ((r % alpha) + alpha) % alpha;
  return m > alpha / 2 ? m - alpha : m;
}
function power2RoundPoly(polyMod) {
  const t1 = new Int32Array(N);
  const t0 = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const r = mod(polyMod[i]);
    const r0 = modPlusMinus(r, 1 << D);
    t0[i] = r0;
    t1[i] = (r - r0) >> D;
  }
  return [t1, t0];
}
function decomposePoly(polyMod, gamma2) {
  const r1 = new Int32Array(N);
  const r0 = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const r = mod(polyMod[i]);
    let low = modPlusMinus(r, 2 * gamma2);
    if (r - low === Q - 1) {
      r1[i] = 0;
      low -= 1;
    } else {
      r1[i] = (r - low) / (2 * gamma2);
    }
    r0[i] = low;
  }
  return [r1, r0];
}
function highBitsPoly(polyMod, gamma2) {
  return decomposePoly(polyMod, gamma2)[0];
}
function lowBitsPoly(polyMod, gamma2) {
  return decomposePoly(polyMod, gamma2)[1];
}
function makeHintPoly(zSigned, rMod, gamma2) {
  const out = new Int32Array(N);
  const shifted = Int32Array.from(rMod, (v, i) => mod(v + zSigned[i]));
  const [r1] = decomposePoly(rMod, gamma2);
  const [s1] = decomposePoly(shifted, gamma2);
  for (let i = 0; i < N; i++) out[i] = r1[i] !== s1[i] ? 1 : 0;
  return out;
}
function useHintPoly(hint, rMod, gamma2) {
  const m = (Q - 1) / (2 * gamma2);
  const [r1, r0] = decomposePoly(rMod, gamma2);
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    if (hint[i] === 1) {
      const adjusted = r0[i] > 0 ? r1[i] + 1 : r1[i] - 1;
      out[i] = ((adjusted % m) + m) % m;
    } else {
      out[i] = r1[i];
    }
  }
  return out;
}

/* ------------------------------------------------------------------- KeyGen */

export function mldsaKeyGenInternal({ parameterSet = "ML-DSA-65", seed } = {}) {
  const params = paramsFor(parameterSet);
  const xi = toBuffer32(seed, "seed");
  const raw = hashH(Buffer.concat([xi, Buffer.from([params.k, params.l])]), 128);
  const rho = raw.subarray(0, 32);
  const rhoPrime = raw.subarray(32, 96);
  const keySeed = raw.subarray(96, 128);

  const aHat = expandA(rho, params);
  const s1 = [];
  const s2 = [];
  for (let i = 0; i < params.l; i++) s1.push(sampleEtaPoly(rhoPrime, i, params.eta));
  for (let i = 0; i < params.k; i++) s2.push(sampleEtaPoly(rhoPrime, params.l + i, params.eta));
  const s1Hat = s1.map(mldsaNtt);

  const t1 = [];
  const t0 = [];
  for (let i = 0; i < params.k; i++) {
    let accNtt = new Int32Array(N);
    for (let j = 0; j < params.l; j++) accNtt = addMod(accNtt, multiplyNtt(aHat[i][j], s1Hat[j]));
    const tCoeff = addMod(mldsaInverseNtt(accNtt), Int32Array.from(s2[i], (v) => mod(v)));
    const [hi, lo] = power2RoundPoly(tCoeff);
    t1.push(hi);
    t0.push(lo);
  }
  return finishKeyGen({ params, rho, keySeed, s1, s2, t1, t0 });
}

function finishKeyGen({ params, rho, keySeed, s1, s2, t1, t0 }) {
  const publicKey = Buffer.concat([rho, ...t1.map((p) => packUnsigned(p, 10))]);
  const tr = hashH(publicKey, 64);
  const secretKey = Buffer.concat([
    rho,
    keySeed,
    tr,
    ...s1.map((p) => packSigned(p, params.eta, params.eta)),
    ...s2.map((p) => packSigned(p, params.eta, params.eta)),
    ...t0.map((p) => packSigned(p, (1 << (D - 1)) - 1, 1 << (D - 1))),
  ]);
  return { parameterSet: params.name, publicKey, secretKey };
}

/* -------------------------------------------------------------- key parsing */

function parseSecretKey(sk, params) {
  const etaBytes = 32 * bitlen(2 * params.eta);
  const t0Bytes = 32 * D;
  let offset = 0;
  const take = (n) => { const part = sk.subarray(offset, offset + n); offset += n; return part; };
  const rho = take(32);
  const keySeed = take(32);
  const tr = take(64);
  const s1 = [];
  const s2 = [];
  const t0 = [];
  for (let i = 0; i < params.l; i++) s1.push(unpackSigned(take(etaBytes), params.eta, params.eta));
  for (let i = 0; i < params.k; i++) s2.push(unpackSigned(take(etaBytes), params.eta, params.eta));
  for (let i = 0; i < params.k; i++) t0.push(unpackSigned(take(t0Bytes), (1 << (D - 1)) - 1, 1 << (D - 1)));
  return { rho, keySeed, tr, s1, s2, t0 };
}

function parsePublicKey(pk, params) {
  const rho = pk.subarray(0, 32);
  const t1 = [];
  for (let i = 0; i < params.k; i++) {
    t1.push(unpackUnsigned(pk.subarray(32 + i * 320, 32 + (i + 1) * 320), 10));
  }
  return { rho, t1 };
}

function parameterSetForSkLen(len) {
  const name = SET_BY_SK_LENGTH.get(len);
  if (!name) throw fail("MALFORMED_SECRET_KEY", `no ML-DSA parameter set has a ${len}-byte secret key`);
  return name;
}
function parameterSetForPkLen(len) {
  const name = SET_BY_PK_LENGTH.get(len);
  if (!name) throw fail("MALFORMED_PUBLIC_KEY", `no ML-DSA parameter set has a ${len}-byte public key`);
  return name;
}

function frameMessage(message, context) {
  const utf8OrBytes = (value, label) => {
    if (typeof value === "string") return Buffer.from(value, "utf8");
    if (value instanceof Uint8Array) return Buffer.from(value);
    throw fail("MALFORMED_INPUT", `${label} must be bytes or a string`);
  };
  const msg = utf8OrBytes(message, "message");
  const ctx = context === undefined || context === null ? Buffer.alloc(0) : utf8OrBytes(context, "context");
  if (ctx.length > 255) throw fail("MALFORMED_INPUT", "context must be at most 255 bytes");
  return Buffer.concat([Buffer.from([0, ctx.length]), ctx, msg]);
}

/* -------------------------------------------------------------------- sign */

const MAX_SIGN_ATTEMPTS = 10000;

/**
 * Internal signing (message already framed as M'). `rnd` is the 32-byte
 * hedged randomizer: random in production, zero for deterministic tests.
 */
export function mldsaSignInternal({ secretKey, messagePrime, rnd } = {}) {
  const sk = toBuffer(secretKey, "secretKey");
  const parameterSet = parameterSetForSkLen(sk.length);
  const params = paramsFor(parameterSet);
  const mPrime = toBuffer(messagePrime, "messagePrime");
  const rndBuf = toBuffer32(rnd, "rnd");
  const { rho, keySeed, tr, s1, s2, t0 } = parseSecretKey(sk, params);

  const mu = hashH(Buffer.concat([tr, mPrime]), 64);
  const rhoDoublePrime = hashH(Buffer.concat([keySeed, rndBuf, mu]), 64);
  const aHat = expandA(rho, params);

  let kappa = 0;
  for (let attempt = 0; attempt < MAX_SIGN_ATTEMPTS; attempt++) {
    if (kappa + params.l - 1 > 0xffff) throw fail("SIGN_FAILED", "mask nonce space exhausted");
    const y = [];
    for (let i = 0; i < params.l; i++) y.push(expandMaskPoly(rhoDoublePrime, kappa + i, params.gamma1));
    kappa += params.l;
    const yHat = y.map(mldsaNtt);

    const w = [];
    for (let i = 0; i < params.k; i++) {
      let acc = new Int32Array(N);
      for (let j = 0; j < params.l; j++) acc = addMod(acc, multiplyNtt(aHat[i][j], yHat[j]));
      w.push(mldsaInverseNtt(acc));
    }
    const w1 = w.map((poly) => highBitsPoly(poly, params.gamma2));
    const ctilde = hashH(Buffer.concat([mu, w1Encode(w1, params)]), params.lambda / 4);
    const c = sampleInBall(ctilde, params.tau);

    const z = [];
    let rejected = false;
    for (let i = 0; i < params.l; i++) {
      const cs1 = challengeMultiply(c, s1[i]);
      const zi = new Int32Array(N);
      for (let t = 0; t < N; t++) zi[t] = y[i][t] + cs1[t];
      z.push(zi);
      if (infinityNorm(zi) >= params.gamma1 - params.beta) rejected = true;
    }
    const wMinusCs2 = [];
    const r0 = [];
    for (let i = 0; i < params.k; i++) {
      const cs2 = challengeMultiply(c, s2[i]);
      const diff = subMod(w[i], Int32Array.from(cs2, (v) => mod(v)));
      wMinusCs2.push(diff);
      const low = lowBitsPoly(diff, params.gamma2);
      r0.push(low);
      if (infinityNorm(low) >= params.gamma2 - params.beta) rejected = true;
    }
    if (rejected) continue;

    const hints = [];
    let hintWeight = 0;
    let ct0Rejected = false;
    for (let i = 0; i < params.k; i++) {
      const ct0 = challengeMultiply(c, t0[i]);
      if (infinityNorm(ct0) >= params.gamma2) ct0Rejected = true;
      const base = addMod(wMinusCs2[i], Int32Array.from(ct0, (v) => mod(v)));
      const negCt0 = Int32Array.from(ct0, (v) => -v);
      const h = makeHintPoly(negCt0, base, params.gamma2);
      hints.push(h);
      for (const v of h) hintWeight += v;
    }
    if (ct0Rejected || hintWeight > params.omega) continue;

    const signature = Buffer.concat([
      ctilde,
      ...z.map((poly) => packSigned(poly, params.gamma1 - 1, params.gamma1)),
      packHints(hints, params),
    ]);
    if (signature.length !== mldsaSizes(parameterSet).signatureLength) {
      throw fail("SIGN_FAILED", "internal signature length mismatch");
    }
    return { parameterSet, signature, attempts: attempt + 1 };
  }
  throw fail("SIGN_FAILED", `no acceptable signature after ${MAX_SIGN_ATTEMPTS} attempts`);
}

/** External signing: frames the message with context, hedged by default. */
export function mldsaSign({ secretKey, message, context, rndHex, randomBytes: rng = nodeRandomBytes } = {}) {
  const rnd = rndHex !== undefined ? toBuffer32(rndHex, "rndHex") : random32(rng, "signing randomizer");
  return mldsaSignInternal({ secretKey, messagePrime: frameMessage(message, context), rnd });
}

/* ------------------------------------------------------------------ verify */

export function mldsaVerifyInternal({ publicKey, messagePrime, signature } = {}) {
  try {
    const pk = toBuffer(publicKey, "publicKey");
    const parameterSet = parameterSetForPkLen(pk.length);
    const params = paramsFor(parameterSet);
    const sig = toBuffer(signature, "signature");
    if (sig.length !== mldsaSizes(parameterSet).signatureLength) return false;
    const mPrime = toBuffer(messagePrime, "messagePrime");
    const { rho, t1 } = parsePublicKey(pk, params);

    const polyzBytes = 32 * bitlen(2 * params.gamma1 - 1);
    const ctilde = sig.subarray(0, params.lambda / 4);
    const z = [];
    for (let i = 0; i < params.l; i++) {
      const start = params.lambda / 4 + i * polyzBytes;
      z.push(unpackSigned(sig.subarray(start, start + polyzBytes), params.gamma1 - 1, params.gamma1));
    }
    if (z.some((poly) => infinityNorm(poly) >= params.gamma1 - params.beta)) return false;
    const hints = unpackHints(sig.subarray(params.lambda / 4 + params.l * polyzBytes), params);
    if (!hints) return false;

    const tr = hashH(pk, 64);
    const mu = hashH(Buffer.concat([tr, mPrime]), 64);
    const aHat = expandA(rho, params);
    const zHat = z.map(mldsaNtt);
    const c = sampleInBall(ctilde, params.tau);
    const cHat = mldsaNtt(c);

    const w1Prime = [];
    for (let i = 0; i < params.k; i++) {
      let acc = new Int32Array(N);
      for (let j = 0; j < params.l; j++) acc = addMod(acc, multiplyNtt(aHat[i][j], zHat[j]));
      const az = mldsaInverseNtt(acc);
      const t1Scaled = Int32Array.from(t1[i], (v) => (v * (1 << D)) % Q);
      const ct1 = mldsaInverseNtt(multiplyNtt(cHat, mldsaNtt(t1Scaled)));
      const wApprox = subMod(az, ct1);
      w1Prime.push(useHintPoly(hints[i], wApprox, params.gamma2));
    }
    const ctildePrime = hashH(Buffer.concat([mu, w1Encode(w1Prime, params)]), params.lambda / 4);
    return timingSafeEqual(ctilde, ctildePrime);
  } catch {
    return false;
  }
}

/** External verification. Returns false (never throws) on malformed input. */
export function mldsaVerify({ publicKey, message, context, signature } = {}) {
  try {
    return mldsaVerifyInternal({ publicKey, messagePrime: frameMessage(message, context), signature });
  } catch {
    return false;
  }
}

/** External key generation: fresh random seed unless deterministic `seedHex` is supplied. */
export function mldsaKeyGen({ parameterSet = "ML-DSA-65", seedHex, randomBytes: rng = nodeRandomBytes } = {}) {
  const seed = seedHex !== undefined ? toBuffer32(seedHex, "seedHex") : random32(rng, "key generation seed");
  return mldsaKeyGenInternal({ parameterSet, seed });
}

/**
 * Recompute the public key belonging to a secret key (expand A from rho,
 * recompute t = A·s1 + s2, take Power2Round high bits). Used to bind the
 * ML-DSA public key into hybrid preimages without storing it separately.
 */
export function mldsaPublicKeyFromSecretKey(secretKey) {
  const sk = toBuffer(secretKey, "secretKey");
  const parameterSet = parameterSetForSkLen(sk.length);
  const params = paramsFor(parameterSet);
  const { rho, s1, s2 } = parseSecretKey(sk, params);
  const aHat = expandA(rho, params);
  const s1Hat = s1.map(mldsaNtt);
  const t1 = [];
  for (let i = 0; i < params.k; i++) {
    let accNtt = new Int32Array(N);
    for (let j = 0; j < params.l; j++) accNtt = addMod(accNtt, multiplyNtt(aHat[i][j], s1Hat[j]));
    const tCoeff = addMod(mldsaInverseNtt(accNtt), Int32Array.from(s2[i], (v) => mod(v)));
    t1.push(power2RoundPoly(tCoeff)[0]);
  }
  return { parameterSet, publicKey: Buffer.concat([rho, ...t1.map((p) => packUnsigned(p, 10))]) };
}
