import test from "node:test";
import assert from "node:assert/strict";

import { verifyExecution } from "../packages/pi/src/verify-onchain.js";
import { issueReceipt } from "../packages/core/src/receipt.js";
import { createPaymentPolicy } from "../packages/core/src/policy.js";
import { makeFixture, makeTx, paymentOp, NOW } from "./fixtures.js";

const HASH = "a".repeat(64);

function fakeHorizon(tx, payments = [], { notFound = false, throws = null, network = "pinet:testnet" } = {}) {
  return {
    network,
    async getTransaction(hash) {
      if (throws) throw new Error(throws);
      if (notFound) return { found: false, tx: null, status: 404 };
      return { found: true, tx: { ...tx, hash }, status: 200 };
    },
    async getTransactionPayments() {
      return payments;
    },
  };
}

function baseArgs(fx, overrides = {}) {
  return {
    receipt: fx.receipt,
    context: fx.context,
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW + 30,
    txHash: HASH,
    ...overrides,
  };
}

test("execution PASSes when the ledger payment matches the receipt", async () => {
  const fx = makeFixture();
  const tx = makeTx({ hash: HASH, memo: "order-1", memoType: "text" });
  const verdict = await verifyExecution(
    baseArgs(fx, {
      horizon: fakeHorizon(tx, [paymentOp({ to: fx.destination })]),
    })
  );

  assert.equal(verdict.decision, "PASS");
  assert.equal(verdict.code, null);
  assert.equal(verdict.executionProof, "HORIZON_TX");
  assert.equal(verdict.execution.txHash, HASH);
  assert.equal(verdict.execution.ledger, 123456);
  assert.equal(verdict.execution.successful, true);
  assert.equal(verdict.execution.network, "pinet:testnet");
  assert.ok(verdict.checks.some((c) => c.id === "PAYMENT_OBSERVED" && c.ok));
  assert.equal(verdict.offline.decision, "PASS");
});

test("a malformed or invalid receipt never reaches Horizon", async () => {
  const fx = makeFixture();
  let called = false;
  const horizon = {
    network: "pinet:testnet",
    async getTransaction() {
      called = true;
      return { found: true, tx: makeTx({ hash: HASH }) };
    },
    async getTransactionPayments() {
      return [];
    },
  };

  const tampered = await verifyExecution(
    baseArgs(fx, {
      context: { network: "testnet", intent: { ...fx.intent, amount: "1.6" } },
      horizon,
    })
  );
  assert.equal(tampered.decision, "BLOCK");
  assert.equal(tampered.code, "BINDING_MISMATCH");
  assert.equal(tampered.execution, null);
  assert.equal(tampered.executionProof, "NOT_INCLUDED");

  const noReceipt = await verifyExecution(baseArgs(fx, { receipt: null, horizon }));
  assert.equal(noReceipt.decision, "BLOCK");
  assert.equal(noReceipt.code, "MALFORMED_RECEIPT");
  assert.equal(called, false);
});

test("missing or unreadable ledger state is HOLD, never PASS", async () => {
  const fx = makeFixture();
  const notFound = await verifyExecution(baseArgs(fx, { horizon: fakeHorizon(null, [], { notFound: true }) }));
  assert.equal(notFound.decision, "HOLD");
  assert.equal(notFound.code, "EXECUTION_NOT_FOUND");
  assert.equal(notFound.executionProof, "NOT_INCLUDED");

  const unavailable = await verifyExecution(baseArgs(fx, { horizon: fakeHorizon(null, [], { throws: "network down" }) }));
  assert.equal(unavailable.decision, "HOLD");
  assert.equal(unavailable.code, "HORIZON_UNAVAILABLE");
  assert.match(unavailable.reasons[0].message, /network down/);

  const wrongNetwork = await verifyExecution(
    baseArgs(fx, { horizon: fakeHorizon(makeTx({ hash: HASH }), [], { network: "pinet:mainnet" }) })
  );
  assert.equal(wrongNetwork.decision, "BLOCK");
  assert.equal(wrongNetwork.code, "NETWORK_MISMATCH");
});

