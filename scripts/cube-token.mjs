#!/usr/bin/env node
/**
 * Cube Energy (CUBE) — Pi TESTNET token rehearsal, per the official guide
 * https://github.com/pi-apps/pi-platform-docs/blob/master/tokens.md
 *
 * Hard safety rails:
 *  - Hardcoded to the Pi Testnet Horizon + passphrase. This script CANNOT
 *    touch mainnet; the official CUBE mainnet launch stays gated on the Pi
 *    Launchpad process (see docs/CUBE-ENERGY-ROADMAP-2027.md).
 *  - Secret seeds are read ONLY from env (CUBE_ISSUER_SECRET /
 *    CUBE_DISTRIBUTOR_SECRET). They are never printed, logged, or written.
 *  - Mint refuses to run twice: if the distributor already holds any CUBE,
 *    mint aborts unless --force is passed explicitly.
 *  - lock requires CONFIRM_LOCK=YES and is irreversible on that account.
 *
 * Usage:
 *   node scripts/cube-token.mjs addresses   # print PUBLIC addresses + pi.toml block
 *   node scripts/cube-token.mjs trustline   # distributor trusts CUBE:issuer
 *   node scripts/cube-token.mjs homedomain  # issuer sets home domain (wallet listing)
 *   node scripts/cube-token.mjs mint        # issuer mints SUPPLY to distributor (once)
 *   node scripts/cube-token.mjs lock        # lock issuer account (run LAST, irreversible)
 *   node scripts/cube-token.mjs verify      # no secrets: Horizon asset + balance check
 *
 * Order: homedomain -> trustline -> mint -> verify -> lock.
 * Wallets must exist on Pi Testnet and hold a little Test Pi for fees
 * (Pi Wallet faucet). Create both fresh wallets inside Pi Wallet and
 * switch the wallet network to Testnet before activating them.
 */

import { Horizon, Keypair, Asset, TransactionBuilder, Operation } from '@stellar/stellar-sdk';

const CODE = 'CUBE';
const SUPPLY = '200100000'; // mirrors the planned mainnet cap; TESTNET ONLY, no value
const NAME = 'CoreGuard Global';
const DESC =
  'Cube Energy (CUBE) testnet rehearsal asset for the CoreGuard Verify BNPL ecosystem. TESTNET ONLY: this asset has no value, is not the official mainnet CUBE launch, and confers no allocation, price, returns, or listing promise.';
const IMAGE = 'https://coreguard-verify.vercel.app/assets/brand/coin-g-512.png';
const HOME_DOMAIN = 'coreguard-verify.vercel.app';
const HORIZON_URL = 'https://api.testnet.minepi.com';
const PASSPHRASE = 'Pi Testnet'; // hardcoded on purpose — mainnet impossible here

const server = new Horizon.Server(HORIZON_URL);

function keypairFromEnv(name) {
  const secret = String(process.env[name] || '').trim();
  if (!secret) throw new Error(`${name} is not set (secret seeds come from env only, never chat/flags)`);
  if (!/^S[A-Z2-7]{55}$/.test(secret)) throw new Error(`${name} does not look like a Stellar secret seed`);
  return Keypair.fromSecret(secret);
}

async function baseFee() {
  const latest = await server.ledgers().order('desc').limit(1).call();
  return latest.records[0].base_fee_in_stroops;
}

async function submit(builder, signer, label) {
  const tx = builder.build();
  tx.sign(signer);
  const result = await server.submitTransaction(tx);
  console.log(`${label}: hash=${result.hash} ledger=${result.ledger}`);
  return result;
}

async function addresses() {
  const issuer = keypairFromEnv('CUBE_ISSUER_SECRET');
  const distributor = keypairFromEnv('CUBE_DISTRIBUTOR_SECRET');
  console.log(`ISSUER_PUBLIC=${issuer.publicKey()}`);
  console.log(`DISTRIBUTOR_PUBLIC=${distributor.publicKey()}`);
  console.log('\npi.toml block (paste into web/public/.well-known/pi.toml, then rebuild+redeploy):');
  console.log('[[CURRENCIES]]');
  console.log(`code="${CODE}"`);
  console.log(`issuer="${issuer.publicKey()}"`);
  console.log(`name="${NAME}"`);
  console.log(`desc="${DESC}"`);
  console.log(`image="${IMAGE}"`);
}

async function trustline() {
  const issuer = keypairFromEnv('CUBE_ISSUER_SECRET');
  const distributor = keypairFromEnv('CUBE_DISTRIBUTOR_SECRET');
  const asset = new Asset(CODE, issuer.publicKey());
  const account = await server.loadAccount(distributor.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: await baseFee(),
    networkPassphrase: PASSPHRASE,
    timebounds: await server.fetchTimebounds(90),
  }).addOperation(Operation.changeTrust({ asset, limit: undefined }));
  await submit(tx, distributor, 'trustline created');
}

