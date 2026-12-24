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
import re

from . import aw_names
from . import quat as Q
from .seq_text import SeqAnimation, end_key

TICKS_PER_SECOND = 30


def format_dx_seq(anim: SeqAnimation, set_name: str = "limbo", conjugate: bool = False,
                  write_positions: str = "pelvis") -> str:
    """write_positions: 'pelvis' (default), 'all' or 'none'."""
    tps = TICKS_PER_SECOND
    lines = ["xof 0303txt 0032", "", f"AnimTicksPerSecond {{", f" {tps};", "}", "", f"AnimationSet {set_name} {{"]
    any_known = any(aw_names.client_knows(lb.name) for lb in anim.limbs)
    for lb in anim.limbs:
        if not lb.keys:
            continue
        keys = end_key(lb.keys, anim.duration_ms)
        # collapse keys that fall on the same tick (30 fps grid); tick 0 keeps its first
        # key so a neutral key at 0 ms survives the pose at 1 ms
        ticks: dict[int, object] = {}
        for k in keys:
            t = int(round(k.t_ms / 1000.0 * tps))
            if t == 0 and 0 in ticks:
                continue
            ticks[t] = k
        ordered = [ticks[t] for t in sorted(ticks)]
        # Active Worlds counts every nameless Animation as a joint, and refuses a file where it knows fewer
        # than half of them. It passes over those with a name: the ones carried along for Second Life.
        lines.append(" Animation {" if aw_names.client_knows(lb.name) or not any_known else " Animation carried {")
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


def _matrix_quat(m: list[float]) -> tuple[float, float, float, float]:
    """The rotation (w, x, y, z) in a 4x4 matrix with rows as axes."""
    from .ground import _quat_from_rowmajor3
    return _quat_from_rowmajor3(m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10])


def _is_pelvis(name: str | None) -> bool:
    return name is not None and name.lower().removeprefix("armature_").replace("aw_", "") == "pelvis"


def _tick_rates(tps: float) -> tuple[float, float]:
    """(for the keys, for the length) as the original program takes a number of ticks per second."""
    if tps > 200:
        return 200.0, 2.0
    return max(2.0, tps), max(2.0, tps)


def read_dx_seq(data: bytes, reading: str = "file") -> tuple[SeqAnimation, dict]:
    """A DirectX animation .seq -> SeqAnimation (avatar file frame, like the text format).

    Read as the original program does: rotation and movement keys are paired by their order, with the
    times of the block that comes last; the first key begins the sequence and the last one ends it. The
    pelvis moves by its position as it stands, the other bones by how far they are from their first one.
    For the skinned avatars seen so far every bone's rest rotation is identity and the pelvis rests at
    the origin, so absolute rotations are the rest-relative ones the text format stores.
    reading: 'file' (keys already in the avatar file frame) or 'conjugate' (inverse
    quaternions, as some DirectX tools write them)."""
    from .seq_text import SeqKey, SeqLimb, overlay, play_times, same_joint
    toks = _read_tokens(data)
    i, n = 0, len(toks)
    warn: list[str] = []
    if data[:4] != b"xof " or data[8:12] != b"txt ":
        warn.append("Active Worlds refuses it: it reads DirectX sequences in text form only")
    elif re.search(rb"\bAnimation\{", data):
        warn.append("Active Worlds passes over a joint written Animation{: there must be a space before the {")
    one_line = re.search(rb"AnimTicksPerSecond[ \t]*\{[ \t]*[0-9]", data) if data[8:12] == b"txt " else None
    tps = float(TICKS_PER_SECOND)       # when the file says nothing
    anims: list = []                    # (joint name, [[second, rotation or None, position or None], ...])
    last_tick = 0.0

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

    def ticks():
        nonlocal i, tps
        i += 2                                             # name, {
        given = num()
        tps = 2.0 if one_line else given
        if one_line:
            warn.append("Active Worlds plays it at 2 ticks a second: the number after AnimTicksPerSecond "
                        "must stand on a line of its own")
        elif given > 200:
            warn.append(f"Active Worlds plays it wrong: {given:g} ticks a second, and it takes 200 at most")
        skip_block()

    while i < n:
        k, v = toks[i]
        if k == "name" and v == "AnimTicksPerSecond":
            ticks()
        elif k == "name" and v == "AnimationSet":
            i += 1
            if toks[i][0] in ("name", "str"):
                i += 1
            i += 1                                         # {
            while i < n and toks[i][0] != "}":
                k2, v2 = toks[i]
                if k2 == "name" and v2 == "AnimTicksPerSecond":
                    ticks()
                    continue
                if k2 == "name" and v2 == "Animation":
                    i += 1
                    named = toks[i][0] in ("name", "str")
                    if named:
                        i += 1
                    i += 1                                 # {
                    frame, keys = None, []
                    while i < n and toks[i][0] != "}":
                        k3, v3 = toks[i]
                        if k3 == "{":                      # {frame reference}
                            frame = toks[i + 1][1]
                            i += 3
                        elif k3 == "name" and v3 == "AnimationKey":
                            i += 2
                            ktype = int(num())
                            if ktype > 4:
                                warn.append(f"Active Worlds refuses it: it has keys of type {ktype} (0 to 4 are fine)")
                            count = int(num())
                            keys.extend([0.0, None, None] for _ in range(count - len(keys)))
                            for key in keys[:count]:
                                tick = num()
                                last_tick = max(last_tick, tick)
                                key[0] = tick / _tick_rates(tps)[0]
                                values = [num() for _ in range(int(num()))]
                                if ktype == 0 and len(values) >= 4:
                                    key[1] = values[:4]
                                elif ktype == 2 and len(values) >= 3:
                                    key[2] = values[:3]
                                elif ktype in (3, 4) and len(values) >= 16:
                                    key[2] = values[12:15]
                                    if not _is_pelvis(frame):      # its turn is not taken from a matrix
                                        key[1] = _matrix_quat(values)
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
                        if frame.lower().startswith("armature_"):
                            frame = frame[len("armature_"):]
                        if named and aw_names.client_knows(frame):
                            warn.append(f"{frame}: Active Worlds passes over it, because its Animation has a name")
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
    frames = math.ceil(last_tick * TICKS_PER_SECOND / _tick_rates(tps)[1] - 1e-6)
    anim = SeqAnimation(duration_ms=max(1, int(round(frames / TICKS_PER_SECOND * 1000.0))), warnings=warn)
    known: dict = {}
    for frame, keys in anims:
        joint = same_joint(frame)
        origin = (0.0, 0.0, 0.0) if _is_pelvis(frame) else next((p for _, _, p in keys[:1] if p), (0.0, 0.0, 0.0))
        out = []
        for second, q, p in keys:
            qq = Q.normalize((q[0], q[1], q[2], q[3])) if q else Q.IDENTITY
            if reading == "conjugate":
                qq = Q.conj(qq)
            axis, ang = Q.to_axis_angle(Q.canonical(qq))
            trans = Q.vsub((p[0], p[1], p[2]), origin) if p else (0.0, 0.0, 0.0)
            out.append(SeqKey(int(round(second * 1000.0)), axis, math.degrees(ang), trans))
        if joint in known:
            known[joint].keys = overlay(known[joint].keys, out)
        elif out:
            lb = SeqLimb(frame, out)
            anim.limbs.append(lb)
            if joint is not None:
                known[joint] = lb
    for lb in anim.limbs:
        lb.keys = play_times(lb.keys, anim.duration_ms)
    return anim, {"ticks_per_second": tps}
