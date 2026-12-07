/**
 * ML-KEM (FIPS 203) — module-lattice key encapsulation, pure JS.
 *
 * This is the post-quantum *encryption* primitive CoreGuard was missing:
 * unlike XMSS signatures, ML-KEM establishes a shared secret whose
 * confidentiality resists Shor's algorithm (Module-LWE), so sealed data
 * stays secret against harvest-now-decrypt-later attackers.
 *
 * Scope: all three FIPS 203 parameter sets (512/768/1024), defaulting to
 * ML-KEM-768 — every set ACVP-validated byte-for-byte (see tests).
 * The construction follows FIPS 203 algorithms 1-18
 * (ByteEncode/ByteDecode, Compress/Decompress, SampleNTT, CBD, NTT/
 * NTT^{-1}/MultiplyNTTs, K-PKE.KeyGen/Encrypt/Decrypt, ML-KEM
 * KeyGen/Encaps/Decaps with the Fujisaki-Okamoto re-encryption check and
 * implicit rejection) and the section 7.2/7.3 input checks.
 *
 * Validated byte-for-byte against NIST ACVP vectors for all three sets
 * (test/mlkem768-acvp.json, test/mlkem-acvp-other.json):
 * deterministic key generation, encapsulation with a given message, and
 * decapsulation of both valid and modified ciphertexts.
 *
 * Honest limits:
 * - JavaScript has no constant-time guarantees (JIT, GC); the FO
 *   comparison and secret selection use constant-time-style byte loops,
 *   but this implementation is NOT side-channel hardened. Do not expose
 *   decapsulation as an oracle in a hostile multi-tenant process.
 * - This module is validated against test vectors, not audited, and is
 *   not a FIPS-validated module. `VERIFIED != SAFE`.
 * - For data encryption use the hybrid seal (pq/src/seal.js), which
 *   AND-combines ML-KEM with X25519 and AES-256-GCM, rather than raw KEM
 *   output used directly as a key without a KDF/transcript binding.
 */

import { createHash, randomBytes as nodeRandomBytes, timingSafeEqual } from "node:crypto";

export class MlKemError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "MlKemError";
    this.code = code;
  }
}
const fail = (code, message) => new MlKemError(code, message);

const Q = 3329;
const N = 256;
const ZETA = 17;
const INV_128 = 3303; // 128^{-1} mod Q

export const MLKEM_PARAMETER_SETS = Object.freeze({
  "ML-KEM-512": Object.freeze({ k: 2, eta1: 3, eta2: 2, du: 10, dv: 4 }),
  "ML-KEM-768": Object.freeze({ k: 3, eta1: 2, eta2: 2, du: 10, dv: 4 }),
  "ML-KEM-1024": Object.freeze({ k: 4, eta1: 2, eta2: 2, du: 11, dv: 5 }),
});

export function mlkemSizes(parameterSet) {
  const params = MLKEM_PARAMETER_SETS[parameterSet];
  if (!params) throw fail("MALFORMED_INPUT", `unknown ML-KEM parameter set: ${parameterSet}`);
  const { k, du, dv } = params;
  return Object.freeze({
    parameterSet,
    encapsulationKeyLength: 384 * k + 32,
    decapsulationKeyLength: 768 * k + 96,
    ciphertextLength: 32 * (du * k + dv),
    sharedSecretLength: 32,
  });
}

const paramsFor = (parameterSet) => {
  const params = MLKEM_PARAMETER_SETS[parameterSet];
  if (!params) throw fail("MALFORMED_INPUT", `unknown ML-KEM parameter set: ${parameterSet}`);
  return params;
};

const SET_BY_EK_LENGTH = new Map(Object.keys(MLKEM_PARAMETER_SETS).map((name) => [mlkemSizes(name).encapsulationKeyLength, name]));
const SET_BY_DK_LENGTH = new Map(Object.keys(MLKEM_PARAMETER_SETS).map((name) => [mlkemSizes(name).decapsulationKeyLength, name]));

/* ------------------------------------------------------------- byte inputs */

