/**
 * Pi / Stellar StrKey helpers — NODE ONLY.
 *
 * Pi addresses are Stellar StrKey: base32(version || 32-byte key || crc16).
 * Public keys start with "G"; secret seeds start with "S". Decoding verifies
 * the version byte and the CRC before returning bytes, so a mistyped address
 * cannot silently become a different key.
 */

import { randomBytes } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const REVERSE = new Map([...ALPHABET].map((c, i) => [c, i]));
const VERSION_PUBLIC = 6 << 3; // 48 -> G
const VERSION_SEED = 18 << 3; // 144 -> S

function crc16xmodem(bytes) {
  let crc = 0x0000;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of text) {
    const idx = REVERSE.get(char);
    if (idx === undefined) throw new TypeError(`invalid base32 character: ${char}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

function encodeVersioned(version, keyBytes) {
  if (!(keyBytes instanceof Uint8Array) || keyBytes.length !== 32) {
    throw new TypeError("key must be 32 bytes");
  }
  const payload = new Uint8Array(33);
  payload[0] = version;
  payload.set(keyBytes, 1);
  const crc = crc16xmodem(payload);
  const full = new Uint8Array(35);
  full.set(payload, 0);
  full[33] = crc & 0xff;
  full[34] = (crc >>> 8) & 0xff;
  return base32Encode(full);
}

function decodeVersioned(strKey, expectedVersion) {
  if (typeof strKey !== "string") throw new TypeError("StrKey must be a string");
  const raw = base32Decode(strKey);
  if (raw.length !== 35) throw new TypeError("invalid StrKey length");
  if (raw[0] !== expectedVersion) throw new TypeError("unexpected StrKey version");
  const payload = raw.subarray(0, 33);
  const expected = crc16xmodem(payload);
  const actual = raw[33] | (raw[34] << 8);
  if (expected !== actual) throw new TypeError("invalid StrKey checksum");
  return raw.slice(1, 33);
}

export function publicKeyToStrKey(publicKeyHex) {
  if (typeof publicKeyHex !== "string" || !/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) {
    throw new TypeError("publicKeyHex must be 32 bytes of hex");
  }
  return encodeVersioned(VERSION_PUBLIC, Uint8Array.from(Buffer.from(publicKeyHex, "hex")));
}

export function strKeyToPublicKeyHex(strKey) {
  const bytes = decodeVersioned(strKey, VERSION_PUBLIC);
  return Buffer.from(bytes).toString("hex");
}

export function seedToSecretStrKey(seedHex) {
  if (typeof seedHex !== "string" || !/^[0-9a-fA-F]{64}$/.test(seedHex)) {
    throw new TypeError("seedHex must be 32 bytes of hex");
  }
  return encodeVersioned(VERSION_SEED, Uint8Array.from(Buffer.from(seedHex, "hex")));
}

export function secretStrKeyToSeedHex(secret) {
  const bytes = decodeVersioned(secret, VERSION_SEED);
  return Buffer.from(bytes).toString("hex");
}

export function isStrKeyAddress(value) {
  try {
    decodeVersioned(value, VERSION_PUBLIC);
    return true;
  } catch {
    return false;
  }
}

export function generateSeedHex() {
  return randomBytes(32).toString("hex");
}
