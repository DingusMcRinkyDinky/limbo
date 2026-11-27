"""Arms-down versus T-pose sequences.

Classic Active Worlds avatars (.rwx) stand with their arms hanging; the official skinned
ones (.x) stand in a T-pose. Sequence rotations are relative to that standing pose, so a
sequence made for one kind holds the arms wrong on the other (about 80 degrees off at the
shoulder). This module guesses which kind a sequence was made for, tells which kind an
avatar is, and converts the arm limbs between the two the same way the Second Life
conversion matches rest poses: q' = R(parent)^-1 * q * R(limb), R taking the target
avatar's bone direction onto the source convention's.

Only arm limbs change; a sequence without shoulder limbs, or an avatar whose arms are
neither hanging nor sideways (the hoverbike's handlebar limbs), is left alone.
"""
from __future__ import annotations

import math

from . import aw_names
from . import quat as Q
from .retarget import _shortest_arc
from .seq_text import SeqAnimation, SeqKey, SeqLimb

DOWN, TPOSE = "down", "tpose"
LABELS = {DOWN: "arms-down avatars", TPOSE: "T-pose avatars"}

# the two conventions' bone directions (avatar file frame: +X left, +Y up, +Z forward)
_IDEAL = {
    DOWN: {"shoulder": (0.25, -0.97, 0.0), "elbow": (0.0, -1.0, 0.0), "wrist": (0.0, -1.0, 0.0)},
    TPOSE: {"shoulder": (1.0, 0.0, 0.0), "elbow": (1.0, 0.0, 0.0), "wrist": (1.0, 0.0, 0.0)},
}
_SEGMENT_END = {"shoulder": "elbow", "elbow": "wrist", "wrist": "fingers"}


def _side_vec(v, side):
    return v if side == "lf" else (-v[0], v[1], v[2])


def _arm_part(limb: str):
    """('lf', 'shoulder') for lfshoulder; finger limbs count as part of the wrist; None otherwise."""
    if limb[:2] not in ("lf", "rt"):
        return None
    side, rest = limb[:2], limb[2:]
    if rest in ("shoulder", "elbow", "wrist"):
        return side, rest
    if "finger" in rest:
        return side, "fingers"
    return None


def avatar_kind(pivots: dict | None) -> str | None:
    """DOWN, TPOSE or None from an avatar's limb pivots (metres); None = no arms to convert.
    No avatar (stick figure of the SL skeleton) counts as T-pose."""
    if pivots is None:
        return TPOSE
    ys = []
    for side in ("lf", "rt"):
        a, b = pivots.get(side + "shoulder"), pivots.get(side + "elbow")
        if a is None or b is None:
            return None
        v = Q.vsub(b, a)
        n = Q.vlen(v)
        if n < 1e-6:
            return None
        ys.append((v[0] / n, v[1] / n))
    if all(y < -0.7 for _, y in ys):
        return DOWN
    if all(abs(y) < 0.3 and abs(x) > 0.8 for x, y in ys):
        return TPOSE
    return None


def _limb_index(seq: SeqAnimation) -> dict:
    out = {}
    for lb in seq.limbs:
        c = aw_names.to_classic(lb.name)
        if c and c not in out:
            out[c] = lb
    return out


def _rot_at(limb: SeqLimb | None, t: int) -> Q.Quat:
    if limb is None or not limb.keys:
        return Q.IDENTITY
    ks = limb.keys
    q = lambda k: Q.from_axis_angle(k.axis, math.radians(k.angle_deg))
    if t <= ks[0].t_ms:
        return q(ks[0])
    for a, b in zip(ks, ks[1:]):
        if a.t_ms <= t <= b.t_ms:
            u = (t - a.t_ms) / ((b.t_ms - a.t_ms) or 1)
            return Q.slerp(q(a), q(b), u)
    return q(ks[-1])


def guess_made_for(seq: SeqAnimation) -> tuple[str | None, str]:
    """(DOWN | TPOSE | None, reason). Arms hang most of the time in nearly every humanoid
    sequence, so the convention that gives the lower arms wins; unsure -> None."""
    idx = _limb_index(seq)
    if "lfshoulder" not in idx and "rtshoulder" not in idx:
        return None, "no shoulder limbs"
    score = {DOWN: [], TPOSE: []}
    steps = 40
    for i in range(steps + 1):
        t = int(seq.duration_ms * i / steps)
        for side in ("lf", "rt"):
            if side + "shoulder" not in idx:
                continue
            chain, c = [], side + "shoulder"
            while c is not None:
                chain.append(c)
                c = aw_names.PARENT.get(c)
            world = Q.IDENTITY
            for c in reversed(chain):
                world = Q.mul(world, _rot_at(idx.get(c), t))
            for kind in (DOWN, TPOSE):
                d = Q.rotate(world, _side_vec(_IDEAL[kind]["shoulder"], side))
                score[kind].append(d[1])
    mean = {k: sum(v) / len(v) for k, v in score.items()}
    lower = DOWN if mean[DOWN] < mean[TPOSE] else TPOSE
    gap = abs(mean[DOWN] - mean[TPOSE])
    if gap < 0.35 or (mean[lower] > -0.3 and gap < 0.6):   # a big gap is enough for arms-out sequences (flying)
        return None, f"unsure (upper arms point {mean[DOWN]:+.2f} / {mean[TPOSE]:+.2f} up on average)"
    return lower, "the arms hang most of the time this way"


def convert(seq: SeqAnimation, src: str, pivots: dict | None) -> tuple[SeqAnimation, list[str]]:
    """Arm limbs of a sequence made for `src` avatars, re-expressed for the avatar with
    these limb pivots (None = stick figure, ideal T-pose). Other limbs are unchanged."""
    dst = avatar_kind(pivots)
    if dst is None or dst == src:
        return seq, []

    def target_vec(side, part):
        if pivots is not None:
            a = pivots.get(side + part)
            end = _SEGMENT_END[part]
            b = pivots.get(side + end) if end != "fingers" else None
            if b is None and part == "wrist":
                e = pivots.get(side + "elbow")
                if e is not None and a is not None:
                    return Q.vsub(a, e)                      # hand continues the forearm
            if a is not None and b is not None:
                return Q.vsub(b, a)
        return _side_vec(_IDEAL[dst][part], side)

    R = {}
    for side in ("lf", "rt"):
        for part in ("shoulder", "elbow", "wrist"):
            R[(side, part)] = _shortest_arc(target_vec(side, part), _side_vec(_IDEAL[src][part], side))
        R[(side, "fingers")] = R[(side, "wrist")]
    parent_part = {"shoulder": None, "elbow": "shoulder", "wrist": "elbow", "fingers": "wrist"}

    out = SeqAnimation(duration_ms=seq.duration_ms, comments=list(seq.comments), version=seq.version)
    changed = []
    for lb in seq.limbs:
        c = aw_names.to_classic(lb.name)
        ap = _arm_part(c) if c else None
        if ap is None:
            out.limbs.append(lb)
            continue
        side, part = ap
        rj = R[(side, part)]
        pp = parent_part[part]
        rp = R[(side, pp)] if pp else Q.IDENTITY
        keys = []
        for k in lb.keys:
            q = Q.from_axis_angle(k.axis, math.radians(k.angle_deg))
            q2 = Q.canonical(Q.mul(Q.conj(rp), Q.mul(q, rj)))
            axis, ang = Q.to_axis_angle(q2)
            keys.append(SeqKey(k.t_ms, axis, math.degrees(ang), k.trans, k.scale))
        out.limbs.append(SeqLimb(lb.name, keys))
        changed.append(lb.name)
    return out, changed
