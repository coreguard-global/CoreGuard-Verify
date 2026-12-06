/**
 * x402/2 facilitator for the Pi scheme.
 *
 * A facilitator is the neutral party that verifies a payment payload and
 * settles it. This one:
 *
 *   verify()  checks the envelope, that `accepted` is exactly the advertised
 *             requirements, the scheme/network/asset, the payee, the amount
 *             (exact: equal, upto: <= the price), the authorization window and
 *             the PIAR/1 receipt against pinned issuer keys.
 *   settle()  re-verifies, reserves the receipt id (replay protection), calls
 *             the injected settler (the Pi Platform approve/complete flow in
 *             production), and returns the settlement response.
 *
 * Settlement is injected on purpose: the facilitator never pretends to have
 * moved money. `sandboxSettler()` is for tests and the demo only and labels its
 * transaction `sandbox:`.
 *
 * `payer` is null at verify time: a Pi payer is a Pioneer account, and that
 * identity is only known to the Pi Platform at settlement. The settler may
 * return it.
 */

import { verifyReceipt, receiptId } from "../../../../piar1/packages/core/src/receipt.js";
import { createPaymentIntent } from "../../../../piar1/packages/core/src/intent.js";
import { sha256Hex } from "../../../../piar1/packages/core/src/sha256.js";
import {
  SCHEME_EXACT,
  SCHEME_UPTO,
  X402_VERSION,
  assertPaymentPayloadShape,
  normalizePaymentRequirements,
  requirementsCanonical,
  requirementsHash,
  PI_ASSET,
} from "./pi-scheme.js";

export const FACILITATOR_VERSION = "x402/2-pi/1";

function invalid(reason, extra = {}) {
  return { isValid: false, invalidReason: reason, payer: null, network: null, ...extra };
}

/** In-memory replay store. reserve() is atomic in a single process. */
export function createMemoryReplayStore() {
  const used = new Map();
  return {
    reserve(key) {
      if (used.has(key)) return false;
      used.set(key, Date.now());
      return true;
    },
    commit(key) {
      used.set(key, Date.now());
    },
    release(key) {
      used.delete(key);
    },
    has(key) {
      return used.has(key);
    },
    size() {
      return used.size;
    },
  };
}

/** Deterministic test/demo settler. NEVER moves funds. */
export function sandboxSettler() {
  return {
    async settle({ requirements, receipt }) {
      return {
        transaction: `sandbox:${sha256Hex(`${receiptId(receipt)}|${requirementsHash(requirements)}`).slice(0, 32)}`,
        payer: null,
      };
    },
  };
}

/**
 * @param {object} args
 * @param {string|string[]|object|object[]} args.issuerPublicKeys  pinned PIAR/1 keys
 * @param {object} args.settler   { settle({requirements, receipt, intent}) -> {transaction, payer} }
 * @param {object} [args.replayStore]  createMemoryReplayStore()
 * @param {number} [args.nowSeconds]   defaults to Date.now()/1000
 */
export function createFacilitator({ issuerPublicKeys, settler, replayStore = createMemoryReplayStore(), nowSeconds, signatureVerifier } = {}) {
  if (!settler || typeof settler.settle !== "function") throw new TypeError("a settler is required");

  const clock = () => (typeof nowSeconds === "function" ? nowSeconds() : nowSeconds ?? Math.floor(Date.now() / 1000));

  function verify({ paymentPayload, paymentRequirements } = {}) {
    let requirements;
    try {
      requirements = normalizePaymentRequirements(paymentRequirements);
    } catch (e) {
      return invalid("invalid_payment_requirements", { detail: e.message });
    }
    if (![SCHEME_EXACT, SCHEME_UPTO].includes(requirements.scheme)) return invalid("unsupported_scheme");
    if (requirements.asset !== PI_ASSET) return invalid("unsupported_asset", { network: requirements.network });

    try {
      assertPaymentPayloadShape(paymentPayload);
    } catch (e) {
      return invalid("invalid_envelope", { detail: e.message, network: requirements.network });
    }
    if (paymentPayload.x402Version !== X402_VERSION) return invalid("invalid_envelope");

    const acceptedCanonical = requirementsCanonical(paymentPayload.accepted);
    if (acceptedCanonical !== requirementsCanonical(requirements)) {
      return invalid("invalid_payment_requirements", { network: requirements.network });
    }

    const { receipt, intent: rawIntent } = paymentPayload.payload;
    let intent;
    try {
      intent = createPaymentIntent(rawIntent);
    } catch (e) {
      return invalid("invalid_envelope", { detail: `intent: ${e.message}`, network: requirements.network });
    }
    if (intent.network !== requirements.network) return invalid("invalid_network", { network: requirements.network });

    const prefix = `invalid_${requirements.scheme}_pi_payload`;
    if (intent.destination !== requirements.payTo) return invalid(`${prefix}_recipient_mismatch`, { network: requirements.network });

    const amount = BigInt(requirements.amount);
    const paid = BigInt(piToAtomic(intent.amount));
    if (requirements.scheme === SCHEME_EXACT ? paid !== amount : paid > amount) {
      return invalid(`${prefix}_amount_mismatch`, { network: requirements.network });
    }

    const at = clock();
    const deadline = Math.min(Number(receipt?.expiresAt ?? 0), Number(receipt?.issuedAt ?? 0) + requirements.maxTimeoutSeconds);
    if (!Number.isSafeInteger(deadline) || at > deadline) {
      return invalid(`${prefix}_authorization_expired`, { network: requirements.network });
    }

    const check = verifyReceipt({
      receipt,
      context: { network: requirements.network, intent },
      issuerPublicKeys,
      nowSeconds: at,
      signatureVerifier,
    });
    if (check.decision !== "PASS") {
      return invalid("invalid_pi_receipt", { detail: check.code, network: requirements.network });
    }

    const key = receiptId(receipt);
    if (replayStore.has(key)) return invalid("duplicate_settlement", { network: requirements.network });

    return { isValid: true, invalidReason: null, payer: null, network: requirements.network, receiptKey: key };
  }

  async function settle({ paymentPayload, paymentRequirements } = {}) {
    const requirements = (() => {
      try {
        return normalizePaymentRequirements(paymentRequirements);
      } catch {
        return null;
      }
    })();
    const network = requirements?.network ?? null;
    const checked = verify({ paymentPayload, paymentRequirements });
    if (!checked.isValid) {
      return { success: false, errorReason: checked.invalidReason, payer: null, transaction: "", network };
    }

    const key = checked.receiptKey;
    if (!replayStore.reserve(key)) {
      return { success: false, errorReason: "duplicate_settlement", payer: null, transaction: "", network };
    }
    try {
      const settled = await settler.settle({
        requirements,
        receipt: paymentPayload.payload.receipt,
        intent: paymentPayload.payload.intent,
      });
      replayStore.commit(key);
      return {
        success: true,
        errorReason: null,
        payer: settled?.payer ?? null,
        transaction: String(settled?.transaction ?? ""),
        network,
      };
    } catch (err) {
      replayStore.release(key);
      return {
        success: false,
        errorReason: err?.code ? String(err.code) : "settlement_failed",
        payer: null,
        transaction: "",
        network,
      };
    }
  }

  return { version: FACILITATOR_VERSION, verify, settle, replayStore };
}

// Pi amount -> atomic stroops (7 decimals), as a decimal string.
function piToAtomic(amount) {
  const [whole, fraction = ""] = String(amount).split(".");
  return `${whole}${fraction.padEnd(7, "0")}`.replace(/^0+(?=\d)/, "");
}

export { requirementsHash };
