// Dual-rail merchant settlement switch + CG engagement points.
//
// One mall/app signs once; every tenant (merchant) inside it carries its
// own settlement profile: who finances the customer, when the merchant
// gets paid, and in which asset/network — chosen once at registration,
// frozen into every plan, and then fully automatic.
//
//   PLATFORM_FUNDED   CoreGuard side (licensed lending partner / escrow)
//                     pays the merchant at origination — instantly by
//                     default (hybrid 80% now / 20% holdback released per
//                     settled tranche). The customer then installments
//                     with the funder, never with the merchant. Funding
//                     economics: the 250 bps merchant discount splits
//                     30% Volatility Reserve / 70% platform net (the
//                     existing planBnpl math — unchanged here).
//   MERCHANT_FUNDED   The merchant finances its own customer and receives
//                     each settled Pi tranche on its registered wallet.
//                     CoreGuard charges a volume-tiered engine fee
//                     (100 -> 75 -> 50 bps) and an optional 50 bps reserve
//                     cover premium that buys the collar floor guarantee.
//                     Zero credit risk for the platform; the merchant
//                     keeps the financing spread it used to pay a funder.
//
// Payout asset is the merchant's private choice, recorded as an
// instruction label: PI_DIRECT (Pi to the registered G-address),
// PI_THEN_PRIVATE (Pi leaves CoreGuard; conversion is the merchant's own
// off-platform act), or OFF_PLATFORM (fiat / USDT / cash / another chain
// executed by a licensed settlement partner from a signed instruction).
// CoreGuard itself never holds, converts, or promises any non-Pi asset —
// that is the compliance boundary Pi's own ecosystem rules require
// (Pi-only transactions inside the app), and it is also the sales pitch.
//
// CG Points: a deterministic, server-derived engagement ledger computed
// live from settled tranche value (never client-declared, never a stored
// counter that can drift). Merchant-funded settled volume earns 1 point
// per $1; platform-funded earns 0.1 per $1 — direct financiers are
// rewarded ten-fold, which is exactly the behavior the official Pi
// Launchpad engagement-score mechanism recognizes at token launch.
// Points are NOT a token and carry no price or listing promise.

import { canonical } from './canonical.mjs';
import { sha256hex } from './receipts.mjs';
import { reserveContributionFor } from './pi-bnpl.mjs';

export const SETTLEMENT_SWITCH_VERSION = 'cg-merchant-settlement/1';
export const INSTRUCTION_VERSION = 'cg-settlement-instruction/1';
export const CG_POINTS_VERSION = 'cg-points/1';

export const FUNDING_MODELS = Object.freeze(['PLATFORM_FUNDED', 'MERCHANT_FUNDED']);
export const PAYOUT_ASSETS = Object.freeze(['PI', 'FIAT', 'USDT', 'CASH']);

const DEFAULT_NETWORK = Object.freeze({ PI: 'PI', FIAT: 'BANK', USDT: 'TRON', CASH: 'CASH_AGENT' });
const ALLOWED_NETWORKS = Object.freeze({
  PI: Object.freeze(['PI']),
  FIAT: Object.freeze(['BANK', 'CARD', 'MOBILE_MONEY', 'EWALLET']),
  USDT: Object.freeze(['TRON', 'ETHEREUM', 'BSC', 'SOLANA', 'POLYGON', 'ARBITRUM', 'BASE']),
  CASH: Object.freeze(['CASH_AGENT']),
});
export const RESERVE_COVER_PREMIUM_BPS = 50;
export const HARD_MAX_TERM_MONTHS = 36;

/**
 * Longer terms cost more to carry, so fees rise with term length:
 * +25 bps per additional year beyond the first 12 months (cap +75).
 * At the 36-month ceiling that is +50 bps on either rail.
 */
export function termUpliftBps(termMonths) {
  const months = Number(termMonths || 0);
  if (!Number.isFinite(months) || months <= 12) return 0;
  return Math.min(75, 25 * Math.ceil((months - 12) / 12));
}
export const ENGINE_FEE_TIERS = Object.freeze([
  Object.freeze({ minSettledUsd: 0, feeBps: 100 }),
  Object.freeze({ minSettledUsd: 1000, feeBps: 75 }),
  Object.freeze({ minSettledUsd: 10000, feeBps: 50 }),
]);

