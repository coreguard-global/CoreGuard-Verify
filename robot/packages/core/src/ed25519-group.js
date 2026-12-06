// Fast ed25519 group arithmetic for the ZK range proof: extended twisted
// Edwards coordinates (X : Y : Z : T), one modular inversion per conversion.
// Formulas: Hisil–Wong–Carter–Dawson, as used by RFC 8032 implementations.

const Q = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;

export const mod = (value) => {
  const result = value % Q;
  return result >= 0n ? result : result + Q;
};
export const modL = (value) => {
  const result = value % L;
  return result >= 0n ? result : result + L;
};

const pow = (base, exponent) => {
  let result = 1n;
  let b = mod(base);
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % Q;
    b = (b * b) % Q;
    e >>= 1n;
  }
  return result;
};
export const inv = (value) => pow(value, Q - 2n);

const D = mod(-121665n * inv(121666n));
const SQRT_M1 = pow(2n, (Q - 1n) / 4n);

function xrecover(y) {
  const yy = mod(y);
  const xx = mod((yy * yy - 1n) * inv(mod(D * yy * yy + 1n)));
  let x = pow(xx, (Q + 3n) / 8n);
  if (mod(x * x - xx) !== 0n) x = mod(x * SQRT_M1);
  if (x & 1n) x = Q - x;
  return x;
}

const BY = mod(4n * inv(5n));
const BX = xrecover(BY);

/** Affine [x, y] -> extended [X, Y, Z, T]. */
export function toExtended([x, y]) {
  return [x, y, 1n, mod(x * y)];
}

/** Extended -> affine [x, y]. */
export function toAffine([X, Y, Z]) {
  const zinv = inv(Z);
  return [mod(X * zinv), mod(Y * zinv)];
}

export function extAdd(p, q) {
  const [X1, Y1, Z1, T1] = p;
  const [X2, Y2, Z2, T2] = q;
  const A = mod((Y1 - X1) * (Y2 - X2));
  const B = mod((Y1 + X1) * (Y2 + X2));
  const C = mod(T1 * 2n * D * T2);
  const Dd = mod(Z1 * 2n * Z2);
  const E = mod(B - A);
  const F = mod(Dd - C);
  const G = mod(Dd + C);
  const Hh = mod(B + A);
  return [mod(E * F), mod(G * Hh), mod(F * G), mod(E * Hh)];
}

export function extDouble(p) {
  const [X1, Y1, Z1] = p;
  const A = mod(X1 * X1);
  const B = mod(Y1 * Y1);
  const C = mod(2n * Z1 * Z1);
  const Hh = mod(A + B);
  const E = mod(Hh - mod((X1 + Y1) * (X1 + Y1)));
  const G = mod(A - B);
  const F = mod(C + G);
  return [mod(E * F), mod(G * Hh), mod(F * G), mod(E * Hh)];
}

export function extMul(point, scalar) {
  let result = [0n, 1n, 1n, 0n];
  let addend = point;
  let e = scalar;
  while (e > 0n) {
    if (e & 1n) result = extAdd(result, addend);
    addend = extDouble(addend);
    e >>= 1n;
  }
  return result;
}

export function extNeg([X, Y, Z, T]) {
  return [mod(-X), Y, Z, mod(-T)];
}

const IDENTITY = [0n, 1n, 1n, 0n];

export function extEquals(p, q) {
  const [X1, Y1, Z1] = p;
  const [X2, Y2, Z2] = q;
  return mod(X1 * Z2) === mod(X2 * Z1) && mod(Y1 * Z2) === mod(Y2 * Z1);
}

export function isIdentity(p) {
  return extEquals(p, IDENTITY);
}

export function onCurveAffine([x, y]) {
  return mod(-x * x + y * y - 1n - D * x * x * y * y) === 0n;
}

export const BASE = toExtended([BX, BY]);

export function encodePoint(extPoint) {
  const [x, y] = toAffine(extPoint);
  const bytes = Buffer.from(y.toString(16).padStart(64, "0"), "hex").reverse();
  if (x & 1n) bytes[31] |= 0x80;
  return bytes.toString("hex");
}

export function decodePoint(hex) {
  if (typeof hex !== "string" || !/^[0-9a-f]{64}$/.test(hex)) throw new TypeError("point must be 32 bytes of lowercase hex");
  const bytes = Buffer.from(hex, "hex");
  const sign = (bytes[31] >> 7) & 1;
  bytes[31] &= 0x7f;
  const y = BigInt("0x" + Buffer.from(bytes).reverse().toString("hex"));
  if (y >= Q) throw new TypeError("point y is out of range");
  let x = xrecover(y);
  if (Number(x & 1n) !== sign) x = Q - x;
  const affine = [x, y];
  if (!onCurveAffine(affine)) throw new TypeError("point is not on the curve");
  return toExtended(affine);
}

export { Q, L, D, BX, BY };
