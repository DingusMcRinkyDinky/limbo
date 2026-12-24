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

import math
import struct
from dataclasses import dataclass, field

from . import aw_names
from . import quat as Q
from .quat import Quat
from .seq_text import (MAX_FRAMES, MAX_JOINTS, MAX_KEYS, MIN_KEYS, SeqAnimation, SeqKey, SeqLimb, end_key, few_joints_warning,
                       overlay, same_joint)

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
    warnings: list[str] = field(default_factory=list)  # where Active Worlds reads less of the file, or nothing

    def location_keys(self) -> list[tuple[int, tuple[float, float, float]]]:
        """Blocks 1-3 as (frame, (x, y, z)). They share one list of keys, matched by order and not by
        time: the times are those of the last block; where y or z has fewer keys than x it is 0."""
        if len(self.blocks) < 3:
            return []
        out: list = []
        for axis, b in enumerate(self.blocks[:3]):
            if b.data_len != 4:
                continue
            last = out[-1][1] if out else [0.0, 0.0, 0.0]
            out.extend([0, list(last)] for _ in range(len(b.keys) - len(out)))
            for slot, (frame, value) in zip(out, b.floats()):
                slot[0] = frame
                slot[1][axis] = value[0]
        return [(frame, (v[0], v[1], v[2])) for frame, v in out]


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

    def skip(self, n: int) -> bytes:
        if self.o + n > len(self.d):
            raise BinarySeqError(f"truncated at offset {self.o}")
        self.o += n
        return self.d[self.o - n:self.o]

    def s(self) -> str:
        (n,) = self.u("H")
        return self.skip(n).split(b"\0", 1)[0].decode("latin-1")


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
    seq = BinSeq(total_frames=total_frames, model_name="", root_name="", magic=magic)
    warn = seq.warnings
    if not 1 <= total_frames <= MAX_FRAMES or not 1 <= njoints <= MAX_JOINTS:
        warn.append(f"Active Worlds refuses it: {total_frames} frames and {njoints} joints "
                    f"(1 to {MAX_FRAMES} and 1 to {MAX_JOINTS} are fine)")
    names = []
    for _ in range(2):
        if r.d[r.o:r.o + 2] == b"\0\0":
            warn.append("Active Worlds refuses it: the model or the root has no name")
        names.append(r.s())
    seq.model_name, seq.root_name = names
    read = 0
    whole, stopped = True, False
    for _ in range(njoints):
        try:
            name = r.s()
            (dlen, nframes) = r.u("II")
            if dlen != 16:                 # not a rotation: passed over
                r.skip(nframes * (4 + dlen))
                read += not stopped
                continue
            j = BinJoint(name)
            for _ in range(nframes):
                frame, w, x, y, z = r.u("Iffff")
                j.keys.append((frame, (w, x, y, z)))
        except BinarySeqError:
            whole = False
            warn.append(f"the file is cut short: {len(seq.joints)} of {njoints} joints are whole")
            break
        if nframes > MAX_KEYS:
            warn.append(f"{name}: {nframes} keys; Active Worlds stops reading there ({MAX_KEYS} are fine)")
            stopped = True
        read += not stopped
        seq.joints.append(j)
    if njoints and not seq.joints:
        raise BinarySeqError("no joint could be read; " + "; ".join(warn))
    warn.extend(few_joints_warning(read, njoints))
    if whole and r.o < len(data):
        try:
            (nblocks,) = r.u("I")
            for _ in range(nblocks):
                (dlen, n) = r.u("II")
                b = BinBlock(dlen)
                seq.blocks.append(b)
                for _ in range(n):
                    (frame,) = r.u("I")
                    b.keys.append((frame, r.skip(dlen)))
        except BinarySeqError:
            if 0 < len(seq.blocks) <= 4:   # those after the fourth are never looked at
                warn.append("Active Worlds refuses it: the file is cut short in the root's movement")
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


def _play_frames(keys: list, total_frames: int) -> list:
    """Keys at the frames they are played: the first begins the sequence and the last ends it. One alone does nothing."""
    if len(keys) < MIN_KEYS:
        return []
    return [(1, keys[0][1])] + list(keys[1:-1]) + [(max(1, total_frames), keys[-1][1])]


def binary_to_text(seq: BinSeq) -> SeqAnimation:
    duration_ms = max(1, int(round((max(1, seq.total_frames) - 1) / FPS * 1000.0)))
    anim = SeqAnimation(duration_ms=duration_ms, warnings=list(seq.warnings))
    anim.comments.append(f"# converted from binary seq: model={seq.model_name!r} root={seq.root_name!r} frames={seq.total_frames}")
    loc = _play_frames(seq.location_keys(), seq.total_frames)
    if any(b[0] < a[0] for a, b in zip(loc, loc[1:-1])) and len({v for _, v in loc}) > 1:
        anim.warnings.append("Active Worlds mixes up the root's movement: up/down has more keys than the other "
                             "directions, and it pairs them by order instead of by time")
    joints: list[BinJoint] = []
    known: dict[str, BinJoint] = {}
    for j in seq.joints:
        joint = same_joint(j.name)
        if joint in known:
            known[joint].keys = overlay(known[joint].keys, j.keys)
            continue
        joints.append(BinJoint(j.name, list(j.keys)))
        if joint is not None:
            known[joint] = joints[-1]

    def is_root(j):
        return j.name.lower() in (seq.root_name.lower() or "pelvis", "pelvis")
    if loc and not any(is_root(j) for j in joints):
        joints.insert(0, BinJoint("pelvis"))  # movement without any root rotation
    for j in joints:
        limb = SeqLimb(j.name)
        for frame, q, move in _root_keys(_play_frames(j.keys, seq.total_frames), loc if is_root(j) else []):
            axis, ang = Q.to_axis_angle(_mirror_q(q))
            t_ms = min(duration_ms, int(round((frame - 1) / FPS * 1000.0)))
            trans = _mirror_v(move)
            limb.keys.append(SeqKey(t_ms, axis, math.degrees(ang), trans))
        anim.limbs.append(limb)
    return anim


def text_to_binary(anim: SeqAnimation, model_name: str = "pelvis", root_name: str = "pelvis") -> BinSeq:
    total_frames = max(2, int(round(anim.duration_ms / 1000.0 * FPS)) + 1)
    seq = BinSeq(total_frames=total_frames, model_name=model_name, root_name=root_name)
    pelvis_frames: dict[int, tuple[float, float, float]] = {}
    limbs = [lb for lb in anim.limbs if lb.keys]
    if len(limbs) > MAX_JOINTS:   # Active Worlds refuses more: those it does not know anyway give way
        spare = [lb for lb in limbs if not aw_names.client_knows(lb.name)][:len(limbs) - MAX_JOINTS]
        limbs = [lb for lb in limbs if not any(lb is s for s in spare)]
    for limb in limbs:
        j = BinJoint(limb.name)
        per_frame: dict[int, SeqKey] = {}
        for k in end_key(limb.keys, anim.duration_ms):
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