function toMicro(text, field) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(text ?? '').trim());
  if (!m) throw new TypeError(`${field} must be a decimal amount`);
  return BigInt(m[1]) * 1000000n + BigInt((m[2] || '').padEnd(6, '0'));
}

function fromMicro(v) {
  const negative = v < 0n;
  const abs = negative ? -v : v;
  const whole = abs / 1000000n;
  const frac = (abs % 1000000n).toString().padStart(6, '0').replace(/0+$/, '');
  const body = frac ? `${whole}.${frac}` : `${whole}`;
  return negative && abs !== 0n ? `-${body}` : body;
}

function bpsOf(valueMicro, bps) {
  return (valueMicro * BigInt(bps) + 5000n) / 10000n; // round half up, mirrors planBnpl
}

function cleanId(value, field) {
  const text = String(value ?? '').trim().slice(0, 80);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(text)) {
    throw new TypeError(`${field} must start alphanumeric and contain only letters, digits, '.', '_' or '-' (max 80)`);
  }
  return text;
}

export function maskDestination(destination) {
  const text = String(destination ?? '');
  if (text.length <= 8) return '••••';
  return `${text.slice(0, 4)}…${text.slice(-4)}`;
}

export function fundingBadge(model) {
  return model === 'MERCHANT_FUNDED'
    ? { fundingModel: 'MERCHANT_FUNDED', badge: 'Direct Financier' }
    : model === 'PLATFORM_FUNDED'
      ? { fundingModel: 'PLATFORM_FUNDED', badge: 'Instant Settlement' }
      : { fundingModel: null, badge: null };
}

/**
 * Validate + normalize a merchant settlement profile registration.
 * `walletAddress` (from the verified Pi session) is the default PI
 * destination when the registrant does not name one explicitly.
 */
export const MALL_DEFAULT_MERCHANT_ID = '__default__';

