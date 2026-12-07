"""SLH-DSA Python verifier parity tests.

Run: python3 python/test_slhdsa_verify.py
Vectors: NIST ACVP (pq/test/slhdsa-acvp.json, internal interface) and a
JS-produced deterministic 128f signature (pq/test/slhdsa128f-vector.json).
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from slhdsa_verify import slhdsa_verify, slhdsa_verify_internal  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
checks = 0


def ok(name, cond):
    global checks
    checks += 1
    print(f"{'ok  ' if cond else 'FAIL'} {name}")
    if not cond:
        raise AssertionError(name)


acvp = json.loads((ROOT / "pq/test/slhdsa-acvp.json").read_text())

# ACVP internal vectors: SHA2-128s valid + modified (SIGHT tamper)
for entry in acvp["sigVer"]["SLH-DSA-SHA2-128s"]:
    result = slhdsa_verify_internal(
        bytes.fromhex(entry["pk"]),
        bytes.fromhex(entry["message"]),
        bytes.fromhex(entry["signature"]),
        "SLH-DSA-SHA2-128s",
    )
    ok(f"ACVP SHA2-128s tc{entry['tcId']} -> {entry['testPassed']}", result == entry["testPassed"])

# ACVP internal valid vectors for the second SHA2 set implemented here (128f)
entry = acvp["sigVerAll"]["SLH-DSA-SHA2-128f"]
result = slhdsa_verify_internal(
    bytes.fromhex(entry["pk"]),
    bytes.fromhex(entry["message"]),
    bytes.fromhex(entry["signature"]),
    "SLH-DSA-SHA2-128f",
)
ok("ACVP SHA2-128f valid internal vector", result is True)

# JS-produced deterministic external signature (128f)
vec = json.loads((ROOT / "pq/test/slhdsa128f-vector.json").read_text())
sig = bytes.fromhex(vec["signatureHex"])
pk = bytes.fromhex(vec["publicKeyHex"])
msg = vec["messageUtf8"].encode()
ok("JS 128f signature verifies in Python", slhdsa_verify(pk, msg, sig, vec["parameterSet"]) is True)
forged = bytearray(sig)
forged[1000] ^= 0xFF
ok("JS 128f tampered signature rejected", slhdsa_verify(pk, msg, bytes(forged), vec["parameterSet"]) is False)
ok("JS 128f wrong message rejected", slhdsa_verify(pk, b"other", sig, vec["parameterSet"]) is False)
ok("truncated signature rejected", slhdsa_verify(pk, msg, sig[:100], vec["parameterSet"]) is False)
ok("unsupported set rejected", slhdsa_verify(pk, msg, sig, "SLH-DSA-SHA2-256s") is False)

print(f"\n{checks} checks passed, 0 failed")
