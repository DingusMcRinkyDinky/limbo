"""Active Worlds DirectX-text animation .seq (AW 5.1 build 1172+, skinned/CAV avatars).

Per the AW wiki "DX Animation" page: header `xof 0303txt 0032`, one AnimationSet,
`AnimTicksPerSecond { 30; }`, per bone `Animation { {bone} AnimationKey {...} }` with
key type 0 = rotation (4 floats, quaternion w x y z), type 2 = position (3 floats).
The first key of every limb is assumed to be the neutral pose; interpolation is
linear; lines are at most 250 characters, CRLF.

Open point: DirectX tooling traditionally stores rotation keys as the inverse
quaternion (w, -x, -y, -z). Whether the AW browser expects that is not documented;
`conjugate=True` writes that form. Settle it in-world and fix the default.
"""
from __future__ import annotations

import math

from . import quat as Q
from .seq_text import SeqAnimation

TICKS_PER_SECOND = 30


def format_dx_seq(anim: SeqAnimation, set_name: str = "limbo", conjugate: bool = False,
                  write_positions: str = "pelvis") -> str:
    """write_positions: 'pelvis' (default), 'all' or 'none'."""
    tps = TICKS_PER_SECOND
    lines = ["xof 0303txt 0032", "", f"AnimTicksPerSecond {{", f" {tps};", "}", "", f"AnimationSet {set_name} {{"]
    for lb in anim.limbs:
        keys = lb.keys
        # collapse keys that fall on the same tick (30 fps grid); tick 0 keeps its first
        # key so a neutral key at 0 ms survives the pose at 1 ms
        ticks: dict[int, object] = {}
        for k in keys:
            t = int(round(k.t_ms / 1000.0 * tps))
            if t == 0 and 0 in ticks:
                continue
            ticks[t] = k
        ordered = [ticks[t] for t in sorted(ticks)]
        lines.append(f" Animation {{")
        lines.append(f"  {{{lb.name}}}")
        lines.append("  AnimationKey {")
        lines.append("   0;")
        lines.append(f"   {len(ordered)};")
        for i, t in enumerate(sorted(ticks)):
            k = ticks[t]
            q = Q.canonical(Q.from_axis_angle(k.axis, math.radians(k.angle_deg)))
            if conjugate:
                q = Q.conj(q)
            sep = ";;" if i == len(ordered) - 1 else ";;,"
            lines.append(f"   {t};4;{q[0]:.6f},{q[1]:.6f},{q[2]:.6f},{q[3]:.6f}{sep}")
        lines.append("  }")
        classic = lb.name.lower().replace("aw_", "")
        want_pos = write_positions == "all" or (write_positions == "pelvis" and classic == "pelvis")
        if want_pos and any(Q.vlen(k.trans) > 1e-6 for k in keys):
            lines.append("  AnimationKey {")
            lines.append("   2;")
            lines.append(f"   {len(ordered)};")
            for i, t in enumerate(sorted(ticks)):
                k = ticks[t]
                sep = ";;" if i == len(ordered) - 1 else ";;,"
                lines.append(f"   {t};3;{k.trans[0]:.5f},{k.trans[1]:.5f},{k.trans[2]:.5f}{sep}")
            lines.append("  }")
        lines.append(" }")
    lines.append("}")
    return "\r\n".join(lines) + "\r\n"


def looks_like_dx_seq(data: bytes) -> bool:
    return data.lstrip()[:3] == b"xof"


# --- reading ----------------------------------------------------------------------------

def _read_tokens(data: bytes):
    """Tokens of a DirectX file in any of its forms (text, binary, compressed)."""
    from .xmodel import ModelFormatError, _bin_tokens, _text_tokens, mszip_decompress
    fmt = data[8:12]
    float_size = 8 if data[12:16] == b"0064" else 4
    body = data[16:]
    if fmt in (b"tzip", b"bzip"):
        body = mszip_decompress(body)
    if fmt in (b"txt ", b"tzip"):
        return _text_tokens(body.decode("latin-1"))
    if fmt in (b"bin ", b"bzip"):
        return _bin_tokens(body, float_size)
    raise ModelFormatError(f"unsupported DirectX format {fmt!r}")