async function homedomain() {
  const issuer = keypairFromEnv('CUBE_ISSUER_SECRET');
  const account = await server.loadAccount(issuer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: await baseFee(),
    networkPassphrase: PASSPHRASE,
    timebounds: await server.fetchTimebounds(90),
  }).addOperation(Operation.setOptions({ homeDomain: HOME_DOMAIN }));
  await submit(tx, issuer, 'home domain set');
  console.log(`Pi Server will resolve https://${HOME_DOMAIN}/.well-known/pi.toml for wallet listing.`);
}

async function mint() {
  const force = process.argv.includes('--force');
  const issuer = keypairFromEnv('CUBE_ISSUER_SECRET');
  const distributor = keypairFromEnv('CUBE_DISTRIBUTOR_SECRET');
  const asset = new Asset(CODE, issuer.publicKey());
  const distAccount = await server.loadAccount(distributor.publicKey());
  const existing = distAccount.balances.find(
    (b) => b.asset_code === CODE && b.asset_issuer === issuer.publicKey()
  );
  if (existing && Number(existing.balance) > 0 && !force) {
    throw new Error(
      `distributor already holds ${existing.balance} ${CODE} — refusing to mint twice (pass --force only if you truly mean it)`
    );
  }
  const issuerAccount = await server.loadAccount(issuer.publicKey());
  const tx = new TransactionBuilder(issuerAccount, {
    fee: await baseFee(),
    networkPassphrase: PASSPHRASE,
    timebounds: await server.fetchTimebounds(90),
  }).addOperation(
    Operation.payment({ destination: distributor.publicKey(), asset, amount: SUPPLY })
  );
  await submit(tx, issuer, `minted ${SUPPLY} ${CODE} (TESTNET rehearsal, no value)`);
}

async function lock() {
  if (process.env.CONFIRM_LOCK !== 'YES') {
    throw new Error('lock is irreversible: set CONFIRM_LOCK=YES only after mint + verify are done');
  }
  const issuer = keypairFromEnv('CUBE_ISSUER_SECRET');
  const account = await server.loadAccount(issuer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: await baseFee(),
    networkPassphrase: PASSPHRASE,
    timebounds: await server.fetchTimebounds(90),
  }).addOperation(
    Operation.setOptions({ masterWeight: 0, lowThreshold: 0, medThreshold: 0, highThreshold: 0 })
  );
  await submit(tx, issuer, 'issuer account LOCKED (no further minting possible from it)');
}

async function verify() {
  const issuerPub = String(process.env.CUBE_ISSUER_PUBLIC || '').trim();
  if (!/^G[A-Z2-7]{55}$/.test(issuerPub)) {
    throw new Error('CUBE_ISSUER_PUBLIC (G... public address) is required for verify');
  }
  const url = `${HORIZON_URL}/assets?asset_code=${CODE}&asset_issuer=${encodeURIComponent(issuerPub)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Horizon assets lookup failed: HTTP ${res.status}`);
  const data = await res.json();
  const records = data?._embedded?.records || [];
  if (!records.length) {
    console.log(`No ${CODE} asset found yet for issuer ${issuerPub} (mint has not happened, or wrong issuer).`);
    return;
  }
  const rec = records[0];
  console.log(`asset=${rec.asset_code}:${rec.asset_issuer}`);
  console.log(`toml_href=${rec._links?.toml?.href || '(empty — home domain/pi.toml not live yet)'}`);
  console.log(`accounts=${JSON.stringify(rec.accounts || {})}`);
  const distPub = String(process.env.CUBE_DISTRIBUTOR_PUBLIC || '').trim();
  if (/^G[A-Z2-7]{55}$/.test(distPub)) {
    const acct = await server.loadAccount(distPub).catch(() => null);
    const bal = acct?.balances?.find((b) => b.asset_code === CODE && b.asset_issuer === issuerPub);
    console.log(`distributor_balance=${bal ? bal.balance : '0 (no trustline/balance yet)'}`);
  }
  const issuerAcct = await server.loadAccount(issuerPub).catch(() => null);
  console.log(`issuer_home_domain=${issuerAcct?.home_domain || '(not set)'}`);
}

const steps = { addresses, trustline, homedomain, mint, lock, verify };
const step = process.argv[2];
if (!steps[step]) {
  console.error(`usage: node scripts/cube-token.mjs <${Object.keys(steps).join('|')}>`);
  process.exit(2);
}
steps[step]().catch((err) => {
  console.error(`cube-token ${step} failed: ${err?.message || err}`);
  process.exit(1);
});