function toBuffer(value, label) {
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (typeof value === "string" && /^[0-9a-fA-F]*$/.test(value) && value.length % 2 === 0) {
    return Buffer.from(value, "hex");
  }
  throw fail("MALFORMED_INPUT", `${label} must be bytes or even-length hex`);
}

function toBuffer32(value, label) {
  const buf = toBuffer(value, label);
  if (buf.length !== 32) throw fail("MALFORMED_INPUT", `${label} must be exactly 32 bytes`);
  return buf;
}

function random32(rng, label) {
  const produced = rng(32);
  if (!(produced instanceof Uint8Array) || produced.length !== 32) {
    throw fail("MALFORMED_INPUT", `randomBytes for ${label} must return 32 bytes`);
  }
  return Buffer.from(produced);
}

/* ------------------------------------------------------------------ hashes */

const sha3_256 = (...parts) => {
  const hash = createHash("sha3-256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};
const sha3_512 = (...parts) => {
  const hash = createHash("sha3-512");
  for (const part of parts) hash.update(part);
  return hash.digest();
};
const shake256 = (input, outLen) => createHash("shake256", { outputLength: outLen }).update(input).digest();
const shake128 = (input, outLen) => createHash("shake128", { outputLength: outLen }).update(input).digest();

export const mlkemHashH = (data) => sha3_256(toBuffer(data, "data")); // H
const hashG = (data) => { // G: SHA3-512 split in two 32-byte halves
  const digest = sha3_512(data);
  return [digest.subarray(0, 32), digest.subarray(32, 64)];
};
const hashJ = (data) => shake256(data, 32); // J
const prf = (eta, seed, nonce) => shake256(Buffer.concat([seed, Buffer.from([nonce])]), 64 * eta);

/* -------------------------------------------------------- modular arithmetic */

const mod = (value) => ((value % Q) + Q) % Q;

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

function bitRev7(i) {
  let out = 0;
  let v = i;
  for (let bit = 0; bit < 7; bit++) {
    out = (out << 1) | (v & 1);
    v >>= 1;
  }
  return out;
}

const ZETAS_NTT = Array.from({ length: 128 }, (_, k) => modPow(ZETA, bitRev7(k)));
const GAMMAS_MUL = Array.from({ length: 128 }, (_, k) => modPow(ZETA, 2 * bitRev7(k) + 1));

const roundHalfUpDiv = (a, b) => Math.floor((2 * a + b) / (2 * b));

export function compressCoefficient(x, d) {
  const value = mod(x);
  return roundHalfUpDiv((1 << d) * value, Q) % (1 << d);
}

export function decompressCoefficient(y, d) {
  return roundHalfUpDiv(Q * y, 1 << d);
}

/* ------------------------------------------------------- ByteEncode/Decode */

function packCoefficients(coeffs, d) {
  const mask = BigInt((1 << d) - 1);
  let acc = 0n;
  for (let i = N - 1; i >= 0; i--) acc = (acc << BigInt(d)) | (BigInt(coeffs[i]) & mask);
  const out = Buffer.alloc(32 * d);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number(acc & 255n);
    acc >>= 8n;
  }
  return out;
}

function unpackCoefficients(bytes, d) {
  let acc = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) acc = (acc << 8n) | BigInt(bytes[i]);
  const mask = BigInt((1 << d) - 1);
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    out[i] = Number(acc & mask);
    acc >>= BigInt(d);
  }
  return out;
}

/** ByteEncode_d (FIPS 203 Algorithm 5). Input coefficients must be in range. */
export function byteEncodePoly(coeffs, d) {
  if (!coeffs || coeffs.length !== N) throw fail("MALFORMED_INPUT", "polynomial must have 256 coefficients");
  for (const value of coeffs) {
    const inRange = d === 12 ? value >= 0 && value < Q : value >= 0 && value < (1 << d);
    if (!Number.isInteger(value) || !inRange) throw fail("MALFORMED_INPUT", `coefficient out of range for ByteEncode_${d}`);
  }
  return packCoefficients(coeffs, d);
}

