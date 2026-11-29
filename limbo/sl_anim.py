"""Second Life internal animation format (.anim), version 1.0.

Layout (little-endian) follows LLKeyframeMotion::deserialize / serialize in the
viewer and scripts/content_tools/anim_tool.py. Quantization follows llquantize.h.
"""
from __future__ import annotations

import math
import struct
from dataclasses import dataclass, field

from . import quat as Q
from .clip import Clip, Track

U16MAX = 65535
MAX_PELVIS_OFFSET = 5.0  # LL_MAX_PELVIS_OFFSET, metres
CONSTRAINT_SIZE = 86
MAX_ANIM_DURATION = 60.0  # seconds; longer files are refused on upload, .anim and .bvh alike


class AnimFormatError(ValueError):
    pass


def u16_to_f32(ival: int, lower: float, upper: float) -> float:
    """llquantize.h U16_to_F32, including the snap-to-zero of tiny values."""
    if ival < 0 or ival > U16MAX:
        raise AnimFormatError(f"U16 out of range: {ival}")
    delta = upper - lower
    val = ival / U16MAX * delta + lower
    if abs(val) < delta / U16MAX:
        val = 0.0
    return val


def f32_to_u16(val: float, lower: float, upper: float) -> int:
    """Inverse of u16_to_f32. The viewer floors; we round, which is more accurate
    and still decodes to within half a quantization step."""
    val = min(max(val, lower), upper)
    return int(round((val - lower) / (upper - lower) * U16MAX))


@dataclass
class Constraint:
    chain_length: int
    constraint_type: int
    source_volume: str
    source_offset: tuple[float, float, float]
    target_volume: str
    target_offset: tuple[float, float, float]
    target_dir: tuple[float, float, float]
    ease_in_start: float
    ease_in_stop: float
    ease_out_start: float
    ease_out_stop: float


@dataclass
class AnimInfo:
    """Header facts worth showing in `inspect`, beyond what Clip carries."""
    version: int
    sub_version: int
    num_joints: int
    num_constraints: int
    size: int
    joints: list[tuple[str, int, int, int]] = field(default_factory=list)  # name, priority, nrot, npos


class _Reader:
    def __init__(self, data: bytes):
        self.data = data
        self.off = 0

    def unpack(self, fmt: str):
        fmt = "<" + fmt
        size = struct.calcsize(fmt)
        if self.off + size > len(self.data):
            raise AnimFormatError(f"truncated file at offset {self.off}")
        vals = struct.unpack_from(fmt, self.data, self.off)
        self.off += size
        return vals

    def string(self) -> str:
        end = self.data.find(b"\0", self.off)
        if end < 0:
            raise AnimFormatError("unterminated string")
        s = self.data[self.off:end].decode("latin-1")
        self.off = end + 1
        return s

    def fixed_string(self, n: int) -> str:
        raw = self.data[self.off:self.off + n]
        self.off += n
        return raw.split(b"\0", 1)[0].decode("latin-1")


def read_anim(data: bytes, name: str = "") -> tuple[Clip, AnimInfo]:
    r = _Reader(data)
    version, sub_version, base_priority, duration = r.unpack("HHif")
    if (version, sub_version) != (1, 0):
        raise AnimFormatError(f"unsupported .anim version {version}.{sub_version}")
    emote = r.string()
    loop_in, loop_out, loop, ease_in, ease_out, hand_pose, num_joints = r.unpack("ffiffIi")
    if num_joints < 0 or num_joints > 1000:
        raise AnimFormatError(f"implausible joint count {num_joints}")

    clip = Clip(
        name=name, duration=duration, loop=bool(loop), loop_in=loop_in, loop_out=loop_out,
        ease_in=ease_in, ease_out=ease_out, base_priority=base_priority, hand_pose=hand_pose,
        emote=emote, source="anim",
    )
    info = AnimInfo(version, sub_version, num_joints, 0, len(data))

    for _ in range(num_joints):
        jname = r.string()
        (priority, nrot) = r.unpack("ii")
        if nrot < 0:
            raise AnimFormatError(f"negative rotation key count for {jname}")
        tr = Track(jname, priority=priority)
        for _ in range(nrot):
            t, x, y, z = r.unpack("HHHH")
            q = Q.from_vector_part(
                u16_to_f32(x, -1.0, 1.0), u16_to_f32(y, -1.0, 1.0), u16_to_f32(z, -1.0, 1.0)
            )
            tr.rot.append((u16_to_f32(t, 0.0, duration), q))
        (npos,) = r.unpack("i")
        if npos < 0:
            raise AnimFormatError(f"negative position key count for {jname}")
        for _ in range(npos):
            t, x, y, z = r.unpack("HHHH")
            p = (
                u16_to_f32(x, -MAX_PELVIS_OFFSET, MAX_PELVIS_OFFSET),
                u16_to_f32(y, -MAX_PELVIS_OFFSET, MAX_PELVIS_OFFSET),
                u16_to_f32(z, -MAX_PELVIS_OFFSET, MAX_PELVIS_OFFSET),
            )
            tr.pos.append((u16_to_f32(t, 0.0, duration), p))
        tr.rot.sort(key=lambda k: k[0])
        tr.pos.sort(key=lambda k: k[0])
        clip.tracks[jname] = tr
        info.joints.append((jname, priority, nrot, npos))

    (ncons,) = r.unpack("i")
    if ncons < 0 or ncons > 1000:
        raise AnimFormatError(f"implausible constraint count {ncons}")
    constraints = []
    for _ in range(ncons):
        chain_length, ctype = r.unpack("BB")
        src_vol = r.fixed_string(16)
        src_off = r.unpack("fff")
        tgt_vol = r.fixed_string(16)
        tgt_off = r.unpack("fff")
        tgt_dir = r.unpack("fff")
        eis, eist, eos, eost = r.unpack("ffff")
        constraints.append(Constraint(chain_length, ctype, src_vol, src_off, tgt_vol, tgt_off, tgt_dir, eis, eist, eos, eost))
    clip.extra["constraints"] = constraints
    info.num_constraints = ncons
    if r.off != len(data):
        raise AnimFormatError(f"{len(data) - r.off} trailing bytes after constraints")
    return clip, info


