/**
 * Read-only Soroban RPC client for the subscription contract.
 *
 * Zero dependencies: builds the exact read-only invoke transaction for
 * `is_subscription_active(subscriber, service_id)` by hand and simulates
 * it via JSON-RPC. The byte layout replicates @stellar/stellar-sdk
 * (verified byte-for-byte against the SDK for this call shape), but no
 * SDK is imported and nothing is ever signed or submitted — simulate
 * is read-only.
 *
 * Every failure (bad address, RPC error, timeout, unexpected reply)
 * returns null, which callers must treat as "not entitled": fail closed.
 *
 * Testnet defaults are the Pi deployment's own (see pi-apps/pi-nodejs
 * subscription.ts): RPC https://rpc.testnet.minepi.com, network
 * "Pi Testnet", subscription contract CCUF75B6...YV. All overridable
 * via PI_SUBSCRIPTION_RPC_URL / PI_SUBSCRIPTION_CONTRACT.
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function crc16Xmodem(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** Decode a Stellar StrKey (G... or C...) to its 32-byte payload. */
export function strKeyBytes(strKey) {
  if (typeof strKey !== 'string' || strKey.length !== 56) throw new TypeError('StrKey must be a 56-char string');
  const bits = [];
  let buffer = 0;
  let bitsInBuffer = 0;
  const out = [];
  for (const ch of strKey) {
    const value = BASE32_ALPHABET.indexOf(ch);
    if (value < 0) throw new TypeError('invalid StrKey character');
    buffer = (buffer << 5) | value;
    bitsInBuffer += 5;
    if (bitsInBuffer >= 8) {
      bitsInBuffer -= 8;
      out.push((buffer >>> bitsInBuffer) & 0xff);
      buffer &= (1 << bitsInBuffer) - 1;
    }
  }
  void bits;
  const raw = Buffer.from(out);
  if (raw.length !== 35) throw new TypeError('invalid StrKey length');
  const expected = crc16Xmodem(raw.subarray(0, 33));
  const actual = raw[33] | (raw[34] << 8);
  if (expected !== actual) throw new TypeError('invalid StrKey checksum');
  return Uint8Array.from(raw.subarray(1, 33));
}

const u32 = (n) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
};
const u64 = (v) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(v));
  return b;
};
const i64 = (v) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64BE(BigInt(v));
  return b;
};
function pad4(buf) {
  const rem = buf.length % 4;
  return rem ? Buffer.concat([buf, Buffer.alloc(4 - rem)]) : buf;
}

/** ScVal encoding for an ed25519 address argument (SDK-compatible). */
export function scValAddress(pubkeyBytes) {
  return Buffer.concat([u32(18), u32(0), u32(0), Buffer.from(pubkeyBytes)]);
}

/** ScVal encoding for a u64 argument. */
export function scValU64(value) {
  return Buffer.concat([u32(5), u64(value)]);
}

/**
 * Build the unsigned TransactionEnvelope (v1) invoking
 * `is_subscription_active(subscriber, service_id)` on the subscription
 * contract. `sequence` is the source account's NEXT sequence number.
 */
export function buildIsActiveTxXdr({ sourcePub, sequence, contractId, subscriberPub, serviceId, fee = 100_000 }) {
  const fn = Buffer.from('is_subscription_active', 'utf8');
  return Buffer.concat([
    u32(2), // EnvelopeTypeTx
    u32(0), Buffer.from(sourcePub), // source MuxedAccount ED25519
    u32(fee),
    i64(sequence),
    u32(1), u64(0), u64(0), // cond: TimeBounds(0, 0) — SDK setTimeout(0)
    u32(0), // memo: none
    u32(1), // operations
    u32(0), // operation source: null
    u32(24), // operation body: INVOKE_HOST_FUNCTION
    u32(0), // host function: invoke contract
    u32(1), Buffer.from(contractId), // contract address: CONTRACT + id
    u32(fn.length), pad4(fn),
    u32(2), // args
    scValAddress(subscriberPub),
    scValU64(serviceId),
    u32(0), // auth entries
    u32(0), // tx ext
    u32(0), // signatures (simulate needs none)
  ]);
}

/** Decode an ScVal bool reply (type 0 + u32; void replies are 4 bytes). */
export function decodeBoolScVal(bytes) {
  if (!bytes || bytes.length !== 8) return null;
  const type = bytes.readUInt32BE(0);
  if (type !== 0) return null;
  return bytes.readUInt32BE(4) !== 0;
}

export const SUBSCRIPTION_CONTRACT_TESTNET = 'CCUF75B6W3HRJTJD6O7OXNI72HGJ7DERZ5MUNOMFMSK23ME5GUIKPFYV';
export const SOROBAN_RPC_TESTNET = 'https://rpc.testnet.minepi.com';

/**
 * Read on-chain entitlement via simulateTransaction.
 *
 * @returns {Promise<boolean|null>} true/false from the contract, or null
 *   when the answer could not be established (fail closed upstream).
 */
export async function isSubscriptionActiveOnChain({
  subscriber,
  serviceId,
  source,
  contractId = SUBSCRIPTION_CONTRACT_TESTNET,
  rpcUrl = SOROBAN_RPC_TESTNET,
  horizonBase = 'https://api.testnet.minepi.com',
  fetchImpl = fetch,
  timeoutMs = 8000,
} = {}) {
  try {
    const subscriberPub = strKeyBytes(subscriber);
    const sourcePub = strKeyBytes(source);
    const contractPub = strKeyBytes(contractId);
    if (!Number.isSafeInteger(serviceId) || serviceId < 0) return null;

    const accountRes = await fetchImpl(`${String(horizonBase).replace(/\/+$/, '')}/accounts/${encodeURIComponent(source)}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!accountRes.ok) return null;
    const account = await accountRes.json();
    const sequence = BigInt(account.sequence) + 1n;

    const txXdr = buildIsActiveTxXdr({
      sourcePub,
      sequence,
      contractId: contractPub,
      subscriberPub,
      serviceId,
    }).toString('base64');

    const rpcRes = await fetchImpl(String(rpcUrl).replace(/\/+$/, ''), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'simulateTransaction',
        params: { transaction: txXdr },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!rpcRes.ok) return null;
    const body = await rpcRes.json();
    const result = body?.result;
    if (!result || result.error) return null;
    const first = Array.isArray(result.results) ? result.results[0] : null;
    const retvalB64 = first?.xdr ?? result.retval;
    if (typeof retvalB64 !== 'string') return null;
    return decodeBoolScVal(Buffer.from(retvalB64, 'base64'));
  } catch {
    return null;
  }
}