test("transaction identity and success are checked before content", async () => {
  const fx = makeFixture();

  const badHash = await verifyExecution(
    baseArgs(fx, {
      horizon: {
        network: "pinet:testnet",
        async getTransaction() {
          return { found: true, tx: { ...makeTx({ hash: HASH }), hash: "b".repeat(64) } };
        },
        async getTransactionPayments() {
          return [];
        },
      },
    })
  );
  assert.equal(badHash.code, "TX_HASH_MISMATCH");

  const failed = await verifyExecution(
    baseArgs(fx, { horizon: fakeHorizon(makeTx({ hash: HASH, successful: false })) })
  );
  assert.equal(failed.code, "EXECUTION_FAILED");

  const invalidHash = await verifyExecution(baseArgs(fx, { txHash: "not-a-hash" }));
  assert.equal(invalidHash.code, "MALFORMED_INPUT");
  assert.equal(invalidHash.decision, "BLOCK");

  const noTime = await verifyExecution(
    baseArgs(fx, { horizon: fakeHorizon(makeTx({ hash: HASH, createdAt: "not a date" })) })
  );
  assert.equal(noTime.decision, "HOLD");
  assert.equal(noTime.code, "EXECUTION_TIME_UNKNOWN");
});

test("execution must fall inside the authorization window", async () => {
  const fx = makeFixture();

  const before = await verifyExecution(
    baseArgs(fx, {
      horizon: fakeHorizon(makeTx({ hash: HASH, createdAt: new Date((NOW - 300) * 1000).toISOString() }), [
        paymentOp({ to: fx.destination }),
      ]),
    })
  );
  assert.equal(before.code, "EXECUTION_BEFORE_WINDOW");

  const after = await verifyExecution(
    baseArgs(fx, {
      horizon: fakeHorizon(makeTx({ hash: HASH, createdAt: new Date((NOW + 900) * 1000).toISOString() }), [
        paymentOp({ to: fx.destination }),
      ]),
    })
  );
  assert.equal(after.code, "EXECUTION_AFTER_WINDOW");

  const badGrace = await verifyExecution(
    baseArgs(fx, {
      executionGraceSeconds: -1,
      horizon: fakeHorizon(makeTx({ hash: HASH }), [paymentOp({ to: fx.destination })]),
    })
  );
  assert.equal(badGrace.code, "MALFORMED_INPUT");
});

test("memo and payment operations are matched exactly", async () => {
  const fx = makeFixture();

  const noMemo = await verifyExecution(
    baseArgs(fx, { horizon: fakeHorizon(makeTx({ hash: HASH, memo: "wrong", memoType: "text" }), [paymentOp({ to: fx.destination })]) })
  );
  assert.equal(noMemo.code, "MEMO_MISMATCH");

  // No authorized memo: the payment id is the only acceptable text memo.
  const emptyMemo = makeFixture({ memo: "" });
  const unexpectedMemo = await verifyExecution(
    baseArgs(emptyMemo, {
      horizon: fakeHorizon(makeTx({ hash: HASH, memo: "someone-else", memoType: "text" }), [paymentOp({ to: emptyMemo.destination })]),
    })
  );
  assert.equal(unexpectedMemo.code, "MEMO_MISMATCH");

  const paymentIdMemo = await verifyExecution(
    baseArgs(emptyMemo, {
      horizon: fakeHorizon(makeTx({ hash: HASH, memo: emptyMemo.intent.paymentId, memoType: "text" }), [paymentOp({ to: emptyMemo.destination })]),
    })
  );
  assert.equal(paymentIdMemo.decision, "PASS");

  const wrongAmount = await verifyExecution(
    baseArgs(fx, { horizon: fakeHorizon(makeTx({ hash: HASH, memo: "order-1", memoType: "text" }), [paymentOp({ to: fx.destination, amount: "1.6" })]) })
  );
  assert.equal(wrongAmount.decision, "HOLD");
  assert.equal(wrongAmount.code, "PAYMENT_NOT_OBSERVED");

  const wrongDestination = await verifyExecution(
    baseArgs(fx, {
      horizon: fakeHorizon(makeTx({ hash: HASH, memo: "order-1", memoType: "text" }), [
        paymentOp({ to: fx.issuerPublicKeys[0] }),
      ]),
    })
  );
  assert.equal(wrongDestination.code, "PAYMENT_NOT_OBSERVED");

  const nonNative = await verifyExecution(
    baseArgs(fx, {
      horizon: fakeHorizon(makeTx({ hash: HASH, memo: "order-1", memoType: "text" }), [
        paymentOp({ to: fx.destination, assetType: "credit_alphanum4" }),
      ]),
    })
  );
  assert.equal(nonNative.code, "PAYMENT_NOT_OBSERVED");
});