/** ByteDecode_d (FIPS 203 Algorithm 6). d=12 reduces modulo q. */
export function byteDecodePoly(bytesInput, d) {
  const bytes = toBuffer(bytesInput, "encoded polynomial");
  if (bytes.length !== 32 * d) throw fail("MALFORMED_INPUT", `ByteDecode_${d} input must be ${32 * d} bytes`);
  const raw = unpackCoefficients(bytes, d);
  if (d === 12) for (let i = 0; i < N; i++) raw[i] %= Q;
  return raw;
}

/** True when every 12-bit chunk is < q (canonical encoding; FIPS 203 7.2 modulus check). */
function isCanonical12(bytes) {
  const raw = unpackCoefficients(bytes, 12);
  for (const value of raw) if (value >= Q) return false;
  return true;
}

/* ---------------------------------------------------------------- sampling */

function sampleNtt(seed34) {
  let outLen = 840;
  for (;;) {
    const raw = shake128(seed34, outLen);
    const out = new Int32Array(N);
    let idx = 0;
    let j = 0;
    while (j < N && idx + 3 <= raw.length) {
      const b0 = raw[idx];
      const b1 = raw[idx + 1];
      const b2 = raw[idx + 2];
      idx += 3;
      const d1 = b0 + ((b1 & 0x0f) << 8);
      const d2 = (b1 >> 4) + (b2 << 4);
      if (d1 < Q) out[j++] = d1;
      if (j < N && d2 < Q) out[j++] = d2;
    }
    if (j === N) return out;
    outLen *= 2;
    if (outLen > 1 << 20) throw fail("MALFORMED_INPUT", "SampleNTT XOF stream exhausted");
  }
}

function sampleCbd(byteString, eta) {
  if (byteString.length !== 64 * eta) throw fail("MALFORMED_INPUT", `CBD input must be ${64 * eta} bytes`);
  const out = new Int32Array(N);
  const bit = (pos) => (byteString[pos >> 3] >> (pos & 7)) & 1;
  for (let i = 0; i < N; i++) {
    let x = 0;
    let y = 0;
    for (let j = 0; j < eta; j++) {
      x += bit(2 * i * eta + j);
      y += bit(2 * i * eta + eta + j);
    }
    out[i] = mod(x - y);
  }
  return out;
}

/* -------------------------------------------------------------------- NTT */

const zeroPoly = () => new Int32Array(N);

function addPolys(a, b) {
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) out[i] = mod(a[i] + b[i]);
  return out;
}
function subPolys(a, b) {
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) out[i] = mod(a[i] - b[i]);
  return out;
}

/** NTT (FIPS 203 Algorithm 9). */
export function nttTransform(input) {
  const f = Int32Array.from(input, (v) => mod(v));
  let idx = 1;
  for (let len = 128; len >= 2; len /= 2) {
    for (let start = 0; start < N; start += 2 * len) {
      const zeta = ZETAS_NTT[idx++];
      for (let j = start; j < start + len; j++) {
        const t = (zeta * f[j + len]) % Q;
        f[j + len] = mod(f[j] - t);
        f[j] = mod(f[j] + t);
      }
    }
  }
  return f;
}

/** NTT^{-1} (FIPS 203 Algorithm 10). */
export function inverseNttTransform(input) {
  const f = Int32Array.from(input, (v) => mod(v));
  let idx = 127;
  for (let len = 2; len <= 128; len *= 2) {
    for (let start = 0; start < N; start += 2 * len) {
      const zeta = ZETAS_NTT[idx--];
      for (let j = start; j < start + len; j++) {
        const t = f[j];
        f[j] = mod(t + f[j + len]);
        f[j + len] = mod(zeta * mod(f[j + len] - t));
      }
    }
  }
  for (let i = 0; i < N; i++) f[i] = (f[i] * INV_128) % Q;
  return f;
}

/** MultiplyNTTs (FIPS 203 Algorithm 11): base-case multiply per pair. */
export function multiplyNtt(f, g) {
  const out = new Int32Array(N);
  for (let i = 0; i < 128; i++) {
    const gamma = GAMMAS_MUL[i];
    const a0 = f[2 * i];
    const a1 = f[2 * i + 1];
    const b0 = g[2 * i];
    const b1 = g[2 * i + 1];
    out[2 * i] = mod(a0 * b0 + a1 * b1 * gamma);
    out[2 * i + 1] = mod(a0 * b1 + a1 * b0);
  }
  return out;
}

