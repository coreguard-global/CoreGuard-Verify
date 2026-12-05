/**
 * Pi Network chain profiles.
 *
 * Pi is Stellar-derived: Ed25519 keys, XDR envelopes, Horizon, a network
 * passphrase and CAIP-2 identifiers. These constants are the only place the
 * networks are named; adapters read them, never re-declare them.
 *
 * READ-ONLY BY DESIGN: this module contains no submit, no signing and no
 * secret. Horizon base URLs are for reads; transaction submission is a wallet
 * action and is intentionally absent.
 */

export const NETWORK_TESTNET = "pinet:testnet";
export const NETWORK_MAINNET = "pinet:mainnet";

export const PI_NETWORKS = Object.freeze({
  testnet: Object.freeze({
    id: "testnet",
    caip2: NETWORK_TESTNET,
    passphrase: "Pi Testnet",
    horizon: "https://api.testnet.minepi.com",
    mainnet: false,
    label: "Pi Testnet",
  }),
  mainnet: Object.freeze({
    id: "mainnet",
    caip2: NETWORK_MAINNET,
    passphrase: "Pi Network",
    horizon: "https://api.mainnet.minepi.com",
    mainnet: true,
    label: "Pi Mainnet",
  }),
});

const ALIASES = Object.freeze({
  testnet: "testnet",
  "pi testnet": "testnet",
  "pinet:testnet": "testnet",
  mainnet: "mainnet",
  "pi network": "mainnet",
  "pi mainnet": "mainnet",
  "pinet:mainnet": "mainnet",
});

/**
 * Resolve a network from a CAIP-2 id, a short id, or a display name.
 * @returns {{id:string,caip2:string,passphrase:string,horizon:string,mainnet:boolean,label:string}|null}
 */
export function resolveNetwork(value) {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  const id = ALIASES[key];
  return id ? PI_NETWORKS[id] : null;
}

export function requireNetwork(value) {
  const net = resolveNetwork(value);
  if (!net) {
    throw new TypeError(
      `unknown network: ${JSON.stringify(value)} (expected ${NETWORK_TESTNET} or ${NETWORK_MAINNET})`
    );
  }
  return net;
}

export function isMainnet(value) {
  return resolveNetwork(value)?.mainnet === true;
}

/** Horizon base URL, without a trailing slash. */
export function horizonBase(value) {
  return requireNetwork(value).horizon.replace(/\/+$/, "");
}

export function networkPassphrase(value) {
  return requireNetwork(value).passphrase;
}