export function normalizeSettlementProfile(body = {}, { walletAddress = null } = {}) {
  const mallId = body.mallId ? cleanId(body.mallId, 'mallId') : null;
  // A mall/app may register ONE mall-wide default profile
  // (merchantId '__default__' inside its mallId): every tenant without
  // its own profile inherits the mall's rail, payout and fees, while
  // keeping its own tenant identity in plans and instructions.
  const merchantId = body.merchantId === MALL_DEFAULT_MERCHANT_ID
    ? MALL_DEFAULT_MERCHANT_ID
    : body.merchantId ? cleanId(body.merchantId, 'merchantId') : null;
  if (!merchantId) throw new TypeError('merchantId is required (the tenant id inside the mall/app)');
  if (merchantId === MALL_DEFAULT_MERCHANT_ID && !mallId) {
    throw new TypeError('mallId is required for the mall-wide default profile (merchantId __default__)');
  }

  const model = String(body.model || 'PLATFORM_FUNDED').trim().toUpperCase();
  if (!FUNDING_MODELS.includes(model)) throw new TypeError(`model must be one of: ${FUNDING_MODELS.join(', ')}`);

  let hybridInstantPct;
  if (body.hybridInstantPct == null) {
    hybridInstantPct = model === 'PLATFORM_FUNDED' ? 80 : 0;
  } else {
    hybridInstantPct = Math.trunc(Number(body.hybridInstantPct));
    if (!Number.isFinite(Number(body.hybridInstantPct)) || hybridInstantPct < 0 || hybridInstantPct > 100) {
      throw new TypeError('hybridInstantPct must be an integer in [0, 100]');
    }
  }
  if (model === 'MERCHANT_FUNDED' && hybridInstantPct !== 0) {
    throw new TypeError('MERCHANT_FUNDED plans settle tranche-by-tranche to the merchant; hybridInstantPct must be 0 (use PLATFORM_FUNDED for an instant/hybrid payout)');
  }

  const payoutAsset = String(body.payoutAsset || 'PI').trim().toUpperCase();
  if (!PAYOUT_ASSETS.includes(payoutAsset)) throw new TypeError(`payoutAsset must be one of: ${PAYOUT_ASSETS.join(', ')}`);

  const payoutNetwork = String(body.payoutNetwork || DEFAULT_NETWORK[payoutAsset]).trim().toUpperCase();
  if (!ALLOWED_NETWORKS[payoutAsset].includes(payoutNetwork)) {
    throw new TypeError(`payoutNetwork for ${payoutAsset} must be one of: ${ALLOWED_NETWORKS[payoutAsset].join(', ')}`);
  }

  const destinationRaw = body.payoutDestination != null && String(body.payoutDestination).trim() !== '' ? String(body.payoutDestination).trim() : payoutAsset === 'PI' ? walletAddress : null;
  if (!destinationRaw) throw new TypeError(`payoutDestination is required for ${payoutAsset} payout (a PI destination may be omitted only when the Pi session carries a wallet address)`);
  let payoutDestination;
  if (payoutAsset === 'PI') {
    if (!/^G[A-Z2-7]{55}$/.test(destinationRaw)) throw new TypeError('PI payoutDestination must be a valid Pi/stellar wallet address (G…, 56 chars)');
    payoutDestination = destinationRaw;
  } else if (payoutAsset === 'USDT') {
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(destinationRaw)) throw new TypeError('USDT payoutDestination must be a wallet address of 20–80 chars on the chosen network');
    payoutDestination = destinationRaw;
  } else {
    if (destinationRaw.length < 4 || destinationRaw.length > 120 || /[\u0000-\u001f\u007f]/.test(destinationRaw)) {
      throw new TypeError(`${payoutAsset} payoutDestination must be a 4–120 char destination label`);
    }
    payoutDestination = destinationRaw;
  }

  let maxTermMonths;
  if (body.maxTermMonths == null) {
    maxTermMonths = merchantId === MALL_DEFAULT_MERCHANT_ID ? HARD_MAX_TERM_MONTHS : 12;
  } else {
    maxTermMonths = Math.trunc(Number(body.maxTermMonths));
    if (!Number.isFinite(Number(body.maxTermMonths)) || maxTermMonths < 1 || maxTermMonths > HARD_MAX_TERM_MONTHS) {
      throw new TypeError(`maxTermMonths must be an integer in [1, ${HARD_MAX_TERM_MONTHS}]`);
    }
  }

  return {
    merchantId,
    mallId,
    tenantKey: mallId ? `${mallId}/${merchantId}` : merchantId,
    model,
    maxTermMonths,
    hybridInstantPct,
    reserveCover: model === 'MERCHANT_FUNDED' && body.reserveCover === true,
    payout: { asset: payoutAsset, network: payoutNetwork, destination: payoutDestination },
  };
}

export function engineFeeBpsForSettledUsd(settledUsd) {
  const settled = Number(settledUsd || 0);
  let feeBps = ENGINE_FEE_TIERS[0].feeBps;
  for (const tier of ENGINE_FEE_TIERS) if (Number.isFinite(settled) && settled >= tier.minSettledUsd) feeBps = tier.feeBps;
  return feeBps;
}

const DISCLOSURES = [
  'CoreGuard settles in Pi only. Any fiat, USDT, cash, or other-chain payout is the merchant\'s registered preference executed off-platform (by the merchant or a licensed settlement partner) — CoreGuard never holds or converts non-Pi assets.',
  'The payout destination frozen in the issued instruction cannot be redirected after issuance; wallet rotation applies to future plans only.',
  'CG Points are an internal engagement ledger designed to map to the official Pi Launchpad engagement-score mechanism at launch. They are not a token, carry no price or listing promise, and any conversion is subject to Pi Launchpad mainnet rules.',
];

/**
 * Fee/payout preview for one plan value under a tenant profile. The
 * customer's collar terms are never changed by the profile — this only
 *itemizes where the merchant's money goes and what the platform earns.
 */