def read_dx_seq(data: bytes, reading: str = "file") -> tuple[SeqAnimation, dict]:
    """A DirectX animation .seq -> SeqAnimation (avatar file frame, like the text format).

    Keys are absolute local transforms, as DirectX players use them. For the skinned
    avatars seen so far every bone's rest rotation is identity and the pelvis rests at
    the origin, so absolute rotations are the rest-relative ones the text format stores,
    and the pelvis position is its offset. Position keys of the other bones only repeat
    their fixed bone offsets and are left out (reported in info).
    reading: 'file' (keys already in the avatar file frame) or 'conjugate' (inverse
    quaternions, as some DirectX tools write them)."""
    from .seq_text import SeqKey, SeqLimb
    toks = _read_tokens(data)
    i, n = 0, len(toks)
    tps = 4800.0                        # the DirectX default when no AnimTicksPerSecond is given
    anims: list = []                    # (frame name, {type: [(tick, values)]})

    def num():
        nonlocal i
        k, v = toks[i]
        i += 1
        if k != "num":
            raise ValueError(f"expected a number in the DirectX sequence, found {k} {v!r}")
        return v

    def skip_block():
        nonlocal i
        depth = 1
        while depth and i < n:
            k = toks[i][0]
            i += 1
            depth += 1 if k == "{" else (-1 if k == "}" else 0)

    while i < n:
        k, v = toks[i]
        if k == "name" and v == "AnimTicksPerSecond":
            i += 2                                         # name, {
            tps = num()
            skip_block()
        elif k == "name" and v == "AnimationSet":
            i += 1
            if toks[i][0] in ("name", "str"):
                i += 1
            i += 1                                         # {
            while i < n and toks[i][0] != "}":
                k2, v2 = toks[i]
                if k2 == "name" and v2 == "AnimTicksPerSecond":
                    i += 2
                    tps = num()
                    skip_block()
                    continue
                if k2 == "name" and v2 == "Animation":
                    i += 1
                    if toks[i][0] in ("name", "str"):
                        i += 1
                    i += 1                                 # {
                    frame, keys = None, {}
                    while i < n and toks[i][0] != "}":
                        k3, v3 = toks[i]
                        if k3 == "{":                      # {frame reference}
                            frame = toks[i + 1][1]
                            i += 3
                        elif k3 == "name" and v3 == "AnimationKey":
                            i += 2
                            ktype = int(num())
                            count = int(num())
                            lst = []
                            for _ in range(count):
                                tick = num()
                                nv = int(num())
                                lst.append((tick, [num() for _ in range(nv)]))
                            keys[ktype] = lst
                            skip_block()
                        elif k3 == "name":                 # AnimationOptions and the like
                            i += 1
                            if toks[i][0] != "{":
                                i += 1
                            i += 1
                            skip_block()
                        else:
                            i += 1
                    i += 1                                 # } of Animation
                    if frame:
                        anims.append((frame, keys))
                    continue
                if k2 == "name":
                    i += 1
                    if toks[i][0] != "{":
                        i += 1
                    i += 1
                    skip_block()
                    continue
                i += 1
            i += 1
        else:
            i += 1
    if not anims:
        raise ValueError("no Animation blocks found in the DirectX sequence")
    last_tick = max(t for _, keys in anims for lst in keys.values() for t, _ in lst)
    anim = SeqAnimation(duration_ms=max(1, int(round(last_tick / tps * 1000.0))))
    dropped_pos = []
    for frame, keys in anims:
        rots = {int(round(t / tps * 1000.0)): v for t, v in keys.get(0, [])}
        poss = {int(round(t / tps * 1000.0)): v for t, v in keys.get(2, [])}
        for t, m in keys.get(4, []):                       # full matrices: rotation part and translation
            pass
        classic = frame.lower().replace("aw_", "")
        is_pelvis = classic == "pelvis"
        if poss and not is_pelvis:
            dropped_pos.append(frame)
        times = sorted(set(rots) | (set(poss) if is_pelvis else set()))
        lb = SeqLimb(frame)
        for t in times:
            q = rots.get(t)
            if q is None:                                  # interpolate rotation onto a position-only time
                ts = sorted(rots)
                prev = max([x for x in ts if x <= t], default=ts[0]) if ts else None
                q = rots[prev] if prev is not None else [1.0, 0.0, 0.0, 0.0]
            qq = Q.normalize((q[0], q[1], q[2], q[3]))
            if reading == "conjugate":
                qq = Q.conj(qq)
            axis, ang = Q.to_axis_angle(Q.canonical(qq))
            p = poss.get(t)
            if is_pelvis and p is None and poss:
                ts = sorted(poss)
                p = poss[max([x for x in ts if x <= t], default=ts[0])]
            trans = (p[0], p[1], p[2]) if (is_pelvis and p) else (0.0, 0.0, 0.0)
            lb.keys.append(SeqKey(t, axis, math.degrees(ang), trans))
        if lb.keys:
            if lb.keys[-1].t_ms < anim.duration_ms:
                k = lb.keys[-1]
                lb.keys.append(SeqKey(anim.duration_ms, k.axis, k.angle_deg, k.trans))
            anim.limbs.append(lb)
    return anim, {"ticks_per_second": tps, "positions_left_out": dropped_pos}
