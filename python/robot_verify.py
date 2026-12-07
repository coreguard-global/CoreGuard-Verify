"""CoreGuard Robot Payment Guard — minimal Python verifier.

Purpose: let a robot (ROS2 / RoboPay bridges are Python) verify a capability
token and a completion receipt locally, with nothing but the standard library.
No pip dependencies. Pure-Python Ed25519 verification follows RFC 8032.

This mirrors the JavaScript guard in robot/packages/core:
  - canonical JSON (sorted keys, no whitespace, integers only),
  - domain-free sha256 digests over the canonical task/core,
  - fail-closed decisions: anything malformed is a refusal, never a pass.

It deliberately does NOT implement the whole guard (issuance, PIAR/1 receipts,
delegation chains). It answers the two questions a robot must answer before
moving: "was I authorized?" and "did the sensor really sign this outcome?"

Usage:
    from robot_verify import verify_capability_token, verify_completion

    result = verify_capability_token(token, ["<operator public key hex>"], now)
    completion = verify_completion(receipt, authorization_digest, receipt_id,
                                   ["<guard public key hex>"], window=(issued, expires))
"""

import hashlib
import json

__all__ = [
    "canonical_json",
    "sha256_hex",
    "verify_ed25519",
    "verify_capability_token",
    "verify_completion",
    "TASK_FIELDS",
    "COMPLETION_FIELDS",
]

# --------------------------------------------------------------------------
# Canonical JSON (mirrors piar1/packages/core/src/canonical.js)
# --------------------------------------------------------------------------

def _validate(value):
    if value is None or isinstance(value, bool):
        return
    if isinstance(value, int):
        if value.bit_length() > 64:
            raise ValueError("unsafe integer; pass large integers as decimal strings")
        return
    if isinstance(value, float):
        raise TypeError("canonical_json: only integers are allowed; money must be a decimal string")
    if isinstance(value, str):
        return
    if isinstance(value, list):
        for item in value:
            _validate(item)
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise TypeError("canonical_json: object keys must be strings")
            _validate(item)
        return
    raise TypeError(f"canonical_json: unsupported type {type(value).__name__}")


def canonical_json(value) -> str:
    """One byte encoding per logical value: sorted keys, no whitespace."""
    _validate(value)
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_hex(value) -> str:
    return hashlib.sha256(canonical_json(value).encode("utf-8")).hexdigest()


# --------------------------------------------------------------------------
# Ed25519 verification (RFC 8032), pure Python, verify-only by design.
# --------------------------------------------------------------------------

_Q = 2**255 - 19
_L = 2**252 + 27742317777372353535851937790883648493


def _inv(x):
    return pow(x, _Q - 2, _Q)