export function buildMerchantPayoutPreview({ profile, valueUsd, settledMerchantFundedUsd = '0', termMonths = null } = {}) {
  if (!profile || typeof profile !== 'object') throw new TypeError('a registered settlement profile is required');
  const total = toMicro(valueUsd, 'valueUsd');
  if (total <= 0n) throw new TypeError('valueUsd must be greater than zero');
  const platformFunded = profile.model === 'PLATFORM_FUNDED';
  const instantMicro = platformFunded ? (total * BigInt(profile.hybridInstantPct || 0)) / 100n : 0n;
  const upliftBps = termUpliftBps(termMonths || 0);
  const feeWaived = profile.partnerTier === PARTNER_TIER_FOUNDING;
  let fees;
  if (platformFunded) {
    const discountFeeBps = feeWaived ? 0 : 250 + upliftBps;
    const feeTotal = feeWaived ? 0n : bpsOf(total, discountFeeBps);
    const reserveMicro = feeWaived ? 0n : toMicro(reserveContributionFor({ valueUsd: fromMicro(total), feeBps: discountFeeBps }), 'reserveContributionUsd');
    fees = {
      kind: 'MERCHANT_DISCOUNT',
      merchantDiscountFeeBps: discountFeeBps,
      termUpliftBps: upliftBps,
      merchantDiscountFeeUsd: fromMicro(feeTotal),
      reserveContributionUsd: fromMicro(reserveMicro),
      platformNetUsd: fromMicro(feeTotal - reserveMicro),
      engineFeeUsd: '0',
      reserveCoverPremiumUsd: '0',
      feeWaived,
    };
  } else {
    const engineBps = feeWaived ? 0 : engineFeeBpsForSettledUsd(settledMerchantFundedUsd) + upliftBps;
    const engineMicro = feeWaived ? 0n : bpsOf(total, engineBps);
    const premiumMicro = profile.reserveCover ? bpsOf(total, RESERVE_COVER_PREMIUM_BPS) : 0n;
    fees = {
      kind: 'ENGINE_FEE',
      engineFeeBps: engineBps,
      termUpliftBps: upliftBps,
      engineFeeUsd: fromMicro(engineMicro),
      platformNetUsd: fromMicro(engineMicro),
      reserveCoverPremiumBps: profile.reserveCover ? RESERVE_COVER_PREMIUM_BPS : 0,
      reserveCoverPremiumUsd: fromMicro(premiumMicro),
      reserveContributionUsd: fromMicro(premiumMicro),
      merchantDiscountFeeUsd: '0',
      feeWaived,
    };
  }
  return {
    v: SETTLEMENT_SWITCH_VERSION,
    model: profile.model,
    mallId: profile.mallId || null,
    merchantId: profile.merchantId,
    tenantKey: profile.tenantKey || profile.merchantId,
    totalValueUsd: fromMicro(total),
    instantUsd: fromMicro(instantMicro),
    holdbackUsd: fromMicro(total - instantMicro),
    holdbackRelease: platformFunded ? 'PER_SETTLED_TRANCHE' : 'NOT_APPLICABLE_TRANCHES_PAY_MERCHANT_DIRECTLY',
    trancheRecipient: platformFunded ? 'FUNDER_WITH_HOLDBACK_TO_MERCHANT_PER_SETTLEMENT' : 'MERCHANT_REGISTERED_PAYOUT',
    payout: {
      asset: profile.payout.asset,
      network: profile.payout.network,
      destinationMasked: maskDestination(profile.payout.destination),
    },
    reserveCover: profile.reserveCover === true,
    termMonthsApplied: termMonths == null ? null : Math.round(Number(termMonths) * 100) / 100,
    maxTermMonths: profile.maxTermMonths ?? null,
    fees,
    pointsRatePerUsd: platformFunded ? '0.1' : '1',
    maxPointsAtFullSettlement: fromMicro(platformFunded ? total / 10n : total),
    coreGuardRail: 'PI_ONLY',
    disclosures: [...DISCLOSURES],
  };
}

const INSTRUCTION_CORE_KEYS = [
  'type', 'v', 'facilityId', 'mallId', 'merchantId', 'tenantKey', 'model',
  'hybridInstantPct', 'totalValueUsd', 'instantUsd', 'holdbackUsd',
  'payoutAsset', 'payoutNetwork', 'payoutDestination', 'reserveCover',
  'termMonthsApplied', 'fees', 'issuedAt',
];

/**
 * The binding settlement instruction frozen into a facility at
 * origination: digest-sealed over canonical JSON so any later edit
 * (destination, amounts, fees) is detectable offline.
 */