test("XDR receipts compare the ledger envelope byte-exactly", async () => {
  const fx = makeFixture();
  const bytes = Buffer.alloc(160);
  bytes.writeUInt32BE(2, 0);
  const xdr = bytes.toString("base64");
  const policy = createPaymentPolicy({ amountMax: "2", destination: "*", maxTtlSeconds: "600" });
  const issued = issueReceipt({
    network: "testnet",
    xdr,
    policy,
    issuer: fx.issuer,
    nowSeconds: NOW,
    ttlSeconds: 600,
  });
  assert.equal(issued.ok, true);

  const args = {
    receipt: issued.receipt,
    context: { network: "testnet", xdr },
    issuerPublicKeys: fx.issuerPublicKeys,
    nowSeconds: NOW + 30,
    txHash: HASH,
  };

  const pass = await verifyExecution({
    ...args,
    horizon: fakeHorizon(makeTx({ hash: HASH, envelopeXdr: xdr })),
  });
  assert.equal(pass.decision, "PASS");
  assert.equal(pass.executionProof, "HORIZON_TX");
  assert.ok(pass.checks.some((c) => c.id === "XDR_BINDING_MISMATCH" && c.ok));

  const mismatch = await verifyExecution({
    ...args,
    horizon: fakeHorizon(makeTx({ hash: HASH, envelopeXdr: Buffer.alloc(160, 1).toString("base64") })),
  });
  assert.equal(mismatch.decision, "BLOCK");
  assert.equal(mismatch.code, "XDR_BINDING_MISMATCH");

  const missing = await verifyExecution({
    ...args,
    horizon: fakeHorizon(makeTx({ hash: HASH, envelopeXdr: null })),
  });
  assert.equal(missing.decision, "HOLD");
  assert.equal(missing.code, "ENVELOPE_NOT_OBSERVED");
});

test("the transaction hash is recomputed from the envelope", async () => {
  const fx = makeFixture();
  // Real Pi testnet transaction (public chain data), read from Horizon.
  const REAL_HASH = "210f95b92089edc709383efcc3da64f5612c5274a278af2b3c28158ce0d2198e";
  const REAL_ENVELOPE =
    "AAAAAgAAAAC6YU/B+blfQBbBnr9QklVTdjnoyT0M3/xLWg79icrQYQABhqABqxt+AAAAEQAAAAEAAAAAAAAAAAAAAABrFCi2AAAAAQAAABxkTnZOT3JmdnJqd25YNjhDM09qbmh4TVdDT2poAAAAAQAAAAAAAAABAAAAADoYYctn5eP8RI9833FgpGTWo0gccHWkK3CcxfIsXtQnAAAAAAAAAAABMMy0AAAAAAAAAAGJytBhAAAAQHlumwS62qxUj/ttUccidBOtN8sPR4h3Cdwc84VHFEE5EzQKkpT3Ss543EQZVpY0LTSjX9a2g4eeAt+a5ox//Qs=";

  const okVerdict = await verifyExecution(
    baseArgs(fx, {
      txHash: REAL_HASH,
      horizon: fakeHorizon(makeTx({ hash: REAL_HASH, envelopeXdr: REAL_ENVELOPE }), [paymentOp({ to: fx.destination })]),
    })
  );
  const okCheck = okVerdict.checks.find((c) => c.id === "TX_HASH_ENVELOPE");
  assert.ok(okCheck && okCheck.ok, "the real Pi testnet envelope hashes to its transaction hash");

  const i = 10;
  const tampered = REAL_ENVELOPE.slice(0, i) + (REAL_ENVELOPE[i] === "A" ? "B" : "A") + REAL_ENVELOPE.slice(i + 1);
  const badVerdict = await verifyExecution(
    baseArgs(fx, {
      txHash: REAL_HASH,
      horizon: fakeHorizon(makeTx({ hash: REAL_HASH, envelopeXdr: tampered }), [paymentOp({ to: fx.destination })]),
    })
  );
  assert.equal(badVerdict.decision, "BLOCK");
  assert.equal(badVerdict.code, "TX_HASH_ENVELOPE");
});
