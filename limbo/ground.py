"""Ground contact analysis and pelvis fixes.

Builds a small articulated model (from an RWX avatar or from the SL skeleton as a
stick figure), plays the .seq on it with the same semantics as the preview
(rotation about the limb pivot, translation of the pivot, AW axes) and reports the
lowest point of the body over time. Negative clearance = through the floor,
positive = hovering. Fixes: lift the pelvis by a constant, or plant the lowest
point on the ground at every key (walks).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from . import aw_names
from . import quat as Q
from .quat import Quat, Vec3
from .retarget import DEFAULT_MAP, SL_DEFAULT_HEIGHT, sl_to_aw_vec, seq_to_file_vec, seq_to_file_quat
from .rwx import RwxModel, transform_point
from .seq_text import SeqAnimation, SeqKey
from .sl_skeleton import Skeleton, default_skeleton


@dataclass
class Node:
    name: str
    parent: int | None
    rest_pos: Vec3                 # metres, relative to parent, AW axes
    rest_rot: Quat = Q.IDENTITY
    limb: str | None = None        # classic limb driven by the .seq, if any
    points: list[Vec3] = field(default_factory=list)  # local points (metres) used for the lowest-point test
    frame: Quat = Q.IDENTITY       # parent's world rest rotation: sequence rotations are object-space deltas
    pos_scale: float = 1.0         # parent's accumulated scale: an animated translation is in the parent's units


@dataclass
class Model:
    nodes: list[Node]
    floor_y: float                 # rest-pose lowest y (metres); clearance is measured against this
    height_m: float
    label: str = ""

    def pelvis_height(self) -> float:
        """Rest height of the pelvis pivot above the floor."""
        for i, n in enumerate(self.nodes):
            if n.limb == "pelvis":
                return self.world_rest(i)[1] - self.floor_y
        return math.nan

    def world_rest(self, idx: int) -> Vec3:
        p = (0.0, 0.0, 0.0)
        while idx is not None:
            n = self.nodes[idx]
            p = Q.vadd(p, n.rest_pos)
            idx = n.parent
        return p


def model_from_rwx(model: RwxModel, label: str = "") -> Model:
    nodes: list[Node] = []
    ids: dict[int, int] = {}
    clumps = list(model.root.iter_all())
    acc: list[float] = []              # each clump's accumulated (uniform) scale, e.g. a "Scale .1" on the pelvis
    for c in clumps:
        ids[id(c)] = len(nodes)
        r = c.matrix
        sc = math.sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2]) or 1.0   # clump matrices are rotation x uniform scale
        parent = ids[id(c.parent)] if c.parent else None
        ps = acc[parent] if parent is not None else 1.0
        acc.append(ps * sc)
        tr = (c.matrix[12] * 10.0 * ps, c.matrix[13] * 10.0 * ps, c.matrix[14] * 10.0 * ps)
        # rest rotation from the 3x3 part (row-vector form), scale taken out; identity for classic avatars
        rot = _quat_from_rowmajor3(r[0] / sc, r[1] / sc, r[2] / sc, r[4] / sc, r[5] / sc, r[6] / sc, r[8] / sc, r[9] / sc, r[10] / sc)
        limb = aw_names.TAG_TO_CLASSIC.get(c.tag) if c.tag is not None else None
        k = 10.0 * acc[-1]
        pts = [(v[0] * k, v[1] * k, v[2] * k) for v in c.vertices]
        nodes.append(Node(name=f"tag{c.tag}" if c.tag is not None else "clump", parent=parent,
                          rest_pos=tr, rest_rot=rot, limb=limb, points=pts, pos_scale=ps))
    m = Model(nodes=nodes, floor_y=0.0, height_m=model.height_m() or 0.0, label=label or "rwx")
    lows = [p[1] for p in _world_points(m, None, 0)]
    m.floor_y = min(lows) if lows else 0.0
    return m


def model_from_skinned(model, label: str = "", max_points: int = 4000) -> Model:
    """Floor model of a skinned avatar: every vertex rides rigidly on the bone that weighs
    most for it (exact for rigidly weighted feet, close elsewhere). Metres."""
    from .xmodel import mat_point
    holders = model.mesh_nodes()
    pts: dict = {i: [] for i in range(len(model.nodes))}
    for mi, mesh in enumerate(model.meshes):
        best = [(-1.0, None, None)] * len(mesh.positions)
        for b in mesh.bones:
            bi = model.node_index(b.node)
            if bi is None:
                continue
            for v, w in b.weights:
                if v < len(best) and w > best[v][0]:
                    best[v] = (w, bi, b.offset)
        for v, p in enumerate(mesh.positions):
            w, bi, off = best[v]
            if bi is None:
                pts[holders.get(mi, 0)].append(p)
            else:
                pts[bi].append(mat_point(off, p))
    total = sum(len(v) for v in pts.values())
    stride = max(1, total // max_points)
    world_rot: list = []
    nodes: list[Node] = []
    limbs = aw_names.assign_limbs([n.name for n in model.nodes])
    for i, n in enumerate(model.nodes):
        m = n.matrix
        rot = _quat_from_rowmajor3(m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10])
        frame = world_rot[n.parent] if n.parent is not None else Q.IDENTITY
        world_rot.append(Q.mul(frame, rot))
        nodes.append(Node(name=n.name, parent=n.parent, rest_pos=(m[3], m[7], m[11]), rest_rot=rot,
                          limb=limbs[i], points=pts[i][::stride], frame=frame))
    lo, hi = model.bbox()
    out = Model(nodes=nodes, floor_y=0.0, height_m=hi[1] - lo[1], label=label or "skinned")
    out.floor_y = min(p[1] for p in _world_points(out, None, 0))
    return out


def model_from_skeleton(skel: Skeleton | None = None, height_m: float | None = None, label: str = "") -> Model:
    """Stick figure from the SL default skeleton in AW axes, scaled to height_m."""
    skel = skel or default_skeleton()
    k = (height_m / SL_DEFAULT_HEIGHT) if height_m else 1.0
    limb_of = {}
    for limb, joints in DEFAULT_MAP.items():
        for j in joints:
            limb_of.setdefault(j, limb)
    keep = {"mPelvis", "mTorso", "mChest", "mNeck", "mHead", "mSkull",
            "mCollarLeft", "mShoulderLeft", "mElbowLeft", "mWristLeft",
            "mCollarRight", "mShoulderRight", "mElbowRight", "mWristRight",
            "mHipLeft", "mKneeLeft", "mAnkleLeft", "mFootLeft", "mToeLeft",
            "mHipRight", "mKneeRight", "mAnkleRight", "mFootRight", "mToeRight"}
    for j in list(keep):   # ancestors (Bento spine joints sit between pelvis and torso)
        b = skel.bones.get(j)
        while b is not None and b.parent:
            keep.add(b.parent)
            b = skel.bones[b.parent]
    nodes: list[Node] = []
    index: dict[str, int] = {}
    for name in skel.order:
        if name not in keep:
            continue
        b = skel.bones[name]
        parent = index.get(b.parent) if b.parent else None
        pos = Q.vscale(seq_to_file_vec(sl_to_aw_vec(b.pos)), k)   # file frame, like an avatar
        end = Q.vscale(seq_to_file_vec(sl_to_aw_vec(b.end)), k)
        index[name] = len(nodes)
        nodes.append(Node(name=name, parent=parent, rest_pos=pos, limb=limb_of.get(name), points=[(0.0, 0.0, 0.0), end]))
    m = Model(nodes=nodes, floor_y=0.0, height_m=SL_DEFAULT_HEIGHT * k, label=label or "stick")
    m.floor_y = min(p[1] for p in _world_points(m, None, 0))
    return m


def _quat_from_rowmajor3(m00, m01, m02, m10, m11, m12, m20, m21, m22) -> Quat:
    """Quaternion of a row-vector rotation matrix (v' = v M). Equivalent to the
    column-vector matrix M^T."""
    # transpose to column form
    a00, a01, a02 = m00, m10, m20
    a10, a11, a12 = m01, m11, m21
    a20, a21, a22 = m02, m12, m22
    tr = a00 + a11 + a22
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2
        return Q.normalize((0.25 * s, (a21 - a12) / s, (a02 - a20) / s, (a10 - a01) / s))
    if a00 > a11 and a00 > a22:
        s = math.sqrt(1.0 + a00 - a11 - a22) * 2
        return Q.normalize(((a21 - a12) / s, 0.25 * s, (a01 + a10) / s, (a02 + a20) / s))
    if a11 > a22:
        s = math.sqrt(1.0 + a11 - a00 - a22) * 2
        return Q.normalize(((a02 - a20) / s, (a01 + a10) / s, 0.25 * s, (a12 + a21) / s))
    s = math.sqrt(1.0 + a22 - a00 - a11) * 2
    return Q.normalize(((a10 - a01) / s, (a02 + a20) / s, (a12 + a21) / s, 0.25 * s))


def _seq_pose(anim: SeqAnimation | None, t_ms: float) -> dict[str, tuple[Quat, Vec3]]:
    """Pose per limb at t, converted from the sequence frame to the model's file frame."""
    pose: dict[str, tuple[Quat, Vec3]] = {}
    if anim is None:
        return pose
    for lb in anim.limbs:
        if not lb.keys:
            continue              # the sequence leaves this joint as it stands
        classic = aw_names.to_classic(lb.name) or lb.name
        q, tr = _sample_limb(lb.keys, t_ms)
        pose[classic] = (seq_to_file_quat(q), seq_to_file_vec(tr))
    return pose


def _sample_limb(keys: list[SeqKey], t_ms: float) -> tuple[Quat, Vec3]:
    def q(k: SeqKey) -> Quat:
        return Q.from_axis_angle(k.axis, math.radians(k.angle_deg))
    i = 0
    while i < len(keys) and keys[i].t_ms <= t_ms:
        i += 1
    if i == 0:
        return q(keys[0]), keys[0].trans
    if i >= len(keys):
        return q(keys[-1]), keys[-1].trans
    a, b = keys[i - 1], keys[i]
    u = (t_ms - a.t_ms) / max(1, b.t_ms - a.t_ms)
    return Q.slerp(q(a), q(b), u), Q.vlerp(a.trans, b.trans, u)


def _foot_sides(model: Model) -> list[str | None]:
    """Per node: 'L' / 'R' if it belongs to a foot (ankle limb and its descendants), else None."""
    sides: list[str | None] = [None] * len(model.nodes)
    for i, n in enumerate(model.nodes):
        if n.limb == "lfankle":
            sides[i] = "L"
        elif n.limb == "rtankle":
            sides[i] = "R"
        elif n.parent is not None and sides[n.parent]:
            sides[i] = sides[n.parent]
    return sides


def lowest_points(model: Model, anim: SeqAnimation | None, t_ms: float, trans_scale: float = 1.0) -> dict:
    """Lowest y (above the rest floor) of the body without feet, of each foot, and the
    ankle heights, at time t."""
    pose = _seq_pose(anim, t_ms)
    sides = _foot_sides(model)
    world_rot: list[Quat] = []
    world_pos: list[Vec3] = []
    low = {"body": math.inf, "L": math.inf, "R": math.inf}
    ankle = {"L": math.inf, "R": math.inf}
    tilt = {"L": math.inf, "R": math.inf}   # |y| of the toe direction: 0 = sole level with the floor
    for i, n in enumerate(model.nodes):
        q_anim, t_anim = pose.get(n.limb, (Q.IDENTITY, (0.0, 0.0, 0.0))) if n.limb else (Q.IDENTITY, (0.0, 0.0, 0.0))
        if n.frame != Q.IDENTITY:
            q_anim = Q.mul(Q.conj(n.frame), Q.mul(q_anim, n.frame)); t_anim = Q.rotate(Q.conj(n.frame), t_anim)
        local_pos = Q.vadd(n.rest_pos, Q.vscale(t_anim, trans_scale * n.pos_scale))
        local_rot = Q.mul(q_anim, n.rest_rot)
        if n.parent is None:
            wr, wp = local_rot, local_pos
        else:
            pr, pp = world_rot[n.parent], world_pos[n.parent]
            wr = Q.mul(pr, local_rot)
            wp = Q.vadd(pp, Q.rotate(pr, local_pos))
        world_rot.append(wr)
        world_pos.append(wp)
        key = sides[i] or "body"
        if n.limb in ("lfankle", "rtankle"):
            ankle[sides[i]] = wp[1] - model.floor_y
            tilt[sides[i]] = abs(Q.rotate(wr, (0.0, 0.0, 1.0))[1])   # toes point along +Z in the file frame
        for p in n.points:
            y = Q.vadd(wp, Q.rotate(wr, p))[1] - model.floor_y
            if y < low[key]:
                low[key] = y
    return {"body": low["body"], "L": low["L"], "R": low["R"], "ankleL": ankle["L"], "ankleR": ankle["R"],
            "tiltL": tilt["L"], "tiltR": tilt["R"]}


def clearance_at(model: Model, anim: SeqAnimation | None, t_ms: float, reference: str = "stance",
                 trans_scale: float = 1.0) -> tuple[float, float]:
    """(clearance, other-foot lowest) at t. reference 'all': lowest point of anything;
    'stance': body plus the standing foot (the lower ankle); 'flat': body plus the
    flatter foot (sole closest to level). With 'stance' and 'flat' a rigid swing foot
    pitching its toe through the floor does not count."""
    lp = lowest_points(model, anim, t_ms, trans_scale)
    feet = [v for v in (lp["L"], lp["R"]) if math.isfinite(v)]
    if reference in ("stance", "flat") and len(feet) == 2:
        if reference == "stance":
            pick = "L" if lp["ankleL"] <= lp["ankleR"] else "R"
        else:
            pick = _flat_foot(lp)
        other = "R" if pick == "L" else "L"
        return min(lp["body"], lp[pick]), lp[other]
    allv = min([lp["body"]] + feet)
    return allv, math.inf


FLAT_TILT = math.sin(math.radians(10.0))   # a sole within 10 degrees of level counts as flat


def _flat_foot(lp: dict) -> str:
    """The foot to measure under the 'flat' rule: among feet that are flat, the lower one;
    if neither is flat, the flatter one (so a raised but level foot does not win)."""
    flat = [s for s in ("L", "R") if lp["tilt" + s] <= FLAT_TILT]
    if flat:
        return min(flat, key=lambda s: lp[s])
    return "L" if lp["tiltL"] <= lp["tiltR"] else "R"


def flattest_contact(model: Model, anim: SeqAnimation, step_ms: int = 33, trans_scale: float = 1.0) -> tuple[float, int, str]:
    """(lowest point of that foot, t_ms, side) at the moment a foot is flattest over the clip."""
    best = (math.inf, 0, "L", math.inf)
    for t in range(0, anim.duration_ms + 1, step_ms):
        lp = lowest_points(model, anim, t, trans_scale)
        for side in ("L", "R"):
            tilt = lp["tilt" + side]
            if math.isfinite(tilt) and tilt < best[3]:
                best = (lp[side], t, side, tilt)
    return best[0], best[1], best[2]


def _world_points(model: Model, anim: SeqAnimation | None, t_ms: float, trans_scale: float = 1.0) -> list[Vec3]:
    pose = _seq_pose(anim, t_ms)
    world_rot: list[Quat] = []
    world_pos: list[Vec3] = []
    pts: list[Vec3] = []
    for i, n in enumerate(model.nodes):
        q_anim, t_anim = pose.get(n.limb, (Q.IDENTITY, (0.0, 0.0, 0.0))) if n.limb else (Q.IDENTITY, (0.0, 0.0, 0.0))
        if n.frame != Q.IDENTITY:
            q_anim = Q.mul(Q.conj(n.frame), Q.mul(q_anim, n.frame)); t_anim = Q.rotate(Q.conj(n.frame), t_anim)
        local_pos = Q.vadd(n.rest_pos, Q.vscale(t_anim, trans_scale * n.pos_scale))
        local_rot = Q.mul(q_anim, n.rest_rot)
        if n.parent is None:
            wr, wp = local_rot, local_pos
        else:
            pr, pp = world_rot[n.parent], world_pos[n.parent]
            wr = Q.mul(pr, local_rot)
            wp = Q.vadd(pp, Q.rotate(pr, local_pos))
        world_rot.append(wr)
        world_pos.append(wp)
        for p in n.points:
            pts.append(Q.vadd(wp, Q.rotate(wr, p)))
    return pts


@dataclass
class GroundReport:
    times_ms: list[int]
    clearance: list[float]         # lowest point minus rest floor, metres, per time
    min_clearance: float
    max_clearance: float
    model_label: str
    fix: str = "none"
    applied_offset: float = 0.0
    reference: str = "stance"
    toe_dip: float = 0.0           # deepest point of the swing foot below the floor (positive = that deep), info only

    def summary(self) -> str:
        s = (f"ground ({self.model_label}): lowest point ranges {self.min_clearance:+.3f} .. {self.max_clearance:+.3f} m "
             f"over the sequence")
        if self.min_clearance < -0.01:
            s += f"; goes through the floor by {-self.min_clearance:.3f} m"
        if self.min_clearance > 0.01:
            s += f"; hovers at least {self.min_clearance:.3f} m"
        if self.fix != "none":
            s += f"; fix '{self.fix}' applied (pelvis lifted {self.applied_offset:+.3f} m)"
        if self.reference in ("stance", "flat"):
            s += "; measured against the " + ("standing" if self.reference == "stance" else "flatter") + " foot"
            if self.toe_dip > 0.005:
                s += f" (the other foot's toe dips {self.toe_dip:.3f} m below, rigid foot)"
        return s


REFERENCE = "all"   # default floor reference for analyse / apply_fix: all | stance | flat


def analyse(anim: SeqAnimation, model: Model, step_ms: int = 33, trans_scale: float = 1.0,
            reference: str | None = None) -> GroundReport:
    reference = reference or REFERENCE
    times = sorted({k.t_ms for lb in anim.limbs for k in lb.keys} | set(range(0, anim.duration_ms + 1, step_ms)) | {anim.duration_ms})
    clearance = []
    dip = 0.0
    for t in times:
        c, swing = clearance_at(model, anim, t, reference, trans_scale)
        clearance.append(c)
        if math.isfinite(swing):
            dip = max(dip, -swing)
    return GroundReport(times, clearance, min(clearance), max(clearance), model.label, reference=reference, toe_dip=dip)


def scale_vertical(anim: SeqAnimation, factor: float) -> None:
    """Scale the pelvis's vertical (Y) motion about its mean by factor, in place."""
    pelvis = _pelvis(anim)
    if pelvis is None or not pelvis.keys or abs(factor - 1.0) < 1e-9:
        return
    mean = sum(k.trans[1] for k in pelvis.keys) / len(pelvis.keys)
    for k in pelvis.keys:
        k.trans = (k.trans[0], mean + (k.trans[1] - mean) * factor, k.trans[2])


def _clearance_spread(anim: SeqAnimation, model: Model, step_ms: int) -> float:
    rep = analyse(anim, model, step_ms=step_ms)
    n = len(rep.clearance)
    mean = sum(rep.clearance) / n
    return math.sqrt(sum((c - mean) ** 2 for c in rep.clearance) / n)


def fit_vertical_scale(anim: SeqAnimation, model: Model, lo: float = 0.2, hi: float = 3.0,
                       step_ms: int = 50) -> tuple[float, float]:
    """Find the pelvis vertical-motion scale that keeps the lowest point steadiest
    (feet planted). Meaningful for walks/idles, not for jumps.
    Returns (best_factor, residual_spread_m)."""
    import copy

    def spread(f: float) -> float:
        trial = copy.deepcopy(anim)
        scale_vertical(trial, f)
        return _clearance_spread(trial, model, step_ms)

    # coarse grid, then golden-section refine around the best
    grid = [lo + i * (hi - lo) / 28 for i in range(29)]
    best = min(grid, key=spread)
    a, b = max(lo, best - (hi - lo) / 28), min(hi, best + (hi - lo) / 28)
    g = (math.sqrt(5) - 1) / 2
    c, d = b - g * (b - a), a + g * (b - a)
    fc, fd = spread(c), spread(d)
    for _ in range(18):
        if fc < fd:
            b, d, fd = d, c, fc
            c = b - g * (b - a)
            fc = spread(c)
        else:
            a, c, fc = c, d, fd
            d = a + g * (b - a)
            fd = spread(d)
    f = (a + b) / 2
    return f, spread(f)


def _pelvis(anim: SeqAnimation):
    for lb in anim.limbs:
        if (aw_names.to_classic(lb.name) or lb.name) == "pelvis":
            return lb
    return None


CONTACT_THRESHOLD_M = 0.03


def contact_mask(source_curve: list[tuple[int, float]], threshold: float = CONTACT_THRESHOLD_M):
    """From the source figure's lowest-point curve, decide at which times a foot is on
    the ground: within `threshold` of the curve's minimum. Returns a function t_ms -> bool."""
    if not source_curve:
        return lambda t: True
    lo = min(c for _, c in source_curve)
    times = [t for t, _ in source_curve]

    def in_contact(t_ms: float) -> bool:
        # nearest sample
        i = min(range(len(times)), key=lambda k: abs(times[k] - t_ms))
        return source_curve[i][1] - lo <= threshold

    return in_contact


def apply_fix(anim: SeqAnimation, model: Model, mode: str, trans_scale: float = 1.0,
              offset: float = 0.0, source_curve: list[tuple[int, float]] | None = None) -> GroundReport:
    """mode: none | offset (constant lift so the lowest point just touches) | plant
    (per key: lowest point glued to the floor) | contact (plant only while the source
    figure has a foot on the ground; flight phases keep their arc) | fit (best up/down
    amplitude, then offset). Returns the report after the fix."""
    pelvis = _pelvis(anim)
    if pelvis is None:
        rep = analyse(anim, model, trans_scale=trans_scale)
        rep.fix = "none (no pelvis limb)"
        return rep
    if abs(offset) > 1e-9:
        for k in pelvis.keys:
            k.trans = (k.trans[0], k.trans[1] + offset, k.trans[2])
    if mode == "offset":
        before = analyse(anim, model, trans_scale=trans_scale)
        lift = -before.min_clearance
        for k in pelvis.keys:
            k.trans = (k.trans[0], k.trans[1] + lift, k.trans[2])
        rep = analyse(anim, model, trans_scale=trans_scale)
        rep.fix, rep.applied_offset = "offset", lift + offset
        return rep
    if mode == "flat":
        _, t_flat, side = flattest_contact(model, anim, trans_scale=trans_scale)
        c, _ = clearance_at(model, anim, t_flat, REFERENCE, trans_scale)   # what touches: per --floor-ref
        lift = -c if math.isfinite(c) else 0.0
        for k in pelvis.keys:
            k.trans = (k.trans[0], k.trans[1] + lift, k.trans[2])
        rep = analyse(anim, model, trans_scale=trans_scale)
        rep.fix, rep.applied_offset = f"flattest foot ({side} at {t_flat} ms)", lift + offset
        return rep
    if mode == "fit":
        f, resid = fit_vertical_scale(anim, model)
        scale_vertical(anim, f)
        before = analyse(anim, model, trans_scale=trans_scale)
        lift = -before.min_clearance
        for k in pelvis.keys:
            k.trans = (k.trans[0], k.trans[1] + lift, k.trans[2])
        rep = analyse(anim, model, trans_scale=trans_scale)
        rep.fix, rep.applied_offset = f"fit (vertical motion x{f:.2f}, residual {resid * 100:.1f} cm)", lift + offset
        return rep
    if mode == "contact":
        in_contact = contact_mask(source_curve or [])
        keys = pelvis.keys
        deltas: list[float | None] = []
        for k in keys:
            if in_contact(k.t_ms):
                deltas.append(-clearance_at(model, anim, k.t_ms, REFERENCE, trans_scale)[0])
            else:
                deltas.append(None)
        if all(d is None for d in deltas):
            deltas = [0.0] * len(keys)
        # flight keys: interpolate the lift between the surrounding contact keys (wrapping)
        n = len(keys)
        idx = [i for i, d in enumerate(deltas) if d is not None]
        for i, d in enumerate(deltas):
            if d is not None:
                continue
            prev = max([j for j in idx if j < i], default=idx[-1])
            nxt = min([j for j in idx if j > i], default=idx[0])
            t0, t1, t = keys[prev].t_ms, keys[nxt].t_ms, keys[i].t_ms
            if prev >= i:
                t0 -= anim.duration_ms
            if nxt <= i:
                t1 += anim.duration_ms
            u = (t - t0) / (t1 - t0) if t1 > t0 else 0.0
            deltas[i] = deltas[prev] + (deltas[nxt] - deltas[prev]) * u
        for k, d in zip(keys, deltas):
            k.trans = (k.trans[0], k.trans[1] + d, k.trans[2])
        rep = analyse(anim, model, trans_scale=trans_scale)
        n_contact = len(idx)
        rep.fix = f"contact-plant ({n_contact} of {n} keys in contact)"
        rep.applied_offset = sum(deltas) / n + offset
        return rep
    if mode == "plant":
        total = 0.0
        for k in pelvis.keys:
            c = clearance_at(model, anim, k.t_ms, REFERENCE, trans_scale)[0]
            k.trans = (k.trans[0], k.trans[1] - c, k.trans[2])
            total += -c
        rep = analyse(anim, model, trans_scale=trans_scale)
        rep.fix, rep.applied_offset = "plant", (total / len(pelvis.keys) if pelvis.keys else 0.0) + offset
        return rep
    rep = analyse(anim, model, trans_scale=trans_scale)
    rep.fix = "offset-only" if abs(offset) > 1e-9 else "none"
    rep.applied_offset = offset
    return rep
