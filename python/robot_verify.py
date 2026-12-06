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
