#!/usr/bin/env python3
"""Independent PIAR/1 v1 verifier — Python standard library only.

This file is a second implementation, written against `v1/FREEZE.md`, not a port
of the JavaScript. It shares no code and no dependencies with it: canonical JSON,
SHA-256, Ed25519 verification and every rule are implemented here. Its output
must be byte-identical (as canonical JSON) to the JS verifier for every vector:

    python3 piar1/conformance/verify_piar1.py piar1/conformance/v1/vectors.json > py.json

A PASS proves authorization for exactly one intent. It never proves execution:
every result carries executionProof "NOT_INCLUDED".
"""

from __future__ import annotations

import hashlib
import json
import re
import sys

RECEIPT_VERSION = "PIAR/1"
RECEIPT_SCOPE = "PI_PAYMENT_AUTHORIZATION"
RECEIPT_DOMAIN = "PIAR/1:RECEIPT"
EXECUTION_PROOF = "NOT_INCLUDED"
MAX_TTL = 86400

CORE_FIELDS = ["v", "scope", "network", "binding", "policy", "issuedAt", "expiresAt", "issuer"]
RECEIPT_FIELDS = CORE_FIELDS + ["digest", "signature"]
INTENT_FIELDS = ["v", "network", "paymentId", "amount", "asset", "destination", "memo"]
POLICY_FIELDS = ["v", "purpose", "asset", "amountMax", "destination", "maxTtlSeconds"]

HEX64 = re.compile(r"^[0-9a-f]{64}$")
HEX128 = re.compile(r"^[0-9a-f]{128}$")
AMOUNT_RE = re.compile(r"^(0|[1-9]\d*)(\.\d{1,7})?$")
PAYMENT_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
PI_ADDRESS_RE = re.compile(r"^G[A-Z2-7]{55}$")
CONTROL_RE = re.compile(r"[\u0000-\u001f\u007f]")
DEC_UINT_RE = re.compile(r"^\d+$")
UINT256_MAX = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF


# --------------------------------------------------------------------- errors


class PiarError(Exception):
    """A refused input, carrying the exact message the JS side prints."""


# ------------------------------------------------------------ canonical JSON


def _utf16_sort_key(text: str) -> bytes:
    # JS sorts object keys by UTF-16 code units, not by code point.
    return text.encode("utf-16-be", "surrogatepass")


def _json_string(value: str) -> str:
    # json.dumps matches JSON.stringify for the strings PIAR/1 allows: both escape
    # the same control characters, both keep non-ASCII as UTF-8.
    return json.dumps(value, ensure_ascii=False)


def canonical(value) -> str:
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return _json_string(value)
    if isinstance(value, int):
        if abs(value) > 2**53 - 1:
            raise PiarError("canonicalJson: unsafe integer; pass large integers as decimal strings")
        return str(value)
    if isinstance(value, float):
        raise PiarError("canonicalJson: only integers are allowed; money must be a decimal string")
    if isinstance(value, list):
        return "[" + ",".join(canonical(item) for item in value) + "]"
    if isinstance(value, dict):
        parts = []
        for key in sorted(value.keys(), key=_utf16_sort_key):
            if not isinstance(key, str):
                raise PiarError('canonicalJson: unsupported value type "object"')
            parts.append(_json_string(key) + ":" + canonical(value[key]))
        return "{" + ",".join(parts) + "}"
    raise PiarError(f'canonicalJson: unsupported value type "{type(value).__name__}"')


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def domain_digest(domain: str, value) -> str:
    data = domain.encode("utf-8") + b"\x00" + canonical(value).encode("utf-8")
    return hashlib.sha256(data).hexdigest()


def receipt_core(receipt: dict) -> dict:
    return {field: receipt.get(field) for field in CORE_FIELDS}


def receipt_canonical(receipt: dict) -> str:
    return canonical(receipt_core(receipt))


# ------------------------------------------------------------- Ed25519 (RFC 8032)