def unknown_joints(clip: Clip) -> list[str]:
    """Track names Second Life's skeleton has no joint for (Active Worlds-only limbs such as hair).
    Uploading a .anim reads it against the avatar's skeleton and refuses the whole file when any
    joint name is unknown (LLKeyframeMotion::deserialize with allow_invalid_joints=false)."""
    from .sl_skeleton import default_skeleton
    skel = default_skeleton()
    return [n for n in clip.tracks if skel.resolve(n) is None or n in ("mScreen", "mRoot")]


def upload_problems(clip: Clip) -> list[str]:
    """Reasons Second Life would refuse this clip on upload, in plain words (empty: none known)."""
    out = []
    if clip.duration > MAX_ANIM_DURATION:
        out.append(f"Second Life takes animations of up to {MAX_ANIM_DURATION:.0f} seconds; this one is "
                   f"{clip.duration:.1f} s. Select a part of {MAX_ANIM_DURATION:.0f} s or less and save that.")
    if not set(clip.tracks) - set(unknown_joints(clip)):
        out.append("none of the limbs has a Second Life joint, so there is nothing to save")
    return out


def write_anim(clip: Clip, known_only: bool = True) -> bytes:
    """known_only: leave out the tracks Second Life has no joint for (see unknown_joints); with them,
    the uploader refuses the file."""
    out = bytearray()
    duration = float(clip.duration)
    skip = set(unknown_joints(clip)) if known_only else set()
    tracks = [tr for n, tr in clip.tracks.items() if n not in skip]
    out += struct.pack("<HHif", 1, 0, int(clip.base_priority), duration)
    out += clip.emote.encode("latin-1", "replace") + b"\0"
    out += struct.pack(
        "<ffiffIi", float(clip.loop_in), float(clip.loop_out), 1 if clip.loop else 0,
        float(clip.ease_in), float(clip.ease_out), int(clip.hand_pose), len(tracks),
    )
    for tr in tracks:
        out += tr.name.encode("latin-1", "replace") + b"\0"
        out += struct.pack("<ii", int(tr.priority), len(tr.rot))
        for t, q in tr.rot:
            q = Q.canonical(Q.normalize(q))
            out += struct.pack(
                "<HHHH", f32_to_u16(t, 0.0, duration),
                f32_to_u16(q[1], -1.0, 1.0), f32_to_u16(q[2], -1.0, 1.0), f32_to_u16(q[3], -1.0, 1.0),
            )
        out += struct.pack("<i", len(tr.pos))
        for t, p in tr.pos:
            out += struct.pack(
                "<HHHH", f32_to_u16(t, 0.0, duration),
                f32_to_u16(p[0], -MAX_PELVIS_OFFSET, MAX_PELVIS_OFFSET),
                f32_to_u16(p[1], -MAX_PELVIS_OFFSET, MAX_PELVIS_OFFSET),
                f32_to_u16(p[2], -MAX_PELVIS_OFFSET, MAX_PELVIS_OFFSET),
            )
    constraints = clip.extra.get("constraints", [])
    out += struct.pack("<i", len(constraints))
    for c in constraints:
        out += struct.pack("<BB", c.chain_length, c.constraint_type)
        out += c.source_volume.encode("latin-1")[:15].ljust(16, b"\0")
        out += struct.pack("<fff", *c.source_offset)
        out += c.target_volume.encode("latin-1")[:15].ljust(16, b"\0")
        out += struct.pack("<fff", *c.target_offset)
        out += struct.pack("<fff", *c.target_dir)
        out += struct.pack("<ffff", c.ease_in_start, c.ease_in_stop, c.ease_out_start, c.ease_out_stop)
    return bytes(out)


def looks_like_anim(data: bytes) -> bool:
    return len(data) >= 12 and data[:4] == b"\x01\x00\x00\x00" and not math.isnan(struct.unpack_from("<f", data, 8)[0])
