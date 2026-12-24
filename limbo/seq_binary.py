"""Active Worlds / LifeForms binary .seq (big-endian).

Layout per xelagot seqspecs.html:
  U32 magic (0x7F7F7F79 or 0x7F7F7F7A), U16 total_frames (30 fps, numbered from 1),
  U32 num_joints, string model name, string root joint name
  (strings: U16 length incl. NUL, then bytes incl. NUL),
  per joint: string name, U32 16, U32 nframes, nframes x (U32 frame, F32 w, x, y, z),
  U32 num_blocks, blocks: U32 data_len, U32 n, n x (U32 frame, data_len bytes).
  Blocks 1-3 = pelvis location X, Y, Z in metres (F32), block 4 = facing quaternion
  (ignored by AW), 5-9 unused. Rotations are relative to the rest rotation.

Binary sequences are left-handed: relative to the text format (the avatar file's frame,
+X left, +Y up, +Z forward) z is mirrored, so a quaternion (w, x, y, z) reads as
(w, -x, -y, z) and a location (x, y, z) as (x, y, -z). Established on 11 official binary
walks against 3 official text walks (2026-11-27). binary_to_text and text_to_binary
apply the mirror, so everything else works in the text frame.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field

from . import quat as Q
from .quat import Quat
from .seq_text import SeqAnimation, SeqKey, SeqLimb, IDENTITY_AXIS

MAGICS = (0x7F7F7F79, 0x7F7F7F7A)
FPS = 30.0


class BinarySeqError(ValueError):
    pass


@dataclass
class BinJoint:
    name: str
    keys: list[tuple[int, Quat]] = field(default_factory=list)  # (frame, (w,x,y,z))


@dataclass
class BinBlock:
    data_len: int
    keys: list[tuple[int, bytes]] = field(default_factory=list)

    def floats(self) -> list[tuple[int, tuple[float, ...]]]:
        n = self.data_len // 4
        return [(f, struct.unpack(f">{n}f", d)) for f, d in self.keys]


@dataclass
class BinSeq:
    total_frames: int
    model_name: str
    root_name: str
    joints: list[BinJoint] = field(default_factory=list)
    blocks: list[BinBlock] = field(default_factory=list)
    magic: int = 0x7F7F7F7A

    def location_keys(self) -> list[tuple[int, tuple[float, float, float]]]:
        """Merge blocks 1-3 into (frame, (x, y, z)), holding missing components."""
        if len(self.blocks) < 3:
            return []
        comps = [dict((f, v[0]) for f, v in b.floats()) for b in self.blocks[:3]]
        frames = sorted(set().union(*[c.keys() for c in comps]))
        out = []
        last = [next((c[f] for f in frames if f in c), 0.0) for c in comps]  # before its first key a component stands still
        for f in frames:
            for i in range(3):
                if f in comps[i]:
                    last[i] = comps[i][f]
            out.append((f, (last[0], last[1], last[2])))
        return out


class _R:
    def __init__(self, data: bytes):
        self.d = data
        self.o = 0

    def u(self, fmt):
        fmt = ">" + fmt
        size = struct.calcsize(fmt)
        if self.o + size > len(self.d):
            raise BinarySeqError(f"truncated at offset {self.o}")
        v = struct.unpack_from(fmt, self.d, self.o)
        self.o += size
        return v

    def s(self) -> str:
        (n,) = self.u("H")
        raw = self.d[self.o:self.o + n]
        self.o += n
        return raw.split(b"\0", 1)[0].decode("latin-1")


def looks_like_binary_seq(data: bytes) -> bool:
    return len(data) >= 4 and struct.unpack(">I", data[:4])[0] in MAGICS


def read_binary_seq(data: bytes) -> BinSeq:
    r = _R(data)
    (magic,) = r.u("I")
    if magic not in MAGICS:
        raise BinarySeqError(f"bad magic {magic:#x}")
    (total_frames,) = r.u("H")
    (njoints,) = r.u("I")
    if njoints > 10_000:
        raise BinarySeqError(f"implausible joint count {njoints}")
    seq = BinSeq(total_frames=total_frames, model_name=r.s(), root_name=r.s(), magic=magic)
    for _ in range(njoints):
        name = r.s()
        (dlen, nframes) = r.u("II")
        if dlen != 16:
            raise BinarySeqError(f"joint {name}: data length {dlen}, expected 16")
        j = BinJoint(name)
        for _ in range(nframes):
            frame, w, x, y, z = r.u("Iffff")
            j.keys.append((frame, (w, x, y, z)))
        seq.joints.append(j)
    if r.o < len(data):
        (nblocks,) = r.u("I")
        for _ in range(nblocks):
            (dlen, n) = r.u("II")
            b = BinBlock(dlen)
            for _ in range(n):
                (frame,) = r.u("I")
                b.keys.append((frame, data[r.o:r.o + dlen]))
                r.o += dlen
            seq.blocks.append(b)
    return seq


def write_binary_seq(seq: BinSeq) -> bytes:
    out = bytearray()

    def s(txt: str):
        raw = txt.encode("latin-1", "replace") + b"\0"
        out.extend(struct.pack(">H", len(raw)))
        out.extend(raw)

    out.extend(struct.pack(">IHI", seq.magic, seq.total_frames, len(seq.joints)))
    s(seq.model_name)
    s(seq.root_name)
    for j in seq.joints:
        s(j.name)
        out.extend(struct.pack(">II", 16, len(j.keys)))
        for frame, q in j.keys:
            out.extend(struct.pack(">Iffff", frame, *q))
    out.extend(struct.pack(">I", len(seq.blocks)))
    for b in seq.blocks:
        out.extend(struct.pack(">II", b.data_len, len(b.keys)))
        for frame, d in b.keys:
            out.extend(struct.pack(">I", frame))
            out.extend(d.ljust(b.data_len, b"\0")[:b.data_len])
    return bytes(out)


# --- conversion to / from the text model --------------------------------------

def _mirror_q(q: Quat) -> Quat:
    return (q[0], -q[1], -q[2], q[3])


def _mirror_v(v):
    return (v[0], v[1], -v[2])


def _between(keys, frame, mix):
    """The value of a track at a frame: mixed between its keys, held before the first and after the last."""
    if frame <= keys[0][0]:
        return keys[0][1]
    for (f0, a), (f1, b) in zip(keys, keys[1:]):
        if frame <= f1:
            return b if f1 <= f0 else mix(a, b, (frame - f0) / (f1 - f0))
    return keys[-1][1]


def _root_keys(rot, loc):
    """Rotation and movement of the root are two tracks with keys of their own. The text format has one
    list for both, so it gets a key wherever either has one, as the original program plays them."""
    if not loc:
        return [(f, q, (0.0, 0.0, 0.0)) for f, q in rot]
    rot = sorted(rot, key=lambda k: k[0]) or [(loc[0][0], Q.IDENTITY)]
    frames = sorted({f for f, _ in rot} | {f for f, _ in loc})
    at = dict(rot)
    return [(f, at[f] if f in at else _between(rot, f, Q.slerp), _between(loc, f, Q.vlerp)) for f in frames]


def binary_to_text(seq: BinSeq) -> SeqAnimation:
    duration_ms = max(1, int(round((max(1, seq.total_frames) - 1) / FPS * 1000.0)))
    anim = SeqAnimation(duration_ms=duration_ms)
    anim.comments.append(f"# converted from binary seq: model={seq.model_name!r} root={seq.root_name!r} frames={seq.total_frames}")
    loc = seq.location_keys()
    joints = list(seq.joints)

    def is_root(j):
        return j.name.lower() in (seq.root_name.lower() or "pelvis", "pelvis")
    if loc and not any(is_root(j) for j in joints):
        joints.insert(0, BinJoint("pelvis"))  # movement without any root rotation
    for j in joints:
        limb = SeqLimb(j.name)
        for frame, q, move in _root_keys(j.keys, loc if is_root(j) else []):
            axis, ang = Q.to_axis_angle(_mirror_q(q))
            t_ms = int(round((frame - 1) / FPS * 1000.0))
            trans = _mirror_v(move)
            limb.keys.append(SeqKey(t_ms, axis, __import__("math").degrees(ang), trans))
        anim.limbs.append(limb)
    return anim


def text_to_binary(anim: SeqAnimation, model_name: str = "pelvis", root_name: str = "pelvis") -> BinSeq:
    import math
    total_frames = max(2, int(round(anim.duration_ms / 1000.0 * FPS)) + 1)
    seq = BinSeq(total_frames=total_frames, model_name=model_name, root_name=root_name)
    pelvis_frames: dict[int, tuple[float, float, float]] = {}
    for limb in anim.limbs:
        j = BinJoint(limb.name)
        per_frame: dict[int, SeqKey] = {}
        for k in limb.keys:
            frame = int(round(k.t_ms / 1000.0 * FPS)) + 1
            frame = min(max(frame, 1), total_frames)
            per_frame[frame] = k  # keys closer than 1/30 s collapse onto the later one (lossy, as documented)
        for frame in sorted(per_frame):
            k = per_frame[frame]
            q = _mirror_q(Q.from_axis_angle(k.axis, math.radians(k.angle_deg)))
            j.keys.append((frame, Q.canonical(q)))
            if limb.name.lower() == root_name.lower() or limb.name.lower() == "pelvis":
                pelvis_frames[frame] = _mirror_v(k.trans)
        seq.joints.append(j)
    if not pelvis_frames:
        pelvis_frames[1] = (0.0, 0.0, 0.0)
    for axis_idx in range(3):
        b = BinBlock(4)
        for frame in sorted(pelvis_frames):
            b.keys.append((frame, struct.pack(">f", pelvis_frames[frame][axis_idx])))
        seq.blocks.append(b)
    facing = BinBlock(16)
    facing.keys.append((1, struct.pack(">ffff", 1.0, 0.0, 0.0, 0.0)))
    seq.blocks.append(facing)
    return seq
