pragma circom 2.0.0;

// RZKB/1 — receipt-amount binding circuit.
//
// Public:   receiptDigest[32] bytes, bindingDigest[32] bytes, ceiling (stroops)
// Private:  amount (stroops), salt[15] bytes
//
// Statement proved in zero knowledge:
//
//   SHA256(receiptDigest[32] || amount_be64[8] || salt[15]) == bindingDigest
//   amount <= ceiling
//   amount, ceiling < 2^64
//
// The message is 55 bytes, so circomlib's Sha256(440) pads it into exactly one
// 512-bit block. The amount and the salt are never public. The guard signs the
// binding digest together with the receipt digest (robot-zk-binding.js), so the
// proof is about a receipt the pinned issuer bound to that digest.

include "circomlib/circuits/sha256/sha256.circom";
include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/bitify.circom";

template ReceiptAmountBinding() {
    signal input receiptDigest[32];
    signal input bindingDigest[32];
    signal input ceiling;

    signal input amount;
    signal input salt[15];

    signal message[440];

    component receiptBits[32];
    component bindingBits[32];
    component saltBits[15];
    component amountBits = Num2Bits(64);
    component ceilingBits = Num2Bits(64);

    amountBits.in <== amount;
    ceilingBits.in <== ceiling;

    // receiptDigest (32 bytes, MSB-first bits)
    for (var i = 0; i < 32; i++) {
        receiptBits[i] = Num2Bits(8);
        receiptBits[i].in <== receiptDigest[i];
        for (var j = 0; j < 8; j++) {
            message[i * 8 + j] <== receiptBits[i].out[7 - j];
        }
    }

    // amount in stroops, big-endian (Num2Bits is little-endian)
    for (var i = 0; i < 8; i++) {
        for (var j = 0; j < 8; j++) {
            message[256 + i * 8 + j] <== amountBits.out[(7 - i) * 8 + (7 - j)];
        }
    }

    // salt (15 bytes), secret to the holder
    for (var i = 0; i < 15; i++) {
        saltBits[i] = Num2Bits(8);
        saltBits[i].in <== salt[i];
        for (var j = 0; j < 8; j++) {
            message[320 + i * 8 + j] <== saltBits[i].out[7 - j];
        }
    }

    component sha = Sha256(440);
    for (var i = 0; i < 440; i++) {
        sha.in[i] <== message[i];
    }

    // the hash must equal the guard-signed binding digest
    for (var i = 0; i < 32; i++) {
        bindingBits[i] = Num2Bits(8);
        bindingBits[i].in <== bindingDigest[i];
        for (var j = 0; j < 8; j++) {
            sha.out[i * 8 + j] === bindingBits[i].out[7 - j];
        }
    }

    // amount <= ceiling, with both range-checked to 64 bits
    component within = LessEqThan(64);
    within.in[0] <== amount;
    within.in[1] <== ceiling;
    within.out === 1;
}

component main {public [receiptDigest, bindingDigest, ceiling]} = ReceiptAmountBinding();