/* ------------------------------------------------------------------ K-PKE */

function sampleMatrixNtt(rho, transpose, k) {
  const matrix = [];
  for (let i = 0; i < k; i++) {
    const row = [];
    for (let j = 0; j < k; j++) {
      // KeyGen: A[i][j] = SampleNTT(rho || j || i). Encrypt uses A^T:
      // A^T[i][j] = A[j][i] = SampleNTT(rho || i || j).
      const suffix = transpose ? Buffer.from([i, j]) : Buffer.from([j, i]);
      row.push(sampleNtt(Buffer.concat([rho, suffix])));
    }
    matrix.push(row);
  }
  return matrix;
}

function kpkeKeyGenInternal(d, params) {
  const { k, eta1 } = params;
  const [rho, sigma] = hashG(Buffer.concat([d, Buffer.from([k])]));
  const aHat = sampleMatrixNtt(rho, false, k);
  const s = [];
  const e = [];
  for (let i = 0; i < k; i++) s.push(sampleCbd(prf(eta1, sigma, i), eta1));
  for (let i = 0; i < k; i++) e.push(sampleCbd(prf(eta1, sigma, k + i), eta1));
  const sHat = s.map(nttTransform);
  const eHat = e.map(nttTransform);
  const tHat = [];
  for (let i = 0; i < k; i++) {
    let acc = zeroPoly();
    for (let j = 0; j < k; j++) acc = addPolys(acc, multiplyNtt(aHat[i][j], sHat[j]));
    tHat.push(addPolys(acc, eHat[i]));
  }
  const ekPke = Buffer.concat([...tHat.map((p) => byteEncodePoly(p, 12)), rho]);
  const dkPke = Buffer.concat(sHat.map((p) => byteEncodePoly(p, 12)));
  return { ekPke, dkPke };
}

function compressPoly(poly, d) {
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) out[i] = compressCoefficient(poly[i], d);
  return out;
}
function decompressPoly(poly, d) {
  const out = new Int32Array(N);
  for (let i = 0; i < N; i++) out[i] = decompressCoefficient(poly[i], d);
  return out;
}

function kpkeEncryptInternal(ekPke, m, r, params) {
  const { k, eta1, eta2, du, dv } = params;
  const tHat = [];
  for (let i = 0; i < k; i++) tHat.push(byteDecodePoly(ekPke.subarray(i * 384, (i + 1) * 384), 12));
  const rho = ekPke.subarray(384 * k, 384 * k + 32);
  const aHatT = sampleMatrixNtt(rho, true, k);

  const y = [];
  const e1 = [];
  for (let i = 0; i < k; i++) y.push(sampleCbd(prf(eta1, r, i), eta1));
  for (let i = 0; i < k; i++) e1.push(sampleCbd(prf(eta2, r, k + i), eta2));
  const e2 = sampleCbd(prf(eta2, r, 2 * k), eta2);
  const yHat = y.map(nttTransform);

  const messagePoly = decompressPoly(byteDecodePoly(m, 1), 1);
  const u = [];
  for (let i = 0; i < k; i++) {
    let acc = zeroPoly();
    for (let j = 0; j < k; j++) acc = addPolys(acc, multiplyNtt(aHatT[i][j], yHat[j]));
    u.push(addPolys(inverseNttTransform(acc), e1[i]));
  }
  let vAcc = zeroPoly();
  for (let j = 0; j < k; j++) vAcc = addPolys(vAcc, multiplyNtt(tHat[j], yHat[j]));
  const v = addPolys(addPolys(inverseNttTransform(vAcc), e2), messagePoly);

  return Buffer.concat([
    ...u.map((p) => byteEncodePoly(compressPoly(p, du), du)),
    byteEncodePoly(compressPoly(v, dv), dv),
  ]);
}