export function buildSettlementInstruction({ profile, facilityId, valueUsd, settledMerchantFundedUsd = '0', termMonths = null, issuedAt = new Date().toISOString() } = {}) {
  if (!facilityId) throw new TypeError('facilityId is required');
  const preview = buildMerchantPayoutPreview({ profile, valueUsd, settledMerchantFundedUsd, termMonths });
  const core = {
    type: INSTRUCTION_VERSION,
    v: SETTLEMENT_SWITCH_VERSION,
    facilityId: String(facilityId),
    mallId: preview.mallId,
    merchantId: preview.merchantId,
    tenantKey: preview.tenantKey,
    model: preview.model,
    hybridInstantPct: profile.hybridInstantPct || 0,
    totalValueUsd: preview.totalValueUsd,
    instantUsd: preview.instantUsd,
    holdbackUsd: preview.holdbackUsd,
    payoutAsset: profile.payout.asset,
    payoutNetwork: profile.payout.network,
    payoutDestination: profile.payout.destination,
    reserveCover: preview.reserveCover,
    termMonthsApplied: preview.termMonthsApplied,
    fees: preview.fees,
    issuedAt: String(issuedAt),
  };
  const digest = sha256hex(canonical(core));
  return {
    ...core,
    instructionId: `cgs_${digest.slice(0, 24)}`,
    digest,
    currency: 'PI_VALUE_USD_EQUIVALENT',
    coreGuardRail: 'PI_ONLY',
    // Operational (outside the sealed core): PI legs settle internally;
    // non-Pi legs await the licensed partner's signed acknowledgement.
    executionStatus: profile.payout.asset === 'PI' ? 'INTERNAL_PI_LEG' : 'AWAITING_PARTNER_EXECUTION',
    executionAckRef: null,
    acknowledgedAt: null,
    disclosures: [...DISCLOSURES],
  };
}

export function verifySettlementInstruction(instruction) {
  if (!instruction || typeof instruction !== 'object') return false;
  const core = {};
  for (const key of INSTRUCTION_CORE_KEYS) {
    if (!(key in instruction)) return false;
    core[key] = instruction[key];
  }
  try {
    return sha256hex(canonical(core)) === instruction.digest;
  } catch {
    return false;
  }
}

export const COLLAR_LEDGER_VERSION = 'cg-collar-ledger/1';
export const COLLAR_RECEIPT_VERSION = 'cg-collar-receipt/1';

const optionalDecimal = (value, field) =>
  value != null && String(value).trim() !== '' ? fromMicro(toMicro(value, field)) : null;