_P = 2**255 - 19
_L = 2**252 + 27742317777372353535851937790883648493
_D = -121665 * pow(121666, _P - 2, _P) % _P
_SQRT_M1 = pow(2, (_P - 1) // 4, _P)


def _inv(x):
    return pow(x, _P - 2, _P)


def _add(P, Q):
    A = (P[1] - P[0]) * (Q[1] - Q[0]) % _P
    B = (P[1] + P[0]) * (Q[1] + Q[0]) % _P
    C = 2 * P[3] * Q[3] * _D % _P
    Dv = 2 * P[2] * Q[2] % _P
    E, F, G, H = B - A, Dv - C, Dv + C, B + A
    return (E * F % _P, G * H % _P, F * G % _P, E * H % _P)


def _mul(s, P):
    Q = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            Q = _add(Q, P)
        P = _add(P, P)
        s >>= 1
    return Q


def _recover_x(y, sign):
    if y >= _P:
        return None
    x2 = (y * y - 1) * _inv(_D * y * y + 1)
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (_P + 3) // 8, _P)
    if (x * x - x2) % _P != 0:
        x = x * _SQRT_M1 % _P
    if (x * x - x2) % _P != 0:
        return None
    if (x & 1) != sign:
        x = _P - x
    return x


_GY = 4 * _inv(5) % _P
_GX = _recover_x(_GY, 0)
_G = (_GX, _GY, 1, _GX * _GY % _P)


def _decode_point(data: bytes):
    if len(data) != 32:
        return None
    value = int.from_bytes(data, "little")
    sign = value >> 255
    y = value & ((1 << 255) - 1)
    x = _recover_x(y, sign)
    if x is None:
        return None
    return (x, y, 1, x * y % _P)


def ed25519_verify(public_key_hex: str, message: bytes, signature_hex: str) -> bool:
    try:
        key = bytes.fromhex(public_key_hex)
        signature = bytes.fromhex(signature_hex)
    except ValueError:
        return False
    if len(key) != 32 or len(signature) != 64:
        return False
    A = _decode_point(key)
    if A is None:
        return False
    R = _decode_point(signature[:32])
    if R is None:
        return False
    S = int.from_bytes(signature[32:], "little")
    if S >= _L:
        return False
    h = int.from_bytes(hashlib.sha512(signature[:32] + key + message).digest(), "little") % _L
    left = _mul(S, _G)
    right = _add(R, _mul(h, A))
    # Projective -> affine before comparing; multiplying by Z is not normalizing.
    lz = _inv(left[2])
    rz = _inv(right[2])
    a = (left[0] * lz % _P, left[1] * lz % _P)
    b = (right[0] * rz % _P, right[1] * rz % _P)
    return a == b


# ---------------------------------------------------------------- normalizers


def is_plain_object(value) -> bool:
    return isinstance(value, dict)


def is_non_negative_safe_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 2**53 - 1


def normalize_pi_amount(value) -> str:
    if not isinstance(value, str):
        raise PiarError("amount must be a decimal string (JS Numbers are not accepted for money)")
    if not AMOUNT_RE.match(value):
        raise PiarError(
            f"invalid Pi amount {json.dumps(value)}: expected a positive decimal with at most 7 fractional digits"
        )
    whole, _, fraction = value.partition(".")
    trimmed = fraction.rstrip("0")
    return f"{whole}.{trimmed}" if trimmed else whole


def amount_to_stroops(amount: str) -> int:
    normalized = normalize_pi_amount(amount)
    whole, _, fraction = normalized.partition(".")
    return int(whole) * 10**7 + int((fraction + "0000000")[:7])


def is_positive_pi_amount(amount: str) -> bool:
    try:
        return amount_to_stroops(amount) > 0
    except PiarError:
        return False


def is_canonical_uint_string(value) -> bool:
    if not isinstance(value, str):
        return False
    if not DEC_UINT_RE.match(value):
        return False
    if len(value) > 1 and value.startswith("0"):
        return False
    try:
        return int(value) <= UINT256_MAX
    except ValueError:
        return False


def is_pi_address(value) -> bool:
    return isinstance(value, str) and PI_ADDRESS_RE.match(value) is not None


def resolve_network(value):
    if not isinstance(value, str):
        return None
    aliases = {
        "testnet": "pinet:testnet",
        "pi testnet": "pinet:testnet",
        "pinet:testnet": "pinet:testnet",
        "mainnet": "pinet:mainnet",
        "pi network": "pinet:mainnet",
        "pi mainnet": "pinet:mainnet",
        "pinet:mainnet": "pinet:mainnet",
    }
    return aliases.get(value.strip().lower())


def require_network(value) -> str:
    network = resolve_network(value)
    if network is None:
        raise PiarError(
            f"unknown network: {json.dumps(value)} (expected pinet:testnet or pinet:mainnet)"
        )
    return network


def create_payment_intent(payload: dict) -> dict:
    network = require_network(payload.get("network"))
    asset = payload.get("asset", "PI")
    if asset != "PI":
        raise PiarError("asset must be PI")
    destination = payload.get("destination")
    if not is_pi_address(destination):
        raise PiarError("destination must be a Pi/Stellar public address (G... 56 characters)")
    normalized_amount = normalize_pi_amount(payload.get("amount"))
    if not is_positive_pi_amount(normalized_amount):
        raise PiarError("amount must be greater than zero")

    payment_id = payload.get("paymentId")
    if not isinstance(payment_id, str) or not PAYMENT_ID_RE.match(payment_id):
        raise PiarError(
            "paymentId must be 1-128 characters of [A-Za-z0-9._:-] (the id returned by Pi.createPayment or your server)"
        )

    memo = payload.get("memo", "")
    if memo is None:
        memo = ""
    if not isinstance(memo, str):
        raise PiarError("memo must be a string")
    if CONTROL_RE.search(memo):
        raise PiarError("memo must not contain control characters")
    if len(memo.encode("utf-8")) > 28:
        raise PiarError("memo must be at most 28 UTF-8 bytes (Stellar memo text limit)")

    return {
        "v": "PIAR/1",
        "network": network,
        "paymentId": payment_id,
        "amount": normalized_amount,
        "asset": "PI",
        "destination": destination,
        "memo": memo,
    }


def normalize_payment_intent(intent) -> dict:
    if not is_plain_object(intent):
        raise PiarError("intent must be a plain object")
    keys = sorted(intent.keys())
    if len(keys) != len(INTENT_FIELDS) or any(field not in keys for field in INTENT_FIELDS):
        unknown = [key for key in keys if key not in INTENT_FIELDS]
        if unknown:
            raise PiarError("unknown intent fields: " + ", ".join(unknown))
        raise PiarError(
            "missing intent fields: " + ", ".join(field for field in INTENT_FIELDS if field not in keys)
        )
    if intent.get("v") != "PIAR/1":
        raise PiarError(f'unsupported intent version: {json.dumps(intent.get("v"))}')
    return create_payment_intent(intent)


def payment_intent_hash(intent: dict) -> str:
    return domain_digest("PIAR/1:PAYMENT-INTENT", normalize_payment_intent(intent))


def normalize_policy(policy):
    """Returns (ok, policy, error) with the exact JS messages."""
    if not is_plain_object(policy):
        return False, None, "policy must be a plain object"

    keys = sorted(policy.keys())
    expected = sorted(POLICY_FIELDS)
    if len(keys) != len(expected) or any(field not in keys for field in expected):
        unknown = [key for key in keys if key not in POLICY_FIELDS]
        if unknown:
            return False, None, "unknown policy fields: " + ", ".join(unknown)
        return False, None, "missing policy fields: " + ", ".join(
            field for field in POLICY_FIELDS if field not in keys
        )

    if policy.get("v") != "PIAR/1":
        return False, None, "policy.v must be PIAR/1"
    if policy.get("purpose") != "PAYMENT":
        return False, None, "policy.purpose must be PAYMENT"
    if policy.get("asset") != "PI":
        return False, None, "policy.asset must be PI"

    try:
        amount_max = normalize_pi_amount(policy.get("amountMax"))
    except PiarError as err:
        return False, None, f"policy.amountMax: {err}"
    if not is_positive_pi_amount(amount_max):
        return False, None, "policy.amountMax must be greater than zero"

    destination = policy.get("destination")
    if destination != "*" and not is_pi_address(destination):
        return False, None, 'policy.destination must be "*" or a Pi public address (G...)'

    max_ttl = policy.get("maxTtlSeconds")
    if not is_canonical_uint_string(max_ttl):
        return False, None, "policy.maxTtlSeconds must be a canonical decimal string"
    if int(max_ttl) <= 0:
        return False, None, "policy.maxTtlSeconds must be greater than zero"
    if int(max_ttl) > MAX_TTL:
        return False, None, f"policy.maxTtlSeconds must be <= {MAX_TTL}"

    return (
        True,
        {
            "v": "PIAR/1",
            "purpose": "PAYMENT",
            "asset": "PI",
            "amountMax": amount_max,
            "destination": destination,
            "maxTtlSeconds": max_ttl,
        },
        None,
    )


def require_policy(policy) -> dict:
    ok, normalized, error = normalize_policy(policy)
    if not ok:
        raise PiarError(error)
    return normalized


def evaluate_payment_policy(policy, intent) -> dict:
    pol = require_policy(policy)
    rules = []

    rules.append(
        {
            "ruleId": "ASSET",
            "result": "PASS" if intent.get("asset") == pol["asset"] else "FAIL",
            "observed": intent.get("asset"),
            "expected": pol["asset"],
        }
    )

    within = amount_to_stroops(intent.get("amount")) <= amount_to_stroops(pol["amountMax"])
    rules.append(
        {
            "ruleId": "AMOUNT_MAX",
            "result": "PASS" if within else "FAIL",
            "observed": intent.get("amount"),
            "expected": f"<= {pol['amountMax']}",
        }
    )

    destination_ok = pol["destination"] == "*" or intent.get("destination") == pol["destination"]
    rules.append(
        {
            "ruleId": "DESTINATION",
            "result": "PASS" if destination_ok else "FAIL",
            "observed": intent.get("destination"),
            "expected": "any" if pol["destination"] == "*" else pol["destination"],
        }
    )

    return {
        "result": "SATISFIED" if all(rule["result"] == "PASS" for rule in rules) else "VIOLATED",
        "rules": rules,
    }


def normalize_binding(binding) -> dict:
    if not is_plain_object(binding):
        raise PiarError("binding must be a plain object")
    kind = binding.get("kind")
    if kind == "PAYMENT":
        keys = sorted(binding.keys())
        fields = sorted(["kind", "paymentId", "intentHash"])
        if len(keys) != 3 or any(field not in keys for field in fields):
            raise PiarError("PAYMENT binding must contain exactly kind, paymentId, intentHash")
        payment_id = binding.get("paymentId")
        if not isinstance(payment_id, str) or not payment_id:
            raise PiarError("binding.paymentId must be a non-empty string")
        intent_hash = binding.get("intentHash")
        if not isinstance(intent_hash, str) or not HEX64.match(intent_hash):
            raise PiarError("binding.intentHash must be 32 bytes of lowercase hex")
        return {"kind": "PAYMENT", "paymentId": payment_id, "intentHash": intent_hash}
    if kind == "XDR":
        keys = sorted(binding.keys())
        fields = sorted(["kind", "xdrFingerprint"])
        if len(keys) != 2 or any(field not in keys for field in fields):
            raise PiarError("XDR binding must contain exactly kind, xdrFingerprint")
        fingerprint = binding.get("xdrFingerprint")
        if not isinstance(fingerprint, str) or not HEX64.match(fingerprint):
            raise PiarError("binding.xdrFingerprint must be 32 bytes of lowercase hex")
        return {"kind": "XDR", "xdrFingerprint": fingerprint}
    raise PiarError(f"unknown binding kind: {json.dumps(kind)}")


def create_binding(network: str, payload: dict) -> dict:
    intent = payload.get("intent")
    xdr = payload.get("xdr")
    if (intent is not None) == (xdr is not None):
        raise PiarError("provide exactly one of intent or xdr")
    if intent is not None:
        intent_network = require_network(intent.get("network"))
        if intent_network != network:
            raise PiarError("intent network does not match binding network")
        normalized = create_payment_intent(intent)
        if normalized["network"] != network:
            raise PiarError("intent network does not match binding network")
        return {
            "kind": "PAYMENT",
            "paymentId": normalized["paymentId"],
            "intentHash": payment_intent_hash(normalized),
        }
    if not isinstance(xdr, str) or xdr == "":
        raise PiarError("xdr must be the exact non-empty envelope string")
    if len(xdr) > 100000:
        raise PiarError("xdr is unreasonably large")
    return {"kind": "XDR", "xdrFingerprint": sha256_hex(xdr)}


def expected_binding(context) -> dict:
    if not is_plain_object(context):
        raise PiarError("context must be a plain object")
    network = require_network(context.get("network"))
    has_intent = context.get("intent") is not None
    has_xdr = context.get("xdr") is not None
    if has_intent == has_xdr:
        raise PiarError("context must provide exactly one of intent or xdr")
    if has_intent:
        intent = normalize_payment_intent(context["intent"])
        if intent["network"] != network:
            raise PiarError("context intent network does not match context network")
        return {
            "network": network,
            "intent": intent,
            "binding": {
                "kind": "PAYMENT",
                "paymentId": intent["paymentId"],
                "intentHash": payment_intent_hash(intent),
            },
        }
    xdr = context["xdr"]
    if not isinstance(xdr, str) or xdr == "":
        raise PiarError("xdr must be the exact non-empty envelope string")
    if len(xdr) > 100000:
        raise PiarError("xdr is unreasonably large")
    return {
        "network": network,
        "binding": {"kind": "XDR", "xdrFingerprint": sha256_hex(xdr)},
    }


def normalize_pinned_keys(values) -> list:
    if values is None:
        return []
    entries = values if isinstance(values, list) else [values]
    out = []
    for entry in entries:
        key = entry if isinstance(entry, str) else (entry or {}).get("publicKeyHex") if isinstance(entry, dict) else None
        if not isinstance(key, str):
            continue
        lower = key.lower()
        if HEX64.match(lower) and lower not in out:
            out.append(lower)
    return out


def parse_ttl_cap(value, fallback=None):
    if value is None:
        return fallback
    text = str(value) if isinstance(value, int) and not isinstance(value, bool) else value
    if not isinstance(text, str) or not re.match(r"^\d+$", text):
        return None
    big = int(text)
    return MAX_TTL if big > MAX_TTL else big


# ------------------------------------------------------------------- verifier


def verify_receipt(
    receipt,
    context=None,
    issuer_public_keys=None,
    now_seconds=None,
    expected_policy=None,
    max_ttl_seconds=None,
    clock_skew_seconds=30,
):
    checks = []
    reasons = []

    def add(check_id, ok, detail=""):
        checks.append({"id": check_id, "ok": bool(ok), "detail": detail})
        if not ok:
            reasons.append({"code": check_id, "message": detail or check_id})
        return bool(ok)

    checked_at = now_seconds if is_non_negative_safe_int(now_seconds) else None
    state = {"id": None, "binding_kind": None, "policy_enforcement": None}

    def finish(decision, extra=None):
        extra = extra or {}
        result = {
            "decision": decision,
            "code": None if decision == "PASS" else (reasons[0]["code"] if reasons else "VERIFIER_ERROR"),
            "reasons": reasons,
            "executionProof": EXECUTION_PROOF,
            "receiptId": extra.get("receiptId", state["id"]),
            "checkedAtSeconds": checked_at,
            "bindingKind": state["binding_kind"],
            "policyEnforcement": state["policy_enforcement"],
            "checks": checks,
        }
        result.update(extra)
        return result

    try:
        if not is_plain_object(receipt):
            add("MALFORMED_RECEIPT", False, "receipt must be a plain object")
            return finish("BLOCK")

        try:
            state["id"] = domain_digest(RECEIPT_DOMAIN, receipt)
        except PiarError:
            state["id"] = None

        keys = sorted(receipt.keys())
        unknown = [key for key in keys if key not in RECEIPT_FIELDS]
        if len(keys) != len(RECEIPT_FIELDS) or any(field not in keys for field in RECEIPT_FIELDS):
            add(
                "MALFORMED_RECEIPT",
                False,
                "unknown receipt fields: " + ", ".join(unknown) if unknown else "missing receipt fields",
            )
            return finish("BLOCK")
        if receipt.get("v") != RECEIPT_VERSION:
            add("MALFORMED_RECEIPT", False, f"unsupported receipt version: {json.dumps(receipt.get('v'))}")
            return finish("BLOCK")
        if receipt.get("scope") != RECEIPT_SCOPE:
            add("MALFORMED_RECEIPT", False, f"receipt.scope must be {RECEIPT_SCOPE}")
            return finish("BLOCK")

        try:
            network = require_network(receipt.get("network"))
        except PiarError:
            add("MALFORMED_RECEIPT", False, f"unknown receipt network: {json.dumps(receipt.get('network'))}")
            return finish("BLOCK")

        ok_policy, policy, policy_error = normalize_policy(receipt.get("policy"))
        if not ok_policy:
            add("MALFORMED_RECEIPT", False, policy_error)
            return finish("BLOCK")

        try:
            binding = normalize_binding(receipt.get("binding"))
            state["binding_kind"] = binding["kind"]
        except PiarError as err:
            add("MALFORMED_RECEIPT", False, str(err))
            return finish("BLOCK")

        if not is_non_negative_safe_int(receipt.get("issuedAt")) or not is_non_negative_safe_int(
            receipt.get("expiresAt")
        ):
            add("MALFORMED_RECEIPT", False, "issuedAt/expiresAt must be non-negative safe integers")
            return finish("BLOCK")
        if receipt["expiresAt"] <= receipt["issuedAt"]:
            add("MALFORMED_RECEIPT", False, "expiresAt must be greater than issuedAt")
            return finish("BLOCK")
        if not isinstance(receipt.get("issuer"), str) or not HEX64.match(receipt["issuer"]):
            add("MALFORMED_RECEIPT", False, "issuer must be 32 bytes of lowercase hex")
            return finish("BLOCK")
        if not isinstance(receipt.get("digest"), str) or not HEX64.match(receipt["digest"]):
            add("MALFORMED_RECEIPT", False, "digest must be 32 bytes of lowercase hex")
            return finish("BLOCK")
        if not isinstance(receipt.get("signature"), str) or not HEX128.match(receipt["signature"]):
            add("MALFORMED_RECEIPT", False, "signature must be 64 bytes of lowercase hex")
            return finish("BLOCK")
        add("RECEIPT_SHAPE", True, "receipt shape and field set are valid")

        canonical_core = receipt_canonical(receipt)
        core_bytes = canonical_core.encode("utf-8")
        recomputed = sha256_hex(canonical_core)
        if not add(
            "BAD_DIGEST",
            recomputed == receipt["digest"],
            "digest matches canonical core" if recomputed == receipt["digest"] else "digest does not match canonical core",
        ):
            return finish("BLOCK")

        if not add(
            "BAD_SIGNATURE",
            ed25519_verify(receipt["issuer"], core_bytes, receipt["signature"]),
            "Ed25519 signature over canonical core",
        ):
            return finish("BLOCK")

        pinned = normalize_pinned_keys(issuer_public_keys)
        if not pinned:
            add("ISSUER_KEY_NOT_PINNED", False, "no issuer key was pinned; pass the key you trust out of band")
            return finish("BLOCK")
        if not add(
            "ISSUER_MISMATCH",
            receipt["issuer"] in pinned,
            "receipt issuer is one of the pinned keys",
        ):
            return finish("BLOCK")

        if not is_plain_object(context):
            add("MALFORMED_INPUT", False, "context is required: { network, intent } or { network, xdr }")
            return finish("BLOCK")

        try:
            expected = expected_binding(context)
        except PiarError as err:
            add("MALFORMED_INPUT", False, str(err))
            return finish("BLOCK")

        if not add(
            "NETWORK_MISMATCH",
            expected["network"] == network,
            f"expected {expected['network']}, receipt names {network}",
        ):
            return finish("BLOCK")

        same_binding = canonical(binding) == canonical(expected["binding"])
        if not add(
            "BINDING_MISMATCH",
            same_binding,
            "receipt binding matches the supplied intent/xdr"
            if same_binding
            else "receipt binding does not match the supplied intent/xdr",
        ):
            return finish("BLOCK")

        if expected_policy is not None:
            ok_expected, expected_pol, expected_error = normalize_policy(expected_policy)
            if not ok_expected:
                add("MALFORMED_INPUT", False, f"expectedPolicy: {expected_error}")
                return finish("BLOCK")
            same_policy = canonical(expected_pol) == canonical(policy)
            if not add(
                "POLICY_MISMATCH",
                same_policy,
                "receipt policy matches the expected policy"
                if same_policy
                else "receipt policy does not match the expected policy",
            ):
                return finish("BLOCK")
        else:
            add("POLICY", True, "policy shape valid (no external policy pin supplied)")

        if not is_non_negative_safe_int(clock_skew_seconds):
            add("MALFORMED_INPUT", False, "clockSkewSeconds must be a non-negative safe integer")
            return finish("BLOCK")
        if not is_non_negative_safe_int(now_seconds):
            add("MALFORMED_INPUT", False, "nowSeconds is required (inject the clock)")
            return finish("BLOCK")

        ttl = receipt["expiresAt"] - receipt["issuedAt"]
        policy_cap = int(policy["maxTtlSeconds"])
        arg_cap = parse_ttl_cap(max_ttl_seconds, None)
        if arg_cap is None and max_ttl_seconds is not None:
            add("MALFORMED_INPUT", False, "maxTtlSeconds must be a positive integer")
            return finish("BLOCK")
        cap = policy_cap if arg_cap is None else min(policy_cap, arg_cap)
        if not add("TTL_TOO_LONG", ttl <= cap, f"ttl {ttl}s within cap {cap}s"):
            return finish("BLOCK")

        if not add(
            "NOT_YET_VALID",
            now_seconds >= receipt["issuedAt"] - clock_skew_seconds,
            f"now {now_seconds} < issuedAt {receipt['issuedAt']}",
        ):
            return finish("BLOCK")
        if not add(
            "RECEIPT_EXPIRED",
            now_seconds <= receipt["expiresAt"] + clock_skew_seconds,
            f"now {now_seconds} > expiresAt {receipt['expiresAt']}",
        ):
            return finish("BLOCK")

        if binding["kind"] == "PAYMENT":
            state["policy_enforcement"] = "OBSERVABLE"
            if expected.get("intent") is None:
                add("MALFORMED_INPUT", False, "PAYMENT binding requires context.intent for policy evaluation")
                return finish("BLOCK")
            evaluation = evaluate_payment_policy(policy, expected["intent"])
            if not add("POLICY_VIOLATION", evaluation["result"] == "SATISFIED", "intent satisfies the signed policy"):
                return finish("BLOCK", {"policyEvaluation": evaluation})
            return finish("PASS", {"policyEvaluation": evaluation})

        state["policy_enforcement"] = "NOT_OBSERVABLE"
        return finish(
            "PASS",
            {
                "note": "XDR binding verified byte-exactly; amount/destination policy is not observable without XDR parsing"
            },
        )
    except Exception as err:  # noqa: BLE001 — a verifier exception must never pass
        add("VERIFIER_ERROR", False, f"verifier error: {err}")
        return finish("BLOCK")


def main(argv):
    if len(argv) != 2:
        print("usage: verify_piar1.py <vectors.json>", file=sys.stderr)
        return 2
    with open(argv[1], "r", encoding="utf-8") as handle:
        bundle = json.load(handle)

    results = []
    for vector in bundle.get("vectors", []):
        output = verify_receipt(
            receipt=vector.get("receipt"),
            context=vector.get("context"),
            issuer_public_keys=vector.get("issuerPublicKeys"),
            now_seconds=vector.get("nowSeconds"),
            expected_policy=vector.get("expectedPolicy"),
            max_ttl_seconds=vector.get("maxTtlSeconds"),
            clock_skew_seconds=vector.get("clockSkewSeconds", 30),
        )
        results.append({"name": vector.get("name"), "output": output})

    json.dump(results, sys.stdout, indent=2, ensure_ascii=False, sort_keys=True)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
