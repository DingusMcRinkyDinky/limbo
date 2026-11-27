"""BVH reader plus the Second Life viewer's BVH -> animation conversion.

Mirrors LLBVHLoader (llbvhloader.cpp): joint names resolve through the skeleton
aliases; every joint uses the same frame change BVH (x, y, z) -> SL (z, x, y);
frame 0 is the reference pose and is dropped; mPelvis rotation and position are
made relative to frame 0; positions are inches -> metres.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from . import quat as Q
from .clip import Clip, Track
from .sl_skeleton import Skeleton, default_skeleton

INCHES_TO_METERS = 0.02540005
IGNORED_FRAMES_AT_START = 1
UNPLAYED_FRAMES_AT_END = 1
# BVH (x, y, z) -> SL (z, x, y): index permutation applied to vectors and quaternion parts.
BVH_TO_SL = (2, 0, 1)


class BvhFormatError(ValueError):
    pass


@dataclass
class BvhJoint:
    name: str
    parent: str | None
    offset: tuple[float, float, float]
    channels: list[str] = field(default_factory=list)
    children: list[str] = field(default_factory=list)
    end_site: tuple[float, float, float] | None = None
    channel_start: int = 0


@dataclass
class Bvh:
    joints: dict[str, BvhJoint]
    order: list[str]
    frames: list[list[float]]
    frame_time: float
    declared_frames: int = 0

    @property
    def root(self) -> BvhJoint:
        return self.joints[self.order[0]]

    def channel_count(self) -> int:
        return sum(len(j.channels) for j in self.joints.values())


def parse_bvh(text: str) -> Bvh:
    lines = [ln.strip() for ln in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    i = 0
    n = len(lines)
    while i < n and not lines[i]:
        i += 1
    if i >= n or lines[i].upper() != "HIERARCHY":
        raise BvhFormatError("missing HIERARCHY")
    i += 1
    joints: dict[str, BvhJoint] = {}
    order: list[str] = []
    stack: list[BvhJoint] = []
    current: BvhJoint | None = None
    in_end_site = False
    chan = 0
    while i < n:
        line = lines[i]
        i += 1
        if not line:
            continue
        parts = line.split()
        key = parts[0].upper()
        if key == "MOTION":
            break
        if key in ("ROOT", "JOINT"):
            name = " ".join(parts[1:])
            if name in joints:
                raise BvhFormatError(f"duplicate joint {name}")
            parent = stack[-1].name if stack else None
            current = BvhJoint(name=name, parent=parent, offset=(0.0, 0.0, 0.0))
            joints[name] = current
            order.append(name)
            if parent:
                joints[parent].children.append(name)
        elif key == "END":
            in_end_site = True
        elif key == "{":
            if not in_end_site and current is not None:
                stack.append(current)
        elif key == "}":
            if in_end_site:
                in_end_site = False
            elif stack:
                stack.pop()
                current = stack[-1] if stack else None
        elif key == "OFFSET":
            v = (float(parts[1]), float(parts[2]), float(parts[3]))
            if in_end_site and stack:
                stack[-1].end_site = v
            elif current is not None:
                current.offset = v
        elif key == "CHANNELS" and current is not None:
            cnt = int(parts[1])
            current.channels = parts[2:2 + cnt]
            current.channel_start = chan
            chan += cnt
    if not order:
        raise BvhFormatError("no joints")
    declared = 0
    frame_time = 1.0 / 30.0
    frames: list[list[float]] = []
    while i < n:
        line = lines[i]
        i += 1
        if not line:
            continue
        low = line.lower()
        if low.startswith("frames:"):
            declared = int(line.split(":", 1)[1])
            continue
        if low.startswith("frame time:"):
            frame_time = float(line.split(":", 1)[1])
            continue
        vals = [float(x) for x in line.replace(",", " ").split()]
        if len(vals) != chan:
            raise BvhFormatError(f"motion row {len(frames)} has {len(vals)} values, expected {chan}")
        frames.append(vals)
    return Bvh(joints=joints, order=order, frames=frames, frame_time=frame_time, declared_frames=declared)


def read_bvh(path) -> Bvh:
    with open(path, "rb") as f:
        return parse_bvh(f.read().decode("utf-8-sig", errors="replace"))


def _euler_from_row(joint: BvhJoint, row: list[float]) -> tuple[Q.Quat, tuple[float, float, float] | None]:
    pos = None
    angles = {"X": 0.0, "Y": 0.0, "Z": 0.0}
    rot_order = ""
    p = [0.0, 0.0, 0.0]
    for k, ch in enumerate(joint.channels):
        v = row[joint.channel_start + k]
        c = ch.lower()
        if c.endswith("position"):
            p["xyz".index(c[0])] = v
            pos = (p[0], p[1], p[2])
        elif c.endswith("rotation"):
            angles[c[0].upper()] = v
            rot_order += c[0].upper()
    # Verified against an .anim produced by the SL uploader from the same BVH:
    # the channel rotations compose in file order (Zrotation Xrotation Yrotation ->
    # apply Z, then X, then Y) to within 0.01 degrees.
    apply = rot_order if rot_order else "XYZ"
    q = Q.from_euler_deg(angles["X"], angles["Y"], angles["Z"], apply)
    return q, pos


def bvh_to_clip(bvh: Bvh, skeleton: Skeleton | None = None, name: str = "",
                keep_unknown: bool = False) -> tuple[Clip, list[str]]:
    """Convert like the SL uploader would. Returns (clip, unmapped joint names)."""
    skel = skeleton or default_skeleton()
    nframes = len(bvh.frames)
    if nframes < 2:
        raise BvhFormatError("need at least 2 frames")
    duration = max(0.0, (nframes - IGNORED_FRAMES_AT_START - UNPLAYED_FRAMES_AT_END)) * bvh.frame_time
    clip = Clip(name=name, duration=duration, source="bvh")
    unmapped: list[str] = []
    for jname in bvh.order:
        joint = bvh.joints[jname]
        sl_name = skel.resolve(jname)
        if sl_name is None:
            unmapped.append(jname)
            if not keep_unknown:
                continue
            sl_name = jname
        is_pelvis = sl_name == "mPelvis"
        has_pos = any(c.lower().endswith("position") for c in joint.channels)
        track = Track(sl_name)
        first_q, first_pos = _euler_from_row(joint, bvh.frames[0])
        first_inv = Q.conj(first_q) if is_pelvis else Q.IDENTITY
        rel_pos = first_pos if (is_pelvis and first_pos) else (0.0, 0.0, 0.0)
        for f in range(IGNORED_FRAMES_AT_START, nframes):
            t = min((f - IGNORED_FRAMES_AT_START) * bvh.frame_time, duration)
            q, pos = _euler_from_row(joint, bvh.frames[f])
            # relative to first frame (pelvis only; LL: inRot * ~first_frame_rot),
            # then re-expressed in SL axes
            q_bvh = Q.mul(q, first_inv)
            q_sl = Q.canonical(Q.normalize(Q.permute_quat(q_bvh, BVH_TO_SL)))
            track.rot.append((t, q_sl))
            if has_pos and pos is not None:
                d = Q.vsub(pos, rel_pos)
                if is_pelvis:
                    d = Q.rotate(first_inv, d)
                d_sl = Q.vscale(Q.permute_vector(d, BVH_TO_SL), INCHES_TO_METERS)
                track.pos.append((t, d_sl))
        clip.tracks[sl_name] = track
    return clip, unmapped


def looks_like_bvh(data: bytes) -> bool:
    return data.lstrip()[:9].upper() == b"HIERARCHY"


def bvh_hip_height_m(bvh: Bvh) -> float | None:
    """Rest hip height from the root OFFSET (Y-up, inches) if present."""
    off = bvh.root.offset
    if abs(off[1]) < 1e-6:
        return None
    return off[1] * INCHES_TO_METERS


def bvh_rest_height_m(bvh: Bvh) -> float:
    """Rest height of the BVH skeleton (max Y extent incl. end sites), inches -> m."""
    def world(name):
        j = bvh.joints[name]
        y = j.offset[1]
        p = j.parent
        while p:
            y += bvh.joints[p].offset[1]
            p = bvh.joints[p].parent
        return y
    ys = []
    for name in bvh.order:
        y = world(name)
        ys.append(y)
        es = bvh.joints[name].end_site
        if es:
            ys.append(y + es[1])
    return (max(ys) - min(ys)) * INCHES_TO_METERS if ys else math.nan


# --- writer ----------------------------------------------------------------------

SL_TO_BVH = (1, 2, 0)  # inverse of BVH_TO_SL: SL (x, y, z) -> BVH (y, z, x)

BVH_BODY = ["mPelvis", "mTorso", "mChest", "mNeck", "mHead", "mSkull",
            "mCollarLeft", "mShoulderLeft", "mElbowLeft", "mWristLeft",
            "mCollarRight", "mShoulderRight", "mElbowRight", "mWristRight",
            "mHipLeft", "mKneeLeft", "mAnkleLeft", "mFootLeft", "mToeLeft",
            "mHipRight", "mKneeRight", "mAnkleRight", "mFootRight", "mToeRight"]


def write_bvh(clip: Clip, fps: float = 30.0, skeleton: Skeleton | None = None,
              joints: list[str] | None = None) -> str:
    """Write a Second Life style BVH: Y-up, inches, SL joint names, 6 channels on
    mPelvis, ZXY rotation order, frame 0 = reference pose (the uploader drops it)."""
    skel = skeleton or default_skeleton()
    wanted = set(joints or BVH_BODY) | {n for n, tr in clip.tracks.items() if tr.has_motion() and n in skel.bones}
    for j in list(wanted):  # ancestors
        b = skel.bones.get(j)
        while b is not None and b.parent:
            wanted.add(b.parent)
            b = skel.bones[b.parent]
    order = [n for n in skel.order if n in wanted]
    # joints Second Life does not know (Active Worlds-only limbs): children of the root, at its pivot
    foreign = [n for n, tr in clip.tracks.items() if n not in skel.bones and (tr.rot or tr.pos)]
    lines = ["HIERARCHY"]

    def off(v):
        p = Q.permute_vector(v, SL_TO_BVH)
        return f"{p[0] / INCHES_TO_METERS:.4f} {p[1] / INCHES_TO_METERS:.4f} {p[2] / INCHES_TO_METERS:.4f}"

    def emit_foreign(name, depth):
        ind = "\t" * depth
        lines.extend([f"{ind}JOINT {name.replace(' ', '_')}", f"{ind}{{", f"{ind}\tOFFSET 0.0000 0.0000 0.0000",
                      f"{ind}\tCHANNELS 3 Zrotation Xrotation Yrotation", f"{ind}\tEnd Site", f"{ind}\t{{",
                      f"{ind}\t\tOFFSET {off((0.0, 0.0, 0.05))}", f"{ind}\t}}", f"{ind}}}"])

    def emit(name, depth):
        b = skel.bones[name]
        ind = "\t" * depth
        lines.append(f"{ind}{'ROOT' if depth == 0 else 'JOINT'} {name}")
        lines.append(f"{ind}{{")
        lines.append(f"{ind}\tOFFSET {off(b.pos if depth else skel.world_rest_position(name))}")
        if depth == 0:
            lines.append(f"{ind}\tCHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation")
        else:
            lines.append(f"{ind}\tCHANNELS 3 Zrotation Xrotation Yrotation")
        kids = [k for k in b.children if k in wanted]
        if depth == 0 and foreign:
            for k in kids:
                emit(k, depth + 1)
            for k in foreign:
                emit_foreign(k, depth + 1)
        elif kids:
            for k in kids:
                emit(k, depth + 1)
        else:
            lines.append(f"{ind}\tEnd Site")
            lines.append(f"{ind}\t{{")
            end = b.end if Q.vlen(b.end) > 1e-6 else (0.0, 0.0, 0.05)
            lines.append(f"{ind}\t\tOFFSET {off(end)}")
            lines.append(f"{ind}\t}}")
        lines.append(f"{ind}}}")

    emit(order[0], 0)
    order = order + foreign   # depth-first: the root's foreign children come last
    dt = 1.0 / fps
    n = max(1, int(round(clip.duration * fps)))
    frames = n + 2  # reference frame + n playable + terminating frame
    lines.append("MOTION")
    lines.append(f"Frames: {frames}")
    lines.append(f"Frame Time: {dt:.8f}")
    root_rest = skel.world_rest_position(order[0])
    root_rest_bvh = Q.vscale(Q.permute_vector(root_rest, SL_TO_BVH), 1 / INCHES_TO_METERS)
    for f in range(frames):
        vals = []
        t = min(max(f - 1, 0), n) * dt
        for name in order:
            tr = clip.tracks.get(name)
            if name == order[0]:
                p = tr.pos_at(t) if (tr and tr.pos and f > 0) else (0.0, 0.0, 0.0)
                pb = Q.vscale(Q.permute_vector(p, SL_TO_BVH), 1 / INCHES_TO_METERS)
                vals += [root_rest_bvh[0] + pb[0], root_rest_bvh[1] + pb[1], root_rest_bvh[2] + pb[2]]
            q = tr.rot_at(t) if (tr and tr.rot and f > 0) else Q.IDENTITY
            q_bvh = Q.permute_quat(q, SL_TO_BVH)
            rx, ry, rz = Q.to_euler_zxy_deg(q_bvh)
            vals += [rz, rx, ry]
        lines.append(" ".join(f"{v:.4f}" for v in vals))
    return "\n".join(lines) + "\n"