const optionalBandPct = (value) => {
  if (value == null || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/**
 * The calculation breakdown sealed into an installment settlement receipt:
 * the exchange rate used, the collar bounds it was clamped to, and the
 * reserve movement actually applied. This is what lets a receipt prove how
 * the settled amount was computed, not only that the payment matched it.
 */
export function buildCollarReceipt({
  collar,
  trancheValueUsd = null,
  appliedTopUpUsd = null,
  reserveBeforeUsd = null,
  reserveAfterUsd = null,
  instructionId = null,
  seq = null,
} = {}) {
  if (!collar || typeof collar !== 'object') throw new TypeError('a collar settlement is required');
  const draw = toMicro(collar.reserveDrawUsd ?? '0', 'reserveDrawUsd');
  const topUp = appliedTopUpUsd != null ? toMicro(appliedTopUpUsd, 'appliedTopUpUsd') : draw;
  if (topUp > draw) throw new TypeError('appliedTopUpUsd cannot exceed reserveDrawUsd');
  const quotedPayout = toMicro(collar.sellerPayoutUsd ?? '0', 'sellerPayoutUsd');
  if (quotedPayout < draw) throw new TypeError('sellerPayoutUsd must include the reserve top-up');
  const credit = toMicro(collar.reserveCreditUsd ?? '0', 'reserveCreditUsd');
  const residual = toMicro(collar.residualUsd ?? '0', 'residualUsd') + (draw - topUp);
  const sellerPayout = quotedPayout - draw + topUp;
  return {
    v: COLLAR_RECEIPT_VERSION,
    instructionId: instructionId ? String(instructionId) : null,
    trancheSeq: seq == null ? null : Number(seq),
    trancheValueUsd: optionalDecimal(trancheValueUsd, 'trancheValueUsd'),
    priceSource: collar.priceSource ? String(collar.priceSource) : null,
    exchangeRate: {
      referencePriceUsd: optionalDecimal(collar.referencePriceUsd, 'referencePriceUsd'),
      priceNowUsd: optionalDecimal(collar.priceNowUsd, 'priceNowUsd'),
      effectivePriceUsd: optionalDecimal(collar.effectivePriceUsd, 'effectivePriceUsd'),
    },
    collarBounds: {
      bandPct: optionalBandPct(collar.bandPct),
      floorPriceUsd: optionalDecimal(collar.floorPriceUsd, 'floorPriceUsd'),
      capPriceUsd: optionalDecimal(collar.capPriceUsd, 'capPriceUsd'),
    },
    amount: {
      piDuePi: String(collar.piDuePi ?? '0'),
      spotValueUsd: optionalDecimal(collar.spotValueUsd, 'spotValueUsd'),
      guaranteedFloorUsd: optionalDecimal(collar.guaranteedFloorUsd, 'guaranteedFloorUsd'),
      sellerPayoutUsd: fromMicro(sellerPayout),
    },
    reserveMovement: {
      reserveBeforeUsd: optionalDecimal(reserveBeforeUsd, 'reserveBeforeUsd'),
      drawRequestedUsd: fromMicro(draw),
      topUpUsd: fromMicro(topUp),
      creditUsd: fromMicro(credit),
      residualUsd: fromMicro(residual),
      reserveAfterUsd: optionalDecimal(reserveAfterUsd, 'reserveAfterUsd'),
    },
    buyerCapped: collar.buyerCapped === true,
    moonSurplusToReserve: collar.moonSurplusToReserve === true,
  };
}

/**
 * Totals are always derived from the entries, never trusted as stored data.
 * The same function builds them at settlement and recomputes them during
 * verification, so an edited total cannot pass the ledger check.
 */
function collarTotals(entries) {
  const sum = (key) => entries.reduce((total, item) => total + toMicro(item[key], key), 0n);
  return {
    tranchesSettled: entries.length,
    sellerPayoutUsd: fromMicro(sum('sellerPayoutUsd')),
    reserveTopUpUsd: fromMicro(sum('reserveTopUpUsd')),
    reserveCreditUsd: fromMicro(sum('reserveCreditUsd')),
    residualUsd: fromMicro(sum('residualUsd')),
  };
}

/**
 * Post one settled tranche's collar result onto the merchant's frozen
 * settlement instruction. The reserve top-up paid to the seller is part of
 * the merchant payout leg, not only an event. Entries are added outside the
 * sealed origination core (so the frozen instruction still verifies) and
 * carry their own digest. Re-posting the same tranche sequence replaces its
 * entry, so a retried settlement cannot double-count the top-up.
 */
export function applyCollarSettlement({
  instruction,
  tranche = {},
  collar,
  appliedTopUpUsd = null,
  reserveBeforeUsd = null,
  reserveAfterUsd = null,
  at = new Date().toISOString(),
} = {}) {
  if (!instruction || typeof instruction !== 'object' || !instruction.instructionId) {
    throw new TypeError('a settlement instruction is required');
  }
  if (!collar || typeof collar !== 'object') throw new TypeError('a collar settlement is required');
  const seq = Number(tranche.seq);
  if (!Number.isInteger(seq) || seq < 1) throw new TypeError('tranche.seq is required');
  const draw = toMicro(collar.reserveDrawUsd ?? '0', 'reserveDrawUsd');
  const topUp = appliedTopUpUsd != null ? toMicro(appliedTopUpUsd, 'appliedTopUpUsd') : draw;
  if (topUp > draw) throw new TypeError('appliedTopUpUsd cannot exceed reserveDrawUsd');
  const quotedPayout = toMicro(collar.sellerPayoutUsd ?? '0', 'sellerPayoutUsd');
  if (quotedPayout < draw) throw new TypeError('sellerPayoutUsd must include the reserve top-up');
  const credit = toMicro(collar.reserveCreditUsd ?? '0', 'reserveCreditUsd');
  // Quoted payout minus the quoted draw is what the buyer's own Pi covers.
  // The applied payout uses the top-up the reserve could actually pay.
  const sellerPayout = quotedPayout - draw + topUp;
  const residual = toMicro(collar.residualUsd ?? '0', 'residualUsd') + (draw - topUp);
  const entry = {
    seq,
    receiptId: tranche.receiptId ? String(tranche.receiptId) : null,
    trancheValueUsd: tranche.valueUsd != null ? String(tranche.valueUsd) : null,
    piDuePi: String(collar.piDuePi ?? '0'),
    // Exchange rate used for this tranche and the collar bounds it was clamped to.
    priceSource: collar.priceSource ? String(collar.priceSource) : null,
    referencePriceUsd: optionalDecimal(collar.referencePriceUsd, 'referencePriceUsd'),
    priceNowUsd: optionalDecimal(collar.priceNowUsd, 'priceNowUsd'),
    effectivePriceUsd: optionalDecimal(collar.effectivePriceUsd, 'effectivePriceUsd'),
    bandPct: optionalBandPct(collar.bandPct),
    floorPriceUsd: optionalDecimal(collar.floorPriceUsd, 'floorPriceUsd'),
    capPriceUsd: optionalDecimal(collar.capPriceUsd, 'capPriceUsd'),
    spotValueUsd: String(collar.spotValueUsd ?? '0'),
    guaranteedFloorUsd: optionalDecimal(collar.guaranteedFloorUsd, 'guaranteedFloorUsd'),
    sellerPayoutUsd: fromMicro(sellerPayout),
    // Reserve movement actually applied at settlement.
    reserveBeforeUsd: optionalDecimal(reserveBeforeUsd, 'reserveBeforeUsd'),
    reserveDrawRequestedUsd: fromMicro(draw),
    reserveTopUpUsd: fromMicro(topUp),
    reserveCreditUsd: fromMicro(credit),
    residualUsd: fromMicro(residual),
    reserveAfterUsd: optionalDecimal(reserveAfterUsd, 'reserveAfterUsd'),
    buyerCapped: collar.buyerCapped === true,
    moonSurplusToReserve: collar.moonSurplusToReserve === true,
    at: String(at),
  };
  const prior = Array.isArray(instruction.collar?.entries) ? instruction.collar.entries : [];
  const entries = prior.filter((existing) => existing.seq !== seq);
  entries.push(entry);
  entries.sort((a, b) => a.seq - b.seq);
  instruction.collar = {
    v: COLLAR_LEDGER_VERSION,
    entries,
    totals: collarTotals(entries),
    updatedAt: String(at),
    digest: sha256hex(canonical({ instructionId: instruction.instructionId, entries })),
  };
  return instruction.collar;
}

export function verifyCollarLedger(instruction) {
  const ledger = instruction?.collar;
  if (!instruction?.instructionId || !ledger || ledger.v !== COLLAR_LEDGER_VERSION || !Array.isArray(ledger.entries)) return false;
  if (!ledger.totals || typeof ledger.totals !== 'object') return false;
  try {
    if (sha256hex(canonical({ instructionId: instruction.instructionId, entries: ledger.entries })) !== ledger.digest) return false;
    // The digest covers the entries. The totals are checked by recomputing
    // them from those same entries, so editing a total alone fails here.
    const expected = collarTotals(ledger.entries);
    return (
      ledger.totals.tranchesSettled === expected.tranchesSettled &&
      ledger.totals.sellerPayoutUsd === expected.sellerPayoutUsd &&
      ledger.totals.reserveTopUpUsd === expected.reserveTopUpUsd &&
      ledger.totals.reserveCreditUsd === expected.reserveCreditUsd &&
      ledger.totals.residualUsd === expected.residualUsd
    );
  } catch {
    return false;
  }
}

/** Settled merchant-funded USD for one tenant, computed from facilities. */
export function settledValueUsdFor(facilities, { merchantId, model } = {}) {
  let micro = 0n;
  for (const f of facilities || []) {
    if (!f.bnplValueUsd) continue;
    if (merchantId && f.merchantId !== merchantId) continue;
    if (model && f.settlementModel !== model) continue;
    const total = toMicro(f.bnplValueUsd, 'bnplValueUsd');
    const count = Math.max(1, (f.tranches || []).length || 1);
    const paid = (f.tranches || []).filter((t) => t.status === 'paid').length;
    micro += (total * BigInt(paid)) / BigInt(count);
  }
  return fromMicro(micro);
}

/**
 * Founding partner program: the first FOUNDING_SLOTS settlement
 * profiles ever created pay ZERO platform fees — forever, their slot
 * never expires and never reprices. From slot 6 on, the standard rail
 * economics apply (merchant-funded engine fee tiers; platform-funded
 * merchant discount). The slot is stamped onto the profile at creation
 * (partnerTier + partnerSlot) and quoted in every preview as feeWaived.
 * CG Points still accrue for founding partners — points are engagement
 * evidence, not a fee.
 */
export const FOUNDING_SLOTS = 5;
export const PARTNER_TIER_FOUNDING = 'FOUNDING';
export const PARTNER_TIER_STANDARD = 'STANDARD';

export function partnerTierForSlot(slot) {
  return Number.isInteger(slot) && slot >= 1 && slot <= FOUNDING_SLOTS ? PARTNER_TIER_FOUNDING : PARTNER_TIER_STANDARD;
}

export function partnerProgramView(profiles = []) {
  const all = (profiles || []).slice().sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const partners = all.map((p, i) => ({
    merchantId: p.merchantId,
    mallId: p.mallId || null,
    ownerUsername: p.ownerUsername || null,
    model: p.model,
    tier: p.partnerTier || partnerTierForSlot(i + 1),
    slot: p.partnerSlot || i + 1,
    feeWaived: (p.partnerTier || partnerTierForSlot(i + 1)) === PARTNER_TIER_FOUNDING,
    createdAt: p.createdAt || null,
  }));
  const foundingUsed = partners.filter((p) => p.tier === PARTNER_TIER_FOUNDING).length;
  return {
    foundingSlotsTotal: FOUNDING_SLOTS,
    foundingSlotsUsed: foundingUsed,
    foundingSlotsLeft: Math.max(0, FOUNDING_SLOTS - foundingUsed),
    standardFromSlot: FOUNDING_SLOTS + 1,
    partners,
    note: 'First five partners pay zero platform fees forever. From partner 6, standard rail economics apply (merchant-funded engine tiers; platform-funded merchant discount). CG Points accrue for everyone.',
  };
}

/**
 * CG Points ledger, computed live from settled tranche value.
 * MERCHANT_FUNDED: 1 point per $1 settled. PLATFORM_FUNDED: 0.1 per $1.
 */
export function computeCgPoints(facilities, { merchantId = null, mallId = null } = {}) {
  let pointsMicro = 0n;
  let settledMerchantMicro = 0n;
  let settledPlatformMicro = 0n;
  let counted = 0;
  for (const f of facilities || []) {
    if (!f.bnplValueUsd) continue;
    if (f.settlementModel !== 'MERCHANT_FUNDED' && f.settlementModel !== 'PLATFORM_FUNDED') continue;
    if (merchantId && f.merchantId !== merchantId) continue;
    if (mallId && f.mallId !== mallId) continue;
    const total = toMicro(f.bnplValueUsd, 'bnplValueUsd');
    const count = Math.max(1, (f.tranches || []).length || 1);
    const paid = (f.tranches || []).filter((t) => t.status === 'paid').length;
    const settledMicro = (total * BigInt(paid)) / BigInt(count);
    if (f.settlementModel === 'MERCHANT_FUNDED') {
      settledMerchantMicro += settledMicro;
      pointsMicro += settledMicro;
    } else {
      settledPlatformMicro += settledMicro;
      pointsMicro += settledMicro / 10n;
    }
    counted += 1;
  }
  return {
    v: CG_POINTS_VERSION,
    points: fromMicro(pointsMicro),
    settledMerchantFundedUsd: fromMicro(settledMerchantMicro),
    settledPlatformFundedUsd: fromMicro(settledPlatformMicro),
    facilitiesCounted: counted,
    rates: { MERCHANT_FUNDED: '1', PLATFORM_FUNDED: '0.1' },
    note: 'Engagement ledger only — not a token, no price or listing promise. Designed to map to the official Pi Launchpad engagement-score mechanism at launch.',
  };
}
