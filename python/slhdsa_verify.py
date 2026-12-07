"""SLH-DSA-SHA2 verification (128s/128f) — independent stdlib-only verifier.

This is a second implementation of the FIPS 205 verification path for
the SHA2 category-1 parameter sets, written directly from the standard's
algorithms (ADRS-tweakable SHA-256 hashes, WOTS+ pk-from-signature,
FORS pk reconstruction, hypertree verification, MGF1-based Hmsg). It
exists so a JS implementation bug cannot silently agree with itself:
the vectors in pq/test/slhdsa-acvp.json (NIST ACVP) and
pq/test/slhdsa128f-vector.json (JS-produced) must verify here too, and
modified signatures must not.

Scope: verification only, SHA2 128s/128f only (n=16). Signing and the
other parameter sets remain in the JS engine (pq/src/slhdsa.js).
"""

import hashlib
import hmac
import struct

PARAMS = {
    "SLH-DSA-SHA2-128s": {"n": 16, "h": 63, "d": 7, "a": 12, "k": 14},
    "SLH-DSA-SHA2-128f": {"n": 16, "h": 66, "d": 22, "a": 6, "k": 33},
}

_W = 16
_ELL1 = 32
_ELL2 = 3
_ELL = 35

# ADRS types
_WOTS_HASH, _WOTS_PK, _TREE, _FORS_TREE, _FORS_ROOTS = 0, 1, 2, 3, 4


def _adrs(layer=0, tree=0, type_=0, kp=0, a=0, b=0):
    ad = bytearray(32)
    struct.pack_into(">I", ad, 0, layer)
    ad[4:16] = tree.to_bytes(12, "big")
    struct.pack_into(">I", ad, 16, type_)
    struct.pack_into(">I", ad, 20, kp)
    struct.pack_into(">I", ad, 24, a)
    struct.pack_into(">I", ad, 28, b)
    return bytes(ad)


def _compress(ad):
    return bytes([ad[3]]) + ad[8:16] + bytes([ad[19]]) + ad[20:32]


def _thash(pk_seed, adrs, data, n):
    # Category-1 SHA2 sets: every tweakable hash is SHA-256, truncated to n.
    return hashlib.sha256(pk_seed + b"\x00" * (64 - n) + _compress(adrs) + data).digest()[:n]


def _mgf1(seed, out_len):
    out = b""
    counter = 0
    while len(out) < out_len:
        out += hashlib.sha256(seed + struct.pack(">I", counter)).digest()
        counter += 1
    return out[:out_len]


def _hash_message(R, pk, message_prime, p):
    n = p["n"]
    hp = p["h"] // p["d"]
    fors_msg_bytes = (p["k"] * p["a"] + 7) // 8
    tree_bytes = (hp * (p["d"] - 1) + 7) // 8
    leaf_bytes = (hp + 7) // 8
    seed_hash = hashlib.sha256(R + pk + message_prime).digest()
    digest = _mgf1(R + pk[:n] + seed_hash, fors_msg_bytes + tree_bytes + leaf_bytes)
    fors_bytes = digest[:fors_msg_bytes]
    o = fors_msg_bytes
    tree = int.from_bytes(digest[o:o + tree_bytes], "big")
    if p["d"] > 1:
        tree &= (1 << (hp * (p["d"] - 1))) - 1
    else:
        tree = 0
    o += tree_bytes
    leaf = int.from_bytes(digest[o:o + leaf_bytes], "big") & ((1 << hp) - 1)
    return fors_bytes, tree, leaf


def _chain(x, start, steps, pk_seed, layer, tree, kp, chain_idx, n):
    value = x
    for j in range(start, start + steps):
        ad = _adrs(layer, tree, _WOTS_HASH, kp, chain_idx, j)
        value = _thash(pk_seed, ad, value, n)
    return value


def _chain_lengths(message, n):
    lengths = []
    for i in range(_ELL1):
        byte = message[i >> 1]
        lengths.append(byte >> 4 if i % 2 == 0 else byte & 0x0F)
    csum = sum(_W - 1 - v for v in lengths)
    csum <<= 4  # 8 - (ell2*4 % 8) for ell2=3
    csum_bytes = csum.to_bytes(2, "big")
    for i in range(_ELL2):
        byte = csum_bytes[i >> 1]
        lengths.append(byte >> 4 if i % 2 == 0 else byte & 0x0F)
    return lengths