function kpkeDecryptInternal(dkPke, c, params) {
  const { k, du, dv } = params;
  const sHat = [];
  for (let i = 0; i < k; i++) sHat.push(byteDecodePoly(dkPke.subarray(i * 384, (i + 1) * 384), 12));

  const uTilde = [];
  for (let i = 0; i < k; i++) {
    const start = i * 32 * du;
    uTilde.push(decompressPoly(byteDecodePoly(c.subarray(start, start + 32 * du), du), du));
  }
  const vTilde = decompressPoly(byteDecodePoly(c.subarray(32 * du * k), dv), dv);

  let acc = zeroPoly();
  for (let i = 0; i < k; i++) acc = addPolys(acc, multiplyNtt(sHat[i], nttTransform(uTilde[i])));
  const w = subPolys(vTilde, inverseNttTransform(acc));
  return byteEncodePoly(compressPoly(w, 1), 1);
}

/* --------------------------------------------------------------- ML-KEM API */

/**
 * Deterministic internal key generation from seeds d, z (FIPS 203
 * ML-KEM.KeyGen_internal). External callers should prefer mlkemKeyGen,
 * which draws fresh seeds.
 */
export function mlkemKeyGenInternal({ parameterSet = "ML-KEM-768", d, z } = {}) {
  const params = paramsFor(parameterSet);
  const dBuf = toBuffer32(d, "d");
  const zBuf = toBuffer32(z, "z");
  const { ekPke, dkPke } = kpkeKeyGenInternal(dBuf, params);
  const ek = ekPke;
  const dk = Buffer.concat([dkPke, ek, sha3_256(ek), zBuf]);
  return { parameterSet, encapsulationKey: ek, decapsulationKey: dk };
}

/** External key generation: fresh random d, z unless deterministic seeds are supplied. */
export function mlkemKeyGen({ parameterSet = "ML-KEM-768", dHex, zHex, randomBytes: rng = nodeRandomBytes } = {}) {
  const d = dHex !== undefined ? toBuffer32(dHex, "dHex") : random32(rng, "d");
  const z = zHex !== undefined ? toBuffer32(zHex, "zHex") : random32(rng, "z");
  return mlkemKeyGenInternal({ parameterSet, d, z });
}

function assertEncapsulationKeyWellFormed(ek, params) {
  const expected = mlkemSizesFor(params).encapsulationKeyLength;
  if (ek.length !== expected) throw fail("MALFORMED_ENCAPSULATION_KEY", `encapsulation key must be ${expected} bytes`);
  if (!isCanonical12(ek.subarray(0, 384 * params.k))) {
    throw fail("INVALID_ENCAPSULATION_KEY", "encapsulation key fails the FIPS 203 modulus check");
  }
}
const mlkemSizesFor = (params) => mlkemSizes(params.name);

function parameterSetForEk(ek) {
  const name = SET_BY_EK_LENGTH.get(ek.length);
  if (!name) throw fail("MALFORMED_ENCAPSULATION_KEY", `no ML-KEM parameter set has a ${ek.length}-byte encapsulation key`);
  return name;
}
function parameterSetForDk(dk) {
  const name = SET_BY_DK_LENGTH.get(dk.length);
  if (!name) throw fail("MALFORMED_DECAPSULATION_KEY", `no ML-KEM parameter set has a ${dk.length}-byte decapsulation key`);
  return name;
}

/** Encapsulate with an explicit 32-byte message (internal form; ACVP). */
export function mlkemEncapsInternal({ encapsulationKey, message } = {}) {
  const ek = toBuffer(encapsulationKey, "encapsulationKey");
  const parameterSet = parameterSetForEk(ek);
  const params = paramsFor(parameterSet);
  const m = toBuffer32(message, "message");
  const [sharedSecretK, r] = hashG(Buffer.concat([m, sha3_256(ek)]));
  const ciphertext = kpkeEncryptInternal(ek, m, r, params);
  return { parameterSet, sharedSecret: sharedSecretK, ciphertext };
}

/**
 * Encapsulate (external form): validates the encapsulation key (FIPS 203
 * 7.2 type + modulus checks, throwing on failure — ML-KEM.Encaps must not
 * run on a malformed key), then derives the message from the RNG unless
 * deterministic `messageHex` is supplied.
 */