_D = (-121665 * _inv(121666)) % _Q
_I = pow(2, (_Q - 1) // 4, _Q)


def _xrecover(y):
    xx = (y * y - 1) * _inv(_D * y * y + 1) % _Q
    x = pow(xx, (_Q + 3) // 8, _Q)
    if (x * x - xx) % _Q != 0:
        x = (x * _I) % _Q
    if x % 2 != 0:
        x = _Q - x
    return x


_BY = (4 * _inv(5)) % _Q
_BX = _xrecover(_BY)
_B = (_BX % _Q, _BY % _Q)


def _edwards(p, q_point):
    x1, y1 = p
    x2, y2 = q_point
    denom = _inv(1 + _D * x1 * x2 * y1 * y2) 
    x3 = (x1 * y2 + x2 * y1) * denom % _Q
    denom2 = _inv(1 - _D * x1 * x2 * y1 * y2)
    y3 = (y1 * y2 + x1 * x2) * denom2 % _Q
    return (x3, y3)


def _scalarmult(point, e):
    if e == 0:
        return (0, 1)
    half = _scalarmult(point, e // 2)
    doubled = _edwards(half, half)
    if e & 1:
        return _edwards(doubled, point)
    return doubled


def _decode_int(data: bytes) -> int:
    return int.from_bytes(data, "little")


def _decode_point(data: bytes):
    if len(data) != 32:
        raise ValueError("encoded point must be 32 bytes")
    value = _decode_int(data)
    y = value & (2**255 - 1)
    sign = (value >> 255) & 1
    if y >= _Q:
        raise ValueError("y out of range")
    x = _xrecover(y)
    if (x & 1) != sign:
        x = _Q - x
    return (x, y)


def _is_on_curve(point) -> bool:
    x, y = point
    return (-x * x + y * y - 1 - _D * x * x * y * y) % _Q == 0


def verify_ed25519(public_key_hex: str, message: bytes, signature_hex: str) -> bool:
    """Verify an Ed25519 signature. Never raises: malformed input is False."""
    try:
        if not isinstance(public_key_hex, str) or not isinstance(signature_hex, str):
            return False
        public_key = bytes.fromhex(public_key_hex)
        signature = bytes.fromhex(signature_hex)
        if len(public_key) != 32 or len(signature) != 64:
            return False
        r_point = _decode_point(signature[:32])
        a_point = _decode_point(public_key)
        s_value = _decode_int(signature[32:])
        if s_value >= _L:
            return False
        if not _is_on_curve(r_point) or not _is_on_curve(a_point):
            return False
        digest = hashlib.sha512(signature[:32] + public_key + message).digest()
        h_value = _decode_int(digest)
        left = _scalarmult(_B, s_value)
        right = _edwards(r_point, _scalarmult(a_point, h_value))
        return left == right
    except Exception:
        return False


# --------------------------------------------------------------------------
# Capability tokens (mirrors robot-task.js verification subset)
# --------------------------------------------------------------------------

TASK_FIELDS = (
    "v", "network", "robotId", "operation", "destination",
    "amountMaxPerOperation", "amountMaxPerDay", "maxTtlSeconds",
    "sensorPublicKeyHex", "issuedAt", "expiresAt",
)
TOKEN_FIELDS = TASK_FIELDS + ("digest", "signature")


def _exact_fields(obj, fields) -> bool:
    return isinstance(obj, dict) and set(obj.keys()) == set(fields)


def _is_hex(value, length) -> bool:
    return (
        isinstance(value, str)
        and len(value) == length
        and all(c in "0123456789abcdef" for c in value)
    )


def verify_capability_token(token, pinned_public_keys_hex, now_seconds) -> dict:
    """Verify a capability token offline. Fail-closed: BLOCK on anything off."""
    def block(code, message):
        return {"decision": "BLOCK", "code": code, "message": message}

    if not _exact_fields(token, TOKEN_FIELDS):
        return block("MALFORMED_INPUT", "token must contain exactly the RPG/1 fields")
    if token.get("v") != "RPG/1":
        return block("MALFORMED_INPUT", "token.v must be RPG/1")
    if not _is_hex(token.get("digest", ""), 64) or not _is_hex(token.get("signature", ""), 128):
        return block("MALFORMED_INPUT", "digest/signature must be lowercase hex")
    if not isinstance(now_seconds, int) or isinstance(now_seconds, bool) or now_seconds < 0:
        return block("MALFORMED_INPUT", "now_seconds must be a non-negative integer")

    task = {field: token[field] for field in TASK_FIELDS}
    try:
        digest = sha256_hex(task)
        payload = canonical_json(task).encode("utf-8")
    except Exception as exc:
        return block("MALFORMED_INPUT", f"task is not canonical: {exc}")
    if digest != token["digest"]:
        return block("BAD_DIGEST", "token digest does not match the task contents")

    pinned = [k.lower() for k in (pinned_public_keys_hex or []) if isinstance(k, str) and _is_hex(k.lower(), 64)]
    if not pinned:
        return block("ISSUER_KEY_NOT_PINNED", "no pinned operator key was supplied")

    issued = task.get("issuedAt")
    expires = task.get("expiresAt")
    if not isinstance(issued, int) or not isinstance(expires, int) or expires <= issued:
        return block("MALFORMED_TASK", "token window is invalid")
    if now_seconds < issued:
        return block("NOT_YET_VALID", "token is not yet valid")
    if now_seconds > expires:
        return block("TOKEN_EXPIRED", "token has expired")

    if not any(verify_ed25519(key, payload, token["signature"]) for key in pinned):
        return block("BAD_SIGNATURE", "token signature does not verify against any pinned key")
    return {"decision": "PASS", "code": None, "message": "ok"}


# --------------------------------------------------------------------------
# Completion receipts (mirrors robot-completion.js verification subset)
# --------------------------------------------------------------------------

COMPLETION_FIELDS = (
    "v", "kind", "robotId", "operation", "authorizationDigest",
    "authorizationReceiptId", "outcome", "outcomeDigest", "startedAt",
    "finishedAt", "sensorPublicKeyHex", "digest", "signature", "sensorSignature",
)
COMPLETION_CORE_FIELDS = COMPLETION_FIELDS[:11]


def verify_completion(completion, authorization_digest, authorization_receipt_id,
                      issuer_public_keys_hex, window=None) -> dict:
    """Verify a completion receipt against its authorization link.

    window: optional (issuedAt, expiresAt) of the authorization envelope.
    """
    def block(code, message):
        return {"decision": "BLOCK", "code": code, "message": message}

    if not _exact_fields(completion, COMPLETION_FIELDS):
        return block("MALFORMED_INPUT", "completion must contain exactly the RPG/1 fields")
    if completion.get("v") != "RPG/1" or completion.get("kind") != "COMPLETION":
        return block("MALFORMED_INPUT", "wrong completion version or kind")
    if completion.get("authorizationDigest") != authorization_digest or \
            completion.get("authorizationReceiptId") != authorization_receipt_id:
        return block("AUTHORIZATION_LINK_MISMATCH", "completion is not linked to this authorization")

    core = {field: completion[field] for field in COMPLETION_CORE_FIELDS}
    try:
        digest = sha256_hex(core)
        payload = canonical_json(core).encode("utf-8")
        outcome_digest = sha256_hex(completion["outcome"])
    except Exception as exc:
        return block("MALFORMED_INPUT", f"completion is not canonical: {exc}")
    # Order matches the JS verifier: the outcome binding is reported first.
    if outcome_digest != completion.get("outcomeDigest"):
        return block("OUTCOME_DIGEST_MISMATCH", "outcome does not match its digest")
    if digest != completion.get("digest"):
        return block("BAD_DIGEST", "completion digest does not match its contents")

    started = completion.get("startedAt")
    finished = completion.get("finishedAt")
    if not isinstance(started, int) or not isinstance(finished, int) or finished < started:
        return block("WINDOW_INVALID", "completion window is invalid")
    if window is not None:
        issued_at, expires_at = window
        if started < issued_at or finished > expires_at:
            return block("OUTSIDE_AUTHORIZATION_WINDOW", "completion is outside the authorization window")

    sensor_key = completion.get("sensorPublicKeyHex")
    if not _is_hex(sensor_key or "", 64):
        return block("MALFORMED_INPUT", "sensorPublicKeyHex must be 32 bytes of lowercase hex")
    if not verify_ed25519(sensor_key, payload, completion.get("sensorSignature", "")):
        return block("SENSOR_SIGNATURE_INVALID", "outcome was not signed by the bound sensor")

    pinned = [k.lower() for k in (issuer_public_keys_hex or []) if isinstance(k, str) and _is_hex(k.lower(), 64)]
    if not pinned:
        return block("ISSUER_KEY_NOT_PINNED", "no pinned guard key was supplied")
    if not any(verify_ed25519(key, payload, completion.get("signature", "")) for key in pinned):
        return block("ISSUER_SIGNATURE_INVALID", "completion was not countersigned by a pinned guard key")
    return {"decision": "PASS", "code": None, "message": "ok"}


# --------------------------------------------------------------------------
# PIAR/1 payment receipts (mirrors piar1/packages/core/src/receipt.js subset
# for PAYMENT binding, plus XDR fingerprint binding)
# --------------------------------------------------------------------------

import re as _re

_AMOUNT_RE = _re.compile(r"^(0|[1-9]\d*)(\.\d{1,7})?$")
_PAYMENT_ID_RE = _re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_PI_ADDRESS_RE = _re.compile(r"^G[A-Z2-7]{55}$")
_ROBOT_ID_RE = _re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_OPERATION_RE = _re.compile(r"^[a-z][a-z0-9._-]{0,63}$")
_UINT_RE = _re.compile(r"^(0|[1-9]\d*)$")

_NETWORK_ALIASES = {
    "testnet": "pinet:testnet",
    "pi testnet": "pinet:testnet",
    "pinet:testnet": "pinet:testnet",
    "mainnet": "pinet:mainnet",
    "pi network": "pinet:mainnet",
    "pi mainnet": "pinet:mainnet",
    "pinet:mainnet": "pinet:mainnet",
}
_CAIP2 = {"pinet:testnet", "pinet:mainnet"}

RECEIPT_FIELDS = (
    "v", "scope", "network", "binding", "policy",
    "issuedAt", "expiresAt", "issuer", "digest", "signature",
)
RECEIPT_CORE_FIELDS = RECEIPT_FIELDS[:8]
INTENT_FIELDS = ("v", "network", "paymentId", "amount", "asset", "destination", "memo")
POLICY_FIELDS = ("v", "purpose", "asset", "amountMax", "destination", "maxTtlSeconds")


def _resolve_network(value):
    if not isinstance(value, str):
        return None
    return _NETWORK_ALIASES.get(value.strip().lower())


def _normalize_amount(value):
    if not isinstance(value, str) or not _AMOUNT_RE.match(value):
        raise ValueError(f"invalid Pi amount {value!r}")
    whole, dot, fraction = value.partition(".")
    fraction = fraction.rstrip("0") if dot else ""
    return f"{whole}.{fraction}" if fraction else whole


def _amount_stroops(value) -> int:
    normalized = _normalize_amount(value)
    whole, dot, fraction = normalized.partition(".")
    padded = (fraction + "0000000")[:7] if dot else "0000000"
    return int(whole) * 10_000_000 + int(padded or "0")


def _is_positive_amount(value) -> bool:
    try:
        return _amount_stroops(value) > 0
    except Exception:
        return False


def _domain_digest(domain, value) -> str:
    data = domain.encode("utf-8") + b"\x00" + canonical_json(value).encode("utf-8")
    return hashlib.sha256(data).hexdigest()


def _normalize_intent(intent):
    if not _exact_fields(intent, INTENT_FIELDS):
        raise ValueError("intent must contain exactly the PIAR/1 fields")
    if intent["v"] != "PIAR/1":
        raise ValueError("unsupported intent version")
    network = _resolve_network(intent["network"])
    if network is None:
        raise ValueError("unknown network")
    if intent["asset"] != "PI":
        raise ValueError("asset must be PI")
    if not isinstance(intent["destination"], str) or not _PI_ADDRESS_RE.match(intent["destination"]):
        raise ValueError("destination must be a Pi address")
    if not isinstance(intent["paymentId"], str) or not _PAYMENT_ID_RE.match(intent["paymentId"]):
        raise ValueError("paymentId is invalid")
    memo = intent["memo"]
    if not isinstance(memo, str) or any(ord(c) < 0x20 or ord(c) == 0x7F for c in memo) or len(memo.encode("utf-8")) > 28:
        raise ValueError("memo is invalid")
    amount = _normalize_amount(intent["amount"])
    if not _is_positive_amount(amount):
        raise ValueError("amount must be greater than zero")
    return {
        "v": "PIAR/1",
        "network": network,
        "paymentId": intent["paymentId"],
        "amount": amount,
        "asset": "PI",
        "destination": intent["destination"],
        "memo": memo,
    }


def _normalize_policy(policy):
    if not _exact_fields(policy, POLICY_FIELDS):
        raise ValueError("policy must contain exactly the PIAR/1 fields")
    if policy["v"] != "PIAR/1" or policy["purpose"] != "PAYMENT" or policy["asset"] != "PI":
        raise ValueError("unsupported policy")
    amount_max = _normalize_amount(policy["amountMax"])
    if not _is_positive_amount(amount_max):
        raise ValueError("policy.amountMax must be greater than zero")
    destination = policy["destination"]
    if destination != "*" and not (isinstance(destination, str) and _PI_ADDRESS_RE.match(destination)):
        raise ValueError("policy.destination must be * or a Pi address")
    ttl = policy["maxTtlSeconds"]
    if not isinstance(ttl, str) or not _UINT_RE.match(ttl) or not (0 < int(ttl) <= 86400):
        raise ValueError("policy.maxTtlSeconds is invalid")
    return {
        "v": "PIAR/1",
        "purpose": "PAYMENT",
        "asset": "PI",
        "amountMax": amount_max,
        "destination": destination,
        "maxTtlSeconds": ttl,
    }


def verify_piar_receipt(receipt, intent, pinned_public_keys_hex, now_seconds,
                        expected_policy=None, xdr=None, clock_skew_seconds=30) -> dict:
    """Verify a PIAR/1 receipt offline. PAYMENT and XDR bindings supported."""
    def block(code, message):
        return {"decision": "BLOCK", "code": code, "message": message}

    if not _exact_fields(receipt, RECEIPT_FIELDS):
        return block("MALFORMED_RECEIPT", "receipt must contain exactly the PIAR/1 fields")
    if receipt.get("v") != "PIAR/1" or receipt.get("scope") != "PI_PAYMENT_AUTHORIZATION":
        return block("MALFORMED_RECEIPT", "unsupported receipt version or scope")
    network = _resolve_network(receipt.get("network"))
    if network is None:
        return block("MALFORMED_RECEIPT", "unknown receipt network")
    try:
        policy = _normalize_policy(receipt["policy"])
    except Exception as exc:
        return block("MALFORMED_RECEIPT", str(exc))
    binding = receipt.get("binding")
    if not isinstance(binding, dict) or binding.get("kind") not in ("PAYMENT", "XDR"):
        return block("MALFORMED_RECEIPT", "binding kind must be PAYMENT or XDR")
    if binding["kind"] == "PAYMENT" and not _exact_fields(binding, ("kind", "paymentId", "intentHash")):
        return block("MALFORMED_RECEIPT", "PAYMENT binding fields are malformed")
    if binding["kind"] == "XDR" and not _exact_fields(binding, ("kind", "xdrFingerprint")):
        return block("MALFORMED_RECEIPT", "XDR binding fields are malformed")
    issued = receipt.get("issuedAt")
    expires = receipt.get("expiresAt")
    if not isinstance(issued, int) or isinstance(issued, bool) or not isinstance(expires, int) or isinstance(expires, bool) or expires <= issued:
        return block("MALFORMED_RECEIPT", "issuedAt/expiresAt are invalid")
    if not _is_hex(receipt.get("issuer", ""), 64) or not _is_hex(receipt.get("digest", ""), 64) or not _is_hex(receipt.get("signature", ""), 128):
        return block("MALFORMED_RECEIPT", "issuer/digest/signature must be lowercase hex")

    core = {field: receipt[field] for field in RECEIPT_CORE_FIELDS}
    try:
        payload = canonical_json(core).encode("utf-8")
        recomputed = sha256_hex(core)
    except Exception as exc:
        return block("MALFORMED_RECEIPT", f"receipt core is not canonical: {exc}")
    if recomputed != receipt["digest"]:
        return block("BAD_DIGEST", "digest does not match canonical core")
    if not verify_ed25519(receipt["issuer"], payload, receipt["signature"]):
        return block("BAD_SIGNATURE", "Ed25519 signature over canonical core")

    pinned = [k.lower() for k in (pinned_public_keys_hex or []) if isinstance(k, str) and _is_hex(k.lower(), 64)]
    if not pinned:
        return block("ISSUER_KEY_NOT_PINNED", "no issuer key was pinned")
    if receipt["issuer"].lower() not in pinned:
        return block("ISSUER_MISMATCH", "receipt issuer is not one of the pinned keys")

    normalized_intent = None
    if binding["kind"] == "PAYMENT":
        try:
            normalized_intent = _normalize_intent(intent)
        except Exception as exc:
            return block("MALFORMED_INPUT", str(exc))
        if normalized_intent["network"] != network:
            return block("NETWORK_MISMATCH", "intent network does not match receipt network")
        expected_hash = _domain_digest("PIAR/1:PAYMENT-INTENT", normalized_intent)
        if binding.get("paymentId") != normalized_intent["paymentId"] or binding.get("intentHash") != expected_hash:
            return block("BINDING_MISMATCH", "receipt binding does not match the supplied intent")
    else:
        if not isinstance(xdr, str) or not xdr:
            return block("MALFORMED_INPUT", "XDR binding requires the exact xdr string")
        if hashlib.sha256(xdr.encode("utf-8")).hexdigest() != binding.get("xdrFingerprint"):
            return block("BINDING_MISMATCH", "xdr fingerprint does not match")

    if expected_policy is not None:
        try:
            expected_normalized = _normalize_policy(expected_policy)
        except Exception as exc:
            return block("MALFORMED_INPUT", str(exc))
        if canonical_json(expected_normalized) != canonical_json(policy):
            return block("POLICY_MISMATCH", "receipt policy does not match the expected policy")

    if not isinstance(now_seconds, int) or isinstance(now_seconds, bool) or now_seconds < 0:
        return block("MALFORMED_INPUT", "now_seconds is required")
    ttl = expires - issued
    if ttl > int(policy["maxTtlSeconds"]):
        return block("TTL_TOO_LONG", f"ttl {ttl}s exceeds policy cap {policy['maxTtlSeconds']}s")
    if now_seconds < issued - clock_skew_seconds:
        return block("NOT_YET_VALID", "receipt is not yet valid")
    if now_seconds > expires + clock_skew_seconds:
        return block("RECEIPT_EXPIRED", "receipt has expired")

    if binding["kind"] == "PAYMENT":
        if normalized_intent["asset"] != policy["asset"]:
            return block("POLICY_VIOLATION", "asset does not match policy")
        try:
            if _amount_stroops(normalized_intent["amount"]) > _amount_stroops(policy["amountMax"]):
                return block("POLICY_VIOLATION", "amount exceeds policy amountMax")
        except Exception:
            return block("POLICY_VIOLATION", "amount is invalid")
        if policy["destination"] != "*" and normalized_intent["destination"] != policy["destination"]:
            return block("POLICY_VIOLATION", "destination does not match policy")
    return {"decision": "PASS", "code": None, "message": "ok"}


def receipt_id_of(receipt) -> str:
    return _domain_digest("PIAR/1:RECEIPT", receipt)


# --------------------------------------------------------------------------
# Robot authorization envelopes, delegation chains, revocation, bundles
# (mirrors robot-guard.js / robot-delegation.js / robot-sync.js)
# --------------------------------------------------------------------------

def _normalize_task(task):
    if not _exact_fields(task, TASK_FIELDS):
        raise ValueError("task must contain exactly the RPG/1 fields")
    if task["v"] != "RPG/1":
        raise ValueError("task.v must be RPG/1")
    network = _resolve_network(task["network"])
    if network is None:
        raise ValueError("unknown network")
    if not isinstance(task["robotId"], str) or not _ROBOT_ID_RE.match(task["robotId"]):
        raise ValueError("robotId is invalid")
    if not isinstance(task["operation"], str) or not _OPERATION_RE.match(task["operation"]):
        raise ValueError("operation is invalid")
    destination = task["destination"]
    if destination != "*" and not (isinstance(destination, str) and _PI_ADDRESS_RE.match(destination)):
        raise ValueError("destination must be * or a Pi address")
    per_operation = _normalize_amount(task["amountMaxPerOperation"])
    per_day = _normalize_amount(task["amountMaxPerDay"])
    if not _is_positive_amount(per_operation) or not _is_positive_amount(per_day):
        raise ValueError("amount ceilings must be greater than zero")
    if _amount_stroops(per_day) < _amount_stroops(per_operation):
        raise ValueError("amountMaxPerDay must be >= amountMaxPerOperation")
    ttl_text = task["maxTtlSeconds"]
    if not isinstance(ttl_text, str) or not _UINT_RE.match(ttl_text) or not (0 < int(ttl_text) <= 2592000):
        raise ValueError("maxTtlSeconds is invalid")
    if not _is_hex(task.get("sensorPublicKeyHex", ""), 64):
        raise ValueError("sensorPublicKeyHex must be 32 bytes of lowercase hex")
    issued, expires = task["issuedAt"], task["expiresAt"]
    if not isinstance(issued, int) or isinstance(issued, bool) or not isinstance(expires, int) or isinstance(expires, bool):
        raise ValueError("issuedAt/expiresAt must be integers")
    if expires - issued != int(ttl_text):
        raise ValueError("task window must equal maxTtlSeconds")
    return {
        "v": "RPG/1", "network": network, "robotId": task["robotId"],
        "operation": task["operation"], "destination": destination,
        "amountMaxPerOperation": per_operation, "amountMaxPerDay": per_day,
        "maxTtlSeconds": ttl_text, "sensorPublicKeyHex": task["sensorPublicKeyHex"],
        "issuedAt": issued, "expiresAt": expires,
    }


AUTHORIZATION_FIELDS = (
    "v", "kind", "robotId", "operation", "amount", "amountStroops", "destination",
    "task", "measurement", "measurementDigest", "intent", "receipt", "receiptId", "issuedAt", "expiresAt",
)


def _measurement_digest(task, measurement) -> str:
    core = {
        "v": "RPG/1",
        "robotId": task["robotId"],
        "operation": task["operation"],
        "value": measurement["value"],
        "unit": measurement["unit"],
        "timestamp": measurement["timestamp"],
    }
    return sha256_hex(core)


def verify_authorization_envelope(authorization, guard_public_keys_hex, now_seconds) -> dict:
    def block(code, message):
        return {"decision": "BLOCK", "code": code, "message": message}

    if not isinstance(authorization, dict) or authorization.get("v") != "RPG/1" or authorization.get("kind") != "AUTHORIZATION":
        return block("MALFORMED_INPUT", "authorization envelope is missing or has the wrong version")
    try:
        task = _normalize_task(authorization["task"])
    except Exception as exc:
        return block("MALFORMED_TASK", str(exc))
    try:
        intent = _normalize_intent(authorization["intent"])
    except Exception as exc:
        return block("MALFORMED_INPUT", f"intent: {exc}")

    receipt_result = verify_piar_receipt(authorization.get("receipt"), intent, guard_public_keys_hex, now_seconds)
    if receipt_result["decision"] != "PASS":
        return receipt_result

    try:
        within = _amount_stroops(authorization["amount"]) <= _amount_stroops(task["amountMaxPerOperation"])
    except Exception:
        within = False
    if not within:
        return block("AMOUNT_WITHIN_CEILING", f"{authorization.get('amount')} exceeds {task['amountMaxPerOperation']}")
    if authorization.get("operation") != task["operation"]:
        return block("OPERATION_MATCH", "operation does not match the task")
    if task["destination"] != "*" and authorization.get("destination") != task["destination"]:
        return block("DESTINATION_ALLOWED", "destination is not allowed by the task")
    if intent["amount"] != authorization.get("amount"):
        return block("INTENT_AMOUNT_MATCH", "envelope amount does not match the intent amount")
    try:
        expected_receipt_id = receipt_id_of(authorization["receipt"])
    except Exception:
        return block("RECEIPT_ID_MATCH", "receipt is not canonical")
    if authorization.get("receiptId") != expected_receipt_id:
        return block("RECEIPT_ID_MATCH", "receipt id does not match the receipt")
    try:
        expected_measurement = _measurement_digest(task, authorization["measurement"])
    except Exception:
        return block("MEASUREMENT_DIGEST_MATCH", "measurement is malformed")
    if authorization.get("measurementDigest") != expected_measurement:
        return block("MEASUREMENT_DIGEST_MATCH", "measurement digest does not match")
    return {"decision": "PASS", "code": None, "message": "ok"}


DELEGATION_FIELDS = ("v", "kind", "parentDigest", "childToken", "delegatorPublicKeyHex", "delegateePublicKeyHex")
REVOCATION_FIELDS = (
    "v", "kind", "serial", "issuedAt", "expiresAt",
    "revokedDigests", "revokedRobots", "digest", "signature",
)


def _token_task(token):
    if not isinstance(token, dict):
        raise ValueError("token must be an object")
    task = {field: token[field] for field in TASK_FIELDS if field in token}
    return _normalize_task(task)


def _attenuation_reasons(parent, child):
    reasons = []
    if child["network"] != parent["network"]:
        reasons.append("NETWORK_MATCH")
    if child["operation"] != parent["operation"]:
        reasons.append("OPERATION_ATTENUATED")
    if _amount_stroops(child["amountMaxPerOperation"]) > _amount_stroops(parent["amountMaxPerOperation"]):
        reasons.append("AMOUNT_PER_OPERATION_ATTENUATED")
    if _amount_stroops(child["amountMaxPerDay"]) > _amount_stroops(parent["amountMaxPerDay"]):
        reasons.append("AMOUNT_PER_DAY_ATTENUATED")
    if parent["destination"] != "*" and child["destination"] != parent["destination"]:
        reasons.append("DESTINATION_ATTENUATED")
    if child["issuedAt"] < parent["issuedAt"] or child["expiresAt"] > parent["expiresAt"]:
        reasons.append("WINDOW_ATTENUATED")
    return reasons


def verify_revocation_list(revocation_list, public_keys_hex, now_seconds) -> dict:
    def block(code, message):
        return {"decision": "BLOCK", "code": code, "message": message}

    if not _exact_fields(revocation_list, REVOCATION_FIELDS):
        return block("MALFORMED_INPUT", "revocation list fields are malformed")
    if revocation_list.get("v") != "RPG/1" or revocation_list.get("kind") != "REVOCATION_LIST":
        return block("MALFORMED_INPUT", "wrong revocation version or kind")
    core = {f: revocation_list[f] for f in REVOCATION_FIELDS[:7]}
    try:
        digest = sha256_hex(core)
        payload = canonical_json(core).encode("utf-8")
    except Exception as exc:
        return block("MALFORMED_INPUT", f"revocation core is not canonical: {exc}")
    if digest != revocation_list.get("digest"):
        return block("BAD_DIGEST", "revocation digest does not match")
    pinned = [k.lower() for k in (public_keys_hex or []) if isinstance(k, str) and _is_hex(k.lower(), 64)]
    if not pinned:
        return block("ISSUER_KEY_NOT_PINNED", "no pinned revocation key was supplied")
    if not any(verify_ed25519(key, payload, revocation_list.get("signature", "")) for key in pinned):
        return block("BAD_SIGNATURE", "revocation list signature does not verify")
    if not isinstance(now_seconds, int) or isinstance(now_seconds, bool):
        return block("MALFORMED_INPUT", "now_seconds is required")
    if now_seconds > revocation_list["expiresAt"]:
        return block("REVOCATION_EXPIRED", "revocation list has expired")
    if now_seconds < revocation_list["issuedAt"]:
        return block("NOT_YET_VALID", "revocation list is not yet valid")
    return {"decision": "PASS", "code": None, "message": "ok"}


def verify_delegation_chain(root_token, delegations, root_public_keys_hex, now_seconds,
                            revocation_list=None, revocation_public_keys_hex=None) -> dict:
    def block(code, message):
        return {"decision": "BLOCK", "code": code, "message": message}

    try:
        parent = _token_task(root_token)
    except Exception as exc:
        return block("MALFORMED_INPUT", f"rootToken: {exc}")
    try:
        root_digest_ok = sha256_hex(parent) == root_token.get("digest")
    except Exception:
        root_digest_ok = False
    if not root_digest_ok:
        return block("BAD_DIGEST", "root token digest does not match its task")

    root_check = verify_capability_token(root_token, root_public_keys_hex, now_seconds)
    if root_check["decision"] != "PASS":
        return block(root_check["code"] or "ROOT_TOKEN_INVALID", root_check["message"])

    if not isinstance(delegations, list):
        return block("MALFORMED_INPUT", "delegations must be an array")

    expected_signers = {k.lower() for k in (root_public_keys_hex or []) if isinstance(k, str)}
    prev_digest = root_token["digest"]
    chain_tokens = [root_token]
    chain_tasks = [parent]
    last_delegator = None

    for index, link in enumerate(delegations):
        at = f"link{index + 1}"
        if not _exact_fields(link, DELEGATION_FIELDS) or link.get("v") != "RPG/1" or link.get("kind") != "DELEGATION":
            return block("MALFORMED_INPUT", f"{at}: malformed delegation")
        if link.get("parentDigest") != prev_digest:
            return block("PARENT_LINK_MISMATCH", f"{at}: parent digest does not chain")
        delegator = link.get("delegatorPublicKeyHex")
        if delegator not in expected_signers:
            return block("DELEGATOR_NOT_PINNED", f"{at}: delegator is not the expected signer")
        try:
            child_task = _token_task(link["childToken"])
        except Exception as exc:
            return block("MALFORMED_TASK", f"{at}: {exc}")
        try:
            child_digest_ok = sha256_hex(child_task) == link["childToken"].get("digest")
            payload = canonical_json(child_task).encode("utf-8")
        except Exception:
            return block("MALFORMED_TASK", f"{at}: child token is not canonical")
        if not child_digest_ok:
            return block("BAD_DIGEST", f"{at}: child digest does not match")
        if not verify_ed25519(delegator, payload, link["childToken"].get("signature", "")):
            return block("BAD_SIGNATURE", f"{at}: child signature does not verify")
        attenuated = _attenuation_reasons(parent, child_task)
        if attenuated:
            return block("ATTENUATION_FAILED", f"{at}: {attenuated[0]}")
        delegatee = link.get("delegateePublicKeyHex")
        if not _is_hex(delegatee or "", 64):
            return block("MALFORMED_INPUT", f"{at}: delegateePublicKeyHex must be lowercase hex")
        expected_signers = {delegatee}
        last_delegator = delegator
        prev_digest = link["childToken"]["digest"]
        parent = child_task
        chain_tokens.append(link["childToken"])
        chain_tasks.append(child_task)

    leaf_token = chain_tokens[-1]
    leaf_keys = [last_delegator] if last_delegator else (root_public_keys_hex or [])
    leaf_check = verify_capability_token(leaf_token, leaf_keys, now_seconds)
    if leaf_check["decision"] != "PASS":
        return block(leaf_check["code"] or "LEAF_TOKEN_INVALID", leaf_check["message"])

    if revocation_list is not None:
        revocation_keys = revocation_public_keys_hex or root_public_keys_hex
        revocation = verify_revocation_list(revocation_list, revocation_keys, now_seconds)
        if revocation["decision"] != "PASS":
            return block("REVOCATION_INVALID", revocation["message"])
        revoked_digests = set(revocation_list.get("revokedDigests") or [])
        revoked_robots = set(revocation_list.get("revokedRobots") or [])
        if any(token.get("digest") in revoked_digests for token in chain_tokens):
            return block("TOKEN_REVOKED", "a token in this chain is revoked")
        if any(task["robotId"] in revoked_robots for task in chain_tasks):
            return block("ROBOT_REVOKED", "a robot in this chain is revoked")

    return {"decision": "PASS", "code": None, "message": "ok"}


BUNDLE_CORE_FIELDS = (
    "v", "kind", "robotId", "createdAt", "authorizations", "completions", "signerPublicKeyHex",
)
BUNDLE_FIELDS = BUNDLE_CORE_FIELDS + ("digest", "signature")


def verify_bundle(bundle, guard_public_keys_hex, now_seconds) -> dict:
    def block(code, message):
        return {"decision": "BLOCK", "code": code, "message": message, "counts": {"authorizations": 0, "completions": 0}}

    if not _exact_fields(bundle, BUNDLE_FIELDS):
        return block("MALFORMED_INPUT", "bundle must contain exactly the RPG/1 fields")
    if bundle.get("v") != "RPG/1" or bundle.get("kind") != "OFFLINE_BUNDLE":
        return block("MALFORMED_INPUT", "wrong bundle version or kind")
    if not isinstance(bundle.get("authorizations"), list) or not isinstance(bundle.get("completions"), list):
        return block("MALFORMED_INPUT", "authorizations/completions must be arrays")

    core = {field: bundle[field] for field in BUNDLE_CORE_FIELDS}
    try:
        digest = sha256_hex(core)
        payload = canonical_json(core).encode("utf-8")
    except Exception as exc:
        return block("MALFORMED_INPUT", f"bundle core is not canonical: {exc}")
    if digest != bundle.get("digest"):
        return block("BAD_DIGEST", "bundle digest does not match")
    signer = bundle.get("signerPublicKeyHex")
    if not _is_hex(signer or "", 64) or not verify_ed25519(signer, payload, bundle.get("signature", "")):
        return block("BAD_SIGNATURE", "bundle signature does not verify")

    by_receipt_id = {}
    for authorization in bundle["authorizations"]:
        receipt_id = authorization.get("receiptId") if isinstance(authorization, dict) else None
        if not receipt_id:
            return block("MALFORMED_INPUT", "authorization without a receipt id")
        if receipt_id in by_receipt_id:
            return block("DUPLICATE_AUTHORIZATION", f"duplicate authorization {receipt_id}")
        by_receipt_id[receipt_id] = authorization
        checked = verify_authorization_envelope(authorization, guard_public_keys_hex, now_seconds)
        if checked["decision"] != "PASS":
            return block(checked["code"] or "AUTHORIZATION_INVALID", checked["message"])

    seen_completions = set()
    for completion in bundle["completions"]:
        digest_value = completion.get("digest") if isinstance(completion, dict) else None
        if not _is_hex(digest_value or "", 64):
            return block("MALFORMED_INPUT", "completion without a digest")
        if digest_value in seen_completions:
            return block("DUPLICATE_COMPLETION", f"duplicate completion {digest_value}")
        seen_completions.add(digest_value)
        authorization = by_receipt_id.get(completion.get("authorizationReceiptId"))
        if authorization is None:
            return block("COMPLETION_NOT_LINKED", "completion has no authorization in this bundle")
        checked = verify_completion(
            completion,
            authorization["receipt"]["digest"],
            authorization["receiptId"],
            guard_public_keys_hex,
            window=(authorization.get("issuedAt"), authorization.get("expiresAt")),
        )
        if checked["decision"] != "PASS":
            return block(checked["code"] or "COMPLETION_INVALID", checked["message"])

    return {
        "decision": "PASS",
        "code": None,
        "message": "ok",
        "counts": {
            "authorizations": len(bundle["authorizations"]),
            "completions": len(bundle["completions"]),
        },
    }


# --------------------------------------------------------------------------
# Issuance (signing side, mirrors robot-task.js / robot-guard.js /
# robot-completion.js issuance). Verification above stays the trust anchor;
# these helpers exist so a Python robot can produce the same objects the JS
# guard issues — byte for byte, checked against JS-generated vectors.
# --------------------------------------------------------------------------

def _clamp_scalar(digest32: bytes) -> int:
    a = bytearray(digest32)
    a[0] &= 248
    a[31] &= 63
    a[31] |= 64
    return int.from_bytes(a, "little")


def _encode_point(point) -> bytes:
    x, y = point
    data = bytearray(y.to_bytes(32, "little"))
    if x & 1:
        data[31] |= 0x80
    return bytes(data)


def _encode_int(value: int) -> bytes:
    return value.to_bytes(32, "little")


def ed25519_sign(seed_hex: str, message: bytes):
    """Sign with a 32-byte Ed25519 seed (hex). Returns (public_key_hex, signature_hex)."""
    if not _is_hex(seed_hex or "", 64):
        raise ValueError("seed must be 32 bytes of hex")
    seed = bytes.fromhex(seed_hex)
    digest = hashlib.sha512(seed).digest()
    scalar = _clamp_scalar(digest[:32])
    prefix = digest[32:]
    public_key = _encode_point(_scalarmult(_B, scalar))
    r_value = int.from_bytes(hashlib.sha512(prefix + message).digest(), "little") % _L
    r_encoded = _encode_point(_scalarmult(_B, r_value))
    h_value = int.from_bytes(hashlib.sha512(r_encoded + public_key + message).digest(), "little")
    s_value = (r_value + h_value * scalar) % _L
    return public_key.hex(), (r_encoded + _encode_int(s_value)).hex()


def _public_key_from_seed(seed_hex: str) -> str:
    if not _is_hex(seed_hex or "", 64):
        raise ValueError("seed must be 32 bytes of hex")
    digest = hashlib.sha512(bytes.fromhex(seed_hex)).digest()
    return _encode_point(_scalarmult(_B, _clamp_scalar(digest[:32]))).hex()


def issue_capability_token(task, seed_hex: str) -> dict:
    """Issue a capability token for a task dict. Raises ValueError if invalid."""
    normalized = _normalize_task(task)
    payload = canonical_json(normalized).encode("utf-8")
    digest = sha256_hex(normalized)
    public_key, signature = ed25519_sign(seed_hex, payload)
    return {**normalized, "digest": digest, "signature": signature, "_publicKeyHex": public_key}


def sign_measurement(task, measurement, seed_hex: str) -> str:
    """Sign a sensor measurement core. Returns the hex signature."""
    core = {
        "v": "RPG/1",
        "robotId": task["robotId"],
        "operation": task["operation"],
        "value": measurement["value"],
        "unit": measurement["unit"],
        "timestamp": measurement["timestamp"],
    }
    _public, signature = ed25519_sign(seed_hex, canonical_json(core).encode("utf-8"))
    return signature


def issue_completion(authorization, outcome, sensor_seed_hex: str, issuer_seed_hex: str,
                     started_at: int, finished_at: int) -> dict:
    """Issue a completion receipt. Raises ValueError if the window or keys are wrong."""
    if not isinstance(authorization, dict) or authorization.get("kind") != "AUTHORIZATION":
        raise ValueError("an authorization envelope is required")
    task = _normalize_task(authorization["task"])
    sensor_public = _public_key_from_seed(sensor_seed_hex)
    if sensor_public != task["sensorPublicKeyHex"]:
        raise ValueError("sensor seed does not match the sensor bound to the task")
    if not isinstance(started_at, int) or not isinstance(finished_at, int) or finished_at < started_at:
        raise ValueError("completion window is invalid")
    if started_at < authorization["issuedAt"] or finished_at > authorization["expiresAt"]:
        raise ValueError("completion is outside the authorization window")

    core = {
        "v": "RPG/1",
        "kind": "COMPLETION",
        "robotId": authorization["robotId"],
        "operation": authorization["operation"],
        "authorizationDigest": authorization["receipt"]["digest"],
        "authorizationReceiptId": authorization["receiptId"],
        "outcome": outcome,
        "outcomeDigest": sha256_hex(outcome),
        "startedAt": started_at,
        "finishedAt": finished_at,
        "sensorPublicKeyHex": sensor_public,
    }
    payload = canonical_json(core).encode("utf-8")
    digest = sha256_hex(core)
    _sensor_pub, sensor_signature = ed25519_sign(sensor_seed_hex, payload)
    issuer_public, issuer_signature = ed25519_sign(issuer_seed_hex, payload)
    return {
        **core,
        "digest": digest,
        "signature": issuer_signature,
        "sensorSignature": sensor_signature,
        "_issuerPublicKeyHex": issuer_public,
    }


# --------------------------------------------------------------------------
# RoboPay dispatch + tunnel ack (parity with robot/packages/adapters/robopay.js)
# --------------------------------------------------------------------------

ROBOPAY_DISPATCH_FIELDS = (
    "v", "kind", "robotId", "operation", "amountPi", "destination",
    "authorizationDigest", "receiptId", "issuedAt", "expiresAt",
    "provenance", "safety",
)
ROBOPAY_ACK_FIELDS = ("v", "kind", "dispatchDigest", "robotId", "receivedAt", "digest", "signature")
ROBOPAY_VERSION = "ROBOPAY/1"
ROBOPAY_DISPATCH_KIND = "TASK_DISPATCH"
ROBOPAY_ACK_KIND = "TASK_ACK"
ROBOPAY_ACK_MAX_AGE_SECONDS = 300


def verify_robopay_dispatch(dispatch, authorization, guard_public_keys_hex, now_seconds) -> dict:
    """Re-verify a RoboPay task dispatch against its authorization."""
    def block(code, message):
        return {"decision": "BLOCK", "code": code, "message": message}

    if not _exact_fields(dispatch, ROBOPAY_DISPATCH_FIELDS):
        return block("MALFORMED_INPUT", "dispatch must contain exactly the ROBOPAY/1 dispatch fields")
    if dispatch.get("v") != ROBOPAY_VERSION or dispatch.get("kind") != ROBOPAY_DISPATCH_KIND:
        return block("MALFORMED_INPUT", "wrong dispatch version or kind")

    verified = verify_authorization_envelope(authorization, guard_public_keys_hex, now_seconds)
    if verified["decision"] != "PASS":
        return block(verified["code"] or "AUTHORIZATION_INVALID", "underlying authorization does not verify")

    if dispatch.get("authorizationDigest") != authorization["receipt"]["digest"]:
        return block("DIGEST_MATCH", "dispatch does not bind this authorization")
    if dispatch.get("receiptId") != authorization.get("receiptId"):
        return block("RECEIPT_MATCH", "receipt id does not match")
    if dispatch.get("robotId") != authorization.get("robotId"):
        return block("ROBOT_MATCH", "robot id does not match")
    if dispatch.get("operation") != authorization.get("operation"):
        return block("OPERATION_MATCH", "operation does not match")
    if dispatch.get("amountPi") != authorization.get("amount"):
        return block("AMOUNT_MATCH", "amount does not match")
    if dispatch.get("destination") != authorization.get("destination"):
        return block("DESTINATION_MATCH", "destination does not match")
    safety = dispatch.get("safety") or {}
    if not (
        safety.get("gate") == "PAYMENT_AUTHORIZED_BEFORE_DISPATCH"
        and safety.get("executionProof") == "NOT_INCLUDED"
        and safety.get("controllerOwnsSafety") is True
    ):
        return block("SAFETY_GATE", "safety gate fields are not the required constants")
    return {"decision": "PASS", "code": None, "message": "ok"}


def verify_robopay_ack(ack, dispatch, robot_public_key_hex, now_seconds,
                       max_age_seconds=ROBOPAY_ACK_MAX_AGE_SECONDS) -> dict:
    """Verify the robot's signed acknowledgement of a dispatch."""
    def block(code, message):
        return {"decision": "BLOCK", "code": code, "message": message}

    if not _exact_fields(ack, ROBOPAY_ACK_FIELDS):
        return block("MALFORMED_INPUT", "ack must contain exactly the ROBOPAY/1 ack fields")
    if ack.get("v") != ROBOPAY_VERSION or ack.get("kind") != ROBOPAY_ACK_KIND:
        return block("MALFORMED_INPUT", "wrong ack version or kind")
    core = {
        "v": ack["v"],
        "kind": ack["kind"],
        "dispatchDigest": ack["dispatchDigest"],
        "robotId": ack["robotId"],
        "receivedAt": ack["receivedAt"],
    }
    if sha256_hex(core) != ack.get("digest"):
        return block("DIGEST_MATCH", "ack core digest does not match")

    pinned = robot_public_key_hex.lower() if _is_hex(robot_public_key_hex, 64) else None
    if not pinned:
        return block("ROBOT_KEY_PINNED", "a pinned robot public key was supplied")
    signature_ok = (
        _is_hex(ack.get("signature"), 128)
        and verify_ed25519(pinned, canonical_json(core).encode("utf-8"), ack["signature"])
    )
    if not signature_ok:
        return block("SIGNATURE_VALID", "ack signed by the pinned robot key")

    if not isinstance(dispatch, dict) or dispatch.get("kind") != ROBOPAY_DISPATCH_KIND:
        return block("DISPATCH_DIGEST_MATCH", "ack binds this exact dispatch payload")
    if ack.get("dispatchDigest") != sha256_hex(dispatch):
        return block("DISPATCH_DIGEST_MATCH", "ack binds this exact dispatch payload")
    if ack.get("robotId") != dispatch.get("robotId"):
        return block("ROBOT_MATCH", "robot id matches the dispatch")

    received = ack.get("receivedAt")
    issued = dispatch.get("issuedAt")
    if not (
        isinstance(now_seconds, int) and isinstance(received, int)
        and isinstance(issued, int)
        and received >= issued
        and received <= now_seconds + 30
        and now_seconds - received <= max_age_seconds
    ):
        return block("ACK_FRESH", "ack receivedAt is inside the dispatch freshness window")
    return {"decision": "PASS", "code": None, "message": "ok"}


# --------------------------------------------------------------------------
# Merchant attestation (parity with server/attestation.mjs)
# --------------------------------------------------------------------------

ATTESTATION_VERSION = "cg-attest/1"
ATTESTATION_KIND = "MERCHANT_ATTESTATION"
_ED25519_SPKI_PREFIX = bytes.fromhex("302a300506032b6570032100")


def _parse_iso_ms(value):
    """ISO-8601 timestamp -> epoch milliseconds (mirrors Date.parse)."""
    from datetime import datetime, timezone
    if not isinstance(value, str) or not value:
        return None
    text = value[:-1] + "+00:00" if value.endswith("Z") else value
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return int(parsed.timestamp() * 1000)


def _spki_b64_from_pin(entry):
    """Accept an SPKI/base64 pin as-is, or a raw 32-byte hex key wrapped in SPKI."""
    if _is_hex(entry, 64):
        import base64
        return base64.b64encode(_ED25519_SPKI_PREFIX + bytes.fromhex(entry)).decode("ascii")
    return entry


def verify_merchant_attestation(attestation, pinned_issuers, now_seconds) -> dict:
    """Verify a CG-ATTEST/1 merchant attestation offline. Fail-closed."""
    def fail(reason):
        return {"valid": False, "reason": reason}

    if not isinstance(attestation, dict):
        return fail("attestation must be an object")
    if attestation.get("v") != ATTESTATION_VERSION:
        return fail("wrong attestation version")
    if attestation.get("kind") != ATTESTATION_KIND:
        return fail("wrong attestation kind")
    if not isinstance(attestation.get("tenantId"), str) or not attestation.get("tenantId"):
        return fail("tenantId is required")
    refs = attestation.get("receiptRefs")
    if not isinstance(refs, list) or not refs:
        return fail("receiptRefs must be a non-empty array")
    if attestation.get("receiptCount") != len(refs):
        return fail("receiptCount does not match receiptRefs")
    for ref in refs:
        if not (
            isinstance(ref, dict)
            and isinstance(ref.get("receiptId"), str)
            and ref.get("receiptId")
            and _is_hex(ref.get("chainHead"), 64)
        ):
            return fail("receiptRefs are malformed")
    if sha256_hex(refs) != attestation.get("receiptsDigest"):
        return fail("receiptsDigest does not match receiptRefs")
    anchor_root = attestation.get("anchorRoot")
    if anchor_root is not None and not _is_hex(anchor_root, 64):
        return fail("anchorRoot malformed")
    issued_ms = _parse_iso_ms(attestation.get("issuedAt"))
    expires_ms = _parse_iso_ms(attestation.get("expiresAt"))
    if issued_ms is None or expires_ms is None or expires_ms <= issued_ms:
        return fail("validity window malformed")
    now_ms = now_seconds * 1000
    if now_ms < issued_ms:
        return fail("attestation not yet valid")
    if now_ms > expires_ms:
        return fail("attestation expired")
    digest = attestation.get("digest")
    if not _is_hex(digest, 64):
        return fail("digest malformed")
    if attestation.get("id") != f"att_{digest[:24]}":
        return fail("attestation id does not match digest")

    core = {
        "v": attestation.get("v"),
        "kind": attestation.get("kind"),
        "tenantId": attestation.get("tenantId"),
        "tenantName": attestation.get("tenantName"),
        "receiptRefs": refs,
        "receiptCount": attestation.get("receiptCount"),
        "receiptsDigest": attestation.get("receiptsDigest"),
        "anchorRoot": anchor_root,
        "issuedAt": attestation.get("issuedAt"),
        "expiresAt": attestation.get("expiresAt"),
        "issuer": attestation.get("issuer"),
    }
    try:
        canonical_core = canonical_json(core)
    except Exception:
        return fail("attestation core is not canonical")
    if sha256_hex(core) != digest:
        return fail("digest does not match attestation core")

    pins = {_spki_b64_from_pin(entry) for entry in (pinned_issuers or []) if isinstance(entry, str)}
    if attestation.get("issuer") not in pins:
        return fail("attestation was not signed by a published issuer key")

    import base64
    try:
        issuer_der = base64.b64decode(str(attestation.get("issuer")), validate=True)
    except Exception:
        return fail("issuer is not a readable Ed25519 public key")
    if len(issuer_der) < 32:
        return fail("issuer is not a readable Ed25519 public key")
    raw_public_key_hex = issuer_der[-32:].hex()

    try:
        signature_hex = base64.b64decode(str(attestation.get("signature") or ""), validate=True).hex()
    except Exception:
        return fail("signature does not verify")
    if not verify_ed25519(raw_public_key_hex, canonical_core.encode("utf-8"), signature_hex):
        return fail("signature does not verify")
    return {"valid": True, "reason": "ok"}