def _indices(fors_bytes, p):
    out = []
    offset = 0
    for _ in range(p["k"]):
        idx = 0
        for _ in range(p["a"]):
            bit = (fors_bytes[offset >> 3] >> (7 - (offset & 7))) & 1
            idx = (idx << 1) | bit
            offset += 1
        out.append(idx)
    return out


def _combine(node, auth, leaf_idx, pk_seed, adrs_for_level, n):
    current = node
    idx = leaf_idx
    for level in range(len(auth)):
        ad = adrs_for_level(level + 1, idx >> 1)
        if idx % 2 == 1:
            current = _thash(pk_seed, ad, auth[level] + current, n)
        else:
            current = _thash(pk_seed, ad, current + auth[level], n)
        idx >>= 1
    return current


def _fors_pk_from_sig(sig_fors, fors_bytes, pk_seed, tree, kp_hyp, p):
    n = p["n"]
    idxs = _indices(fors_bytes, p)
    roots = []
    per_tree = (1 + p["a"]) * n
    for i in range(p["k"]):
        seg = sig_fors[i * per_tree:(i + 1) * per_tree]
        secret = seg[:n]
        auth = [seg[n + lvl * n:n + (lvl + 1) * n] for lvl in range(p["a"])]
        global_idx = idxs[i] + i * (1 << p["a"])
        leaf = _thash(pk_seed, _adrs(0, tree, _FORS_TREE, kp_hyp, 0, global_idx), secret, n)
        root = _combine(
            leaf, auth, global_idx, pk_seed,
            lambda h, ix: _adrs(0, tree, _FORS_TREE, kp_hyp, h, ix), n,
        )
        roots.append(root)
    return _thash(pk_seed, _adrs(0, tree, _FORS_ROOTS, kp_hyp, 0, 0), b"".join(roots), n)


def slhdsa_verify_internal(public_key, message_prime, signature, parameter_set):
    """Verify with an already-framed internal message M'. False on any malformation."""
    try:
        p = PARAMS[parameter_set]
    except KeyError:
        return False
    try:
        n = p["n"]
        hp = p["h"] // p["d"]
        if len(public_key) != 2 * n:
            return False
        sig_len = n + p["k"] * (1 + p["a"]) * n + p["d"] * (_ELL + hp) * n
        if len(signature) != sig_len:
            return False
        pk_seed = public_key[:n]
        pk_root = public_key[n:2 * n]
        R = signature[:n]
        fors_len = p["k"] * (1 + p["a"]) * n
        sig_fors = signature[n:n + fors_len]
        sig_ht = signature[n + fors_len:]

        fors_bytes, tree, leaf_idx = _hash_message(R, public_key, message_prime, p)
        node = _fors_pk_from_sig(sig_fors, fors_bytes, pk_seed, tree, leaf_idx, p)

        offset = 0
        mask = (1 << hp) - 1
        for layer in range(p["d"]):
            chunks = [sig_ht[offset + i * n:offset + (i + 1) * n] for i in range(_ELL)]
            offset += _ELL * n
            lengths = _chain_lengths(node, n)
            endpoints = b"".join(
                _chain(chunks[i], lengths[i], _W - 1 - lengths[i], pk_seed, layer, tree, leaf_idx, i, n)
                for i in range(_ELL)
            )
            leaf_node = _thash(pk_seed, _adrs(layer, tree, _WOTS_PK, leaf_idx, 0, 0), endpoints, n)
            auth = [sig_ht[offset + lvl * n:offset + (lvl + 1) * n] for lvl in range(hp)]
            offset += hp * n
            node = _combine(
                leaf_node, auth, leaf_idx, pk_seed,
                lambda h, ix, layer=layer, tree=tree: _adrs(layer, tree, _TREE, 0, h, ix), n,
            )
            leaf_idx = tree & mask
            tree >>= hp
        return hmac.compare_digest(node, pk_root)
    except Exception:
        return False


def slhdsa_verify(public_key, message, signature, parameter_set, context=b""):
    """External pure framing: M' = 0x00 || |ctx| || ctx || M."""
    if len(context) > 255:
        return False
    m_prime = bytes([0, len(context)]) + context + message
    return slhdsa_verify_internal(public_key, m_prime, signature, parameter_set)
