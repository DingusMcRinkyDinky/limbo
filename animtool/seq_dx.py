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


def format_dx_seq(anim: SeqAnimation, set_name: str = "animtool", conjugate: bool = False,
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