export function mlkemEncaps({ encapsulationKey, messageHex, randomBytes: rng = nodeRandomBytes } = {}) {
  const ek = toBuffer(encapsulationKey, "encapsulationKey");
  const parameterSet = parameterSetForEk(ek);
  const params = { ...paramsFor(parameterSet), name: parameterSet };
  assertEncapsulationKeyWellFormed(ek, params);
  const m = messageHex !== undefined ? toBuffer32(messageHex, "messageHex") : random32(rng, "encapsulation message");
  return mlkemEncapsInternal({ encapsulationKey: ek, message: m });
}

function ctBytesEqual(a, b) {
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function ctSelectBytes(match, a, b) {
  const mask = match ? 0xff : 0x00;
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) out[i] = (a[i] & mask) | (b[i] & (~mask & 0xff));
  return out;
}

/** Decapsulate with explicit keys/ciphertext bytes (internal form; ACVP). */
export function mlkemDecapsInternal({ decapsulationKey, ciphertext } = {}) {
  const dk = toBuffer(decapsulationKey, "decapsulationKey");
  const parameterSet = parameterSetForDk(dk);
  const params = paramsFor(parameterSet);
  const { k } = params;
  const c = toBuffer(ciphertext, "ciphertext");
  if (c.length !== mlkemSizes(parameterSet).ciphertextLength) {
    throw fail("MALFORMED_CIPHERTEXT", `ciphertext must be ${mlkemSizes(parameterSet).ciphertextLength} bytes`);
  }
  const dkPke = dk.subarray(0, 384 * k);
  const ek = dk.subarray(384 * k, 384 * k + mlkemSizes(parameterSet).encapsulationKeyLength);
  const h = dk.subarray(384 * k + mlkemSizes(parameterSet).encapsulationKeyLength, 384 * k + mlkemSizes(parameterSet).encapsulationKeyLength + 32);
  const z = dk.subarray(dk.length - 32);

  const mPrime = kpkeDecryptInternal(dkPke, c, params);
  const [kPrime, rPrime] = hashG(Buffer.concat([mPrime, h]));
  const cPrime = kpkeEncryptInternal(ek, mPrime, rPrime, params);
  const match = ctBytesEqual(c, cPrime);
  const rejection = hashJ(Buffer.concat([z, c]));
  const sharedSecret = ctSelectBytes(match, kPrime, rejection);
  return { parameterSet, sharedSecret };
}

/**
 * Decapsulate (external form): FIPS 203 7.3 checks first — decapsulation
 * key length, ciphertext length (on every call), stored hash equals
 * H(embedded ek), and canonical encodings — throwing MlKemError on
 * malformed key material. A well-formed but tampered *ciphertext* does
 * not throw: it yields the implicit-rejection secret J(z||c), per spec.
 */
export function mlkemDecaps({ decapsulationKey, ciphertext } = {}) {
  const dk = toBuffer(decapsulationKey, "decapsulationKey");
  const parameterSet = parameterSetForDk(dk);
  const params = { ...paramsFor(parameterSet), name: parameterSet };
  const { k } = params;
  const sizes = mlkemSizes(parameterSet);
  const c = toBuffer(ciphertext, "ciphertext");
  if (c.length !== sizes.ciphertextLength) {
    throw fail("MALFORMED_CIPHERTEXT", `ciphertext must be ${sizes.ciphertextLength} bytes`);
  }
  const dkPke = dk.subarray(0, 384 * k);
  const ek = dk.subarray(384 * k, 384 * k + sizes.encapsulationKeyLength);
  const h = dk.subarray(384 * k + sizes.encapsulationKeyLength, 384 * k + sizes.encapsulationKeyLength + 32);
  if (!timingSafeEqual(h, sha3_256(ek))) {
    throw fail("DECAPSULATION_KEY_CHECK_FAILED", "stored ek hash does not match the embedded encapsulation key");
  }
  if (!isCanonical12(dkPke) || !isCanonical12(ek.subarray(0, 384 * k))) {
    throw fail("DECAPSULATION_KEY_CHECK_FAILED", "decapsulation key fails the FIPS 203 modulus check");
  }
  return mlkemDecapsInternal({ decapsulationKey: dk, ciphertext: c });
}
