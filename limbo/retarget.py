"""Turn a Second Life Clip into Active Worlds limbs.

Steps: pick the target limb set, map SL joints onto limbs (folding joints the
avatar has no limb for into the nearest limb on the chain), re-express rotations
and translations in AW axes, scale translations for the avatar's size, and lay
the keys out as the text .seq format wants them.

Axes: SL (+X forward, +Y left, +Z up) -> AW (+X left, +Y up, +Z forward), i.e.
AW (x, y, z) = SL (y, z, x). A cyclic permutation, so quaternions permute the same way.
Text sequences (AWSQ) use the avatar file's own frame (+X left, +Y up, +Z forward);
binary LifeForms sequences are left-handed (z mirrored) and are converted on reading
and writing in seq_binary. Verified on 14 official walks (2026-11-27): only these
readings give forward-bending knees, hips twisting with the leg swing, the swing-side
hip dropping and the pelvis swaying over the standing foot.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

from . import aw_names
from . import quat as Q
from .clip import Clip
from .rwx import RwxModel
from .seq_text import SeqAnimation, SeqKey, SeqLimb, IDENTITY_AXIS
from .sl_skeleton import default_skeleton

SL_TO_AW = (1, 2, 0)
AW_TO_SL = (2, 0, 1)

# Classic limb -> SL joints, in chain order (parent first). Joints of a limb the
# avatar lacks are folded into a neighbouring limb (see FOLD_INTO).
DEFAULT_MAP: dict[str, list[str]] = {
    "pelvis": ["mPelvis"],
    "back": ["mTorso"], "back2": ["mChest"],
    "neck": ["mNeck"], "head": ["mHead"],
    "lfsternum": ["mCollarLeft"], "lfshoulder": ["mShoulderLeft"], "lfelbow": ["mElbowLeft"], "lfwrist": ["mWristLeft"],
    "rtsternum": ["mCollarRight"], "rtshoulder": ["mShoulderRight"], "rtelbow": ["mElbowRight"], "rtwrist": ["mWristRight"],
    "lfhip": ["mHipLeft"], "lfknee": ["mKneeLeft"], "lfankle": ["mAnkleLeft"], "lftoes": ["mFootLeft"],
    "rthip": ["mHipRight"], "rtknee": ["mKneeRight"], "rtankle": ["mAnkleRight"], "rttoes": ["mFootRight"],
    "lfeye": ["mEyeLeft"], "rteye": ["mEyeRight"],
    "lffingers": ["mHandMiddle1Left"], "rtfingers": ["mHandMiddle1Right"],
}
_FINGERS = {1: "Thumb", 2: "Index", 3: "Middle", 4: "Ring", 5: "Pinky"}
for _side, _sl in (("lf", "Left"), ("rt", "Right")):
    for _f, _fname in _FINGERS.items():
        for _j in range(1, 4):
            DEFAULT_MAP[f"{_side}{_f}finger{_j}"] = [f"mHand{_fname}{_j}{_sl}"]

# When a limb is missing on the avatar, its joints fold into this limb.
# ("parent", name): prepend to that limb's chain; ("child", name): append.
FOLD_INTO: dict[str, tuple[str, str]] = {
    "back2": ("parent", "back"),            # chest rotation goes onto the back (arms hang off it)
    "lfsternum": ("child", "lfshoulder"),   # collar rotation goes onto the upper arm
    "rtsternum": ("child", "rtshoulder"),
}

# The classic 17-limb humanoid (Helmut), the classic 22 and everything.
LIMB_SETS: dict[str, list[str]] = {
    "classic17": ["pelvis", "back", "neck", "head",
                  "rtshoulder", "rtelbow", "rtwrist", "lfshoulder", "lfelbow", "lfwrist",
                  "rthip", "rtknee", "rtankle", "lfhip", "lfknee", "lfankle"],
    "classic22": [aw_names.TAG_TO_CLASSIC[t] for t in range(1, 23)],
    "all": [n for n in aw_names.CLASSIC_ORDER if n in DEFAULT_MAP],
}

SL_DEFAULT_HIP_HEIGHT = 1.067
SL_DEFAULT_HEIGHT = 1.76  # pelvis + torso + chest + neck + head + skull, default shape


@dataclass
class RetargetOptions:
    limbs: list[str] = field(default_factory=lambda: list(LIMB_SETS["classic17"]))
    name_style: str = "classic"
    scale: float = 1.0                 # multiplies all translations
    neutral_first: bool = False        # identity key at 0 ms, first pose at 1 ms (DeltaWorlds convention)
    child_translation: bool = False    # write non-pelvis translations (rarely wanted)
    invert_xz: frozenset[str] = frozenset()  # classic limb names to apply the LifeForms X/Z sign flip to
    loop_trim: bool = True             # cut to [loop_in, loop_out] for looped clips
    mapping: dict[str, list[str]] | None = None  # override DEFAULT_MAP entries
    drop_static: bool = False          # leave out limbs that never move
    rest: "RestPose | None" = None     # avatar rest pose compensation (None: avatar rests like SL)
    keep_extra: bool = True            # also write SL joints without a limb of their own (raw, under their SL names)


@dataclass
class RetargetReport:
    limbs_written: list[str] = field(default_factory=list)
    folded: dict[str, list[str]] = field(default_factory=dict)   # limb -> extra joints folded into it
    dropped_joints: list[str] = field(default_factory=list)      # SL joints with motion but no limb
    static_limbs: list[str] = field(default_factory=list)
    extra_joints: list[str] = field(default_factory=list)        # SL joints carried along unchanged
    scale: float = 1.0
    duration_ms: int = 0


def resolve_chains(limbs: list[str], mapping: dict[str, list[str]] | None = None) -> dict[str, list[str]]:
    """Return limb -> ordered SL joint chain, after folding missing optional limbs."""
    table = dict(DEFAULT_MAP)
    if mapping:
        table.update(mapping)
    present = [l for l in limbs if l in table]
    chains: dict[str, list[str]] = {l: list(table[l]) for l in present}
    for missing, (how, target) in FOLD_INTO.items():
        if missing in chains or target not in chains or missing not in table:
            continue
        if how == "parent":
            chains[target] = chains[target] + list(table[missing])
        else:
            chains[target] = list(table[missing]) + chains[target]
    return chains


@dataclass
class RestPose:
    """How the target avatar's rest pose differs from Second Life's.

    SL rests in a T-pose; classic AW avatars rest with arms down. Rotations in both
    formats are relative to rest, so an SL rotation must be re-based: for limb j with
    AW parent p,  q_aw(j) = R(p)^-1 * q_sl(j) * R(j),  where R(j) is the rotation that
    takes the avatar's rest bone direction onto SL's rest bone direction (shortest arc,
    AW axes). Limbs without a child limb inherit R from their parent.
    """
    rotation: dict[str, Q.Quat] = field(default_factory=dict)   # classic limb -> R(j)
    parent: dict[str, str | None] = field(default_factory=dict)  # classic limb -> AW parent limb
    bone_aw: dict[str, Q.Vec3] = field(default_factory=dict)     # for inspection
    bone_sl: dict[str, Q.Vec3] = field(default_factory=dict)

    def R(self, limb: str | None) -> Q.Quat:
        return self.rotation.get(limb, Q.IDENTITY) if limb else Q.IDENTITY


def _shortest_arc(a: Q.Vec3, b: Q.Vec3) -> Q.Quat:
    """Rotation taking unit vector a onto unit vector b."""
    la, lb = Q.vlen(a), Q.vlen(b)
    if la < 1e-9 or lb < 1e-9:
        return Q.IDENTITY
    a = Q.vscale(a, 1 / la)
    b = Q.vscale(b, 1 / lb)
    d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
    if d > 1 - 1e-9:
        return Q.IDENTITY
    if d < -1 + 1e-9:
        axis = (1.0, 0.0, 0.0) if abs(a[0]) < 0.9 else (0.0, 1.0, 0.0)
        c = (a[1] * axis[2] - a[2] * axis[1], a[2] * axis[0] - a[0] * axis[2], a[0] * axis[1] - a[1] * axis[0])
        return Q.from_axis_angle(c, math.pi)
    c = (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
    return Q.normalize((1 + d, c[0], c[1], c[2]))


def limb_parents(limbs: list[str], avatar=None) -> dict[str, str | None]:
    """AW parent limb of each limb: from the clump nesting when an avatar is given,
    else from the standard hierarchy skipping limbs that are not present."""
    present = set(limbs)
    out: dict[str, str | None] = {}
    if avatar is not None:
        for c in avatar.root.iter_all():
            limb = aw_names.TAG_TO_CLASSIC.get(c.tag) if c.tag is not None else None
            if limb is None or limb not in present or limb in out:
                continue
            p = c.parent
            parent_limb = None
            while p is not None:
                pl = aw_names.TAG_TO_CLASSIC.get(p.tag) if p.tag is not None else None
                if pl is not None and pl in present:
                    parent_limb = pl
                    break
                p = p.parent
            out[limb] = parent_limb
    for limb in limbs:
        if limb in out:
            continue
        p = aw_names.PARENT.get(limb)
        while p is not None and p not in present:
            p = aw_names.PARENT.get(p)
        out[limb] = p
    return out


# Which child limb defines a limb's bone direction (first present one wins). The
# same choice is made for the SL skeleton and for the avatar, so the two bone
# vectors describe the same bone.
PRIMARY_CHILD: dict[str, list[str]] = {
    "pelvis": ["back", "back2", "chest", "neck"],
    "back": ["back2", "chest", "neck", "neck2", "head"],
    "back2": ["chest", "neck", "neck2", "head"],
    "chest": ["neck", "neck2", "head"],
    "neck": ["neck2", "head"], "neck2": ["head"],
    "lfsternum": ["lfshoulder"], "lfshoulder": ["lfelbow"], "lfelbow": ["lfwrist"], "lfwrist": ["lffingers", "lf3finger1"],
    "rtsternum": ["rtshoulder"], "rtshoulder": ["rtelbow"], "rtelbow": ["rtwrist"], "rtwrist": ["rtfingers", "rt3finger1"],
    "lfhip": ["lfknee"], "lfknee": ["lfankle"], "lfankle": ["lftoes"],
    "rthip": ["rtknee"], "rtknee": ["rtankle"], "rtankle": ["rttoes"],
    "tail": ["tail2"], "tail2": ["tail3"], "tail3": ["tail4"],
}


def primary_children(limbs: list[str], parents: dict[str, str | None]) -> dict[str, str]:
    present = set(limbs)
    out: dict[str, str] = {}
    for limb in limbs:
        for cand in PRIMARY_CHILD.get(limb, []):
            if cand in present and parents.get(cand) == limb:
                out[limb] = cand
                break
    return out


def _sl_bone_vectors(chains: dict[str, list[str]], parents: dict[str, str | None]) -> dict[str, Q.Vec3]:
    """SL rest bone vector per limb in AW axes: from the limb's last joint to the first
    joint of its primary child limb."""
    skel = default_skeleton()
    kids = primary_children(list(chains), parents)
    out: dict[str, Q.Vec3] = {}
    for limb, chain in chains.items():
        kid = kids.get(limb)
        if not kid or not chain or not chains.get(kid):
            continue
        a = skel.world_rest_position(chain[-1]) if chain[-1] in skel.bones else None
        b = skel.world_rest_position(chains[kid][0]) if chains[kid][0] in skel.bones else None
        if a is None or b is None:
            continue
        out[limb] = sl_to_aw_vec(Q.vsub(b, a))
    return out


def _aw_bone_vectors(avatar: RwxModel, limbs: list[str]) -> dict[str, Q.Vec3]:
    """Avatar rest bone vector per limb: own pivot to the first child limb's pivot."""
    from .rwx import transform_point
    present = set(limbs)
    pivots: dict[str, Q.Vec3] = {}
    first_child: dict[str, str] = {}
    for c in avatar.root.iter_all():
        limb = aw_names.TAG_TO_CLASSIC.get(c.tag) if c.tag is not None else None
        if limb is None or limb not in present:
            continue
        if limb not in pivots:
            pivots[limb] = transform_point(c.world_matrix(), (0.0, 0.0, 0.0))
    parents = limb_parents(limbs, avatar)
    for limb, child in primary_children(limbs, parents).items():
        if limb in pivots and child in pivots:
            first_child[limb] = child
    out: dict[str, Q.Vec3] = {}
    for limb, child in first_child.items():
        v = Q.vsub(pivots[child], pivots[limb])
        out[limb] = file_to_seq_vec(Q.vscale(v, 10.0))   # expressed in the sequence frame
    return out


def _as_avatar(avatar):
    from .avatar import Avatar
    if isinstance(avatar, Avatar):
        return avatar
    if isinstance(avatar, RwxModel):
        return Avatar(name="rwx", kind="rwx", model=avatar)
    return Avatar(name="skinned", kind="skinned", model=avatar)


def rest_pose_from_avatar(avatar, limbs: list[str], chains: dict[str, list[str]] | None = None) -> RestPose:
    """Rest-pose compensation for an avatar of either kind (rwx or skinned)."""
    av = _as_avatar(avatar)
    chains = chains or resolve_chains(limbs)
    parents = av.limb_parents(limbs)
    sl = _sl_bone_vectors(chains, parents)
    pivots = av.limb_pivots()
    aw = {}
    for limb, child in primary_children(limbs, parents).items():
        if limb in pivots and child in pivots:
            aw[limb] = Q.vsub(pivots[child], pivots[limb])
    rest = RestPose(parent=parents, bone_aw=aw, bone_sl=sl)
    order = [l for l in aw_names.CLASSIC_ORDER if l in set(limbs)]
    done: set[str] = set()
    pending = list(order)
    guard = 0
    while pending and guard < 10000:
        guard += 1
        limb = pending.pop(0)
        p = parents.get(limb)
        if p and p not in done and p in set(limbs):
            pending.append(limb)
            continue
        if limb in sl and limb in aw:
            rest.rotation[limb] = _shortest_arc(aw[limb], sl[limb])
        else:
            rest.rotation[limb] = rest.rotation.get(p, Q.IDENTITY) if p else Q.IDENTITY
        done.add(limb)
    return rest


def sl_to_aw_quat(q: Q.Quat) -> Q.Quat:
    return Q.permute_quat(q, SL_TO_AW)


def aw_to_sl_quat(q: Q.Quat) -> Q.Quat:
    return Q.permute_quat(q, AW_TO_SL)


def sl_to_aw_vec(v: Q.Vec3) -> Q.Vec3:
    return Q.permute_vector(v, SL_TO_AW)


def aw_to_sl_vec(v: Q.Vec3) -> Q.Vec3:
    return Q.permute_vector(v, AW_TO_SL)


# Sequence data (in our text-format representation) is in the avatar file's frame.
def seq_to_file_vec(v: Q.Vec3) -> Q.Vec3:
    return v


def seq_to_file_quat(q: Q.Quat) -> Q.Quat:
    return q


file_to_seq_vec = seq_to_file_vec
file_to_seq_quat = seq_to_file_quat


def _chain_rotation(clip: Clip, chain: list[str], t: float) -> Q.Quat:
    """Combined rotation of a chain of SL joints at time t (parent first)."""
    q = Q.IDENTITY
    for jname in chain:
        tr = clip.tracks.get(jname)
        if tr is not None and tr.rot:
            q = Q.mul(q, tr.rot_at(t))
    return Q.normalize(q)


def _chain_times(clip: Clip, chain: list[str]) -> set[float]:
    times: set[float] = set()
    for jname in chain:
        tr = clip.tracks.get(jname)
        if tr is not None:
            times.update(t for t, _ in tr.rot)
            times.update(t for t, _ in tr.pos)
    return times


def _trim_clip(clip: Clip) -> Clip:
    """Cut a looped clip to [loop_in, loop_out] and rebase time to 0."""
    lo, hi = clip.loop_in, clip.loop_out
    if not clip.loop or hi <= lo or (lo <= 1e-6 and hi >= clip.duration - 1e-6):
        return clip
    out = Clip(**{**clip.__dict__, "tracks": {}, "duration": hi - lo, "loop_in": 0.0, "loop_out": hi - lo})
    for name, tr in clip.tracks.items():
        ntr = out.track(name)
        ntr.priority = tr.priority
        times = sorted({lo, hi} | {t for t, _ in tr.rot if lo < t < hi})
        ntr.rot = [(t - lo, tr.rot_at(t)) for t in times] if tr.rot else []
        ptimes = sorted({lo, hi} | {t for t, _ in tr.pos if lo < t < hi})
        ntr.pos = [(t - lo, tr.pos_at(t)) for t in ptimes] if tr.pos else []
    return out


def _stabilize(prev_axis, axis, angle_deg):
    if prev_axis is not None and (prev_axis[0] * axis[0] + prev_axis[1] * axis[1] + prev_axis[2] * axis[2]) < 0.0:
        return (-axis[0], -axis[1], -axis[2]), -angle_deg
    return axis, angle_deg


def retarget(clip: Clip, opts: RetargetOptions) -> tuple[SeqAnimation, RetargetReport]:
    report = RetargetReport(scale=opts.scale)
    if opts.loop_trim:
        clip = _trim_clip(clip)
    duration_ms = max(1, int(round(clip.duration * 1000.0)))
    report.duration_ms = duration_ms
    chains = resolve_chains(opts.limbs, opts.mapping)
    for limb, chain in chains.items():
        base = (opts.mapping or {}).get(limb) or DEFAULT_MAP.get(limb, [])
        extra = [j for j in chain if j not in base]
        if extra:
            report.folded[limb] = extra

    used_joints = {j for ch in chains.values() for j in ch}
    report.dropped_joints = sorted(
        n for n, tr in clip.tracks.items() if n not in used_joints and tr.has_motion()
    )

    anim = SeqAnimation(duration_ms=duration_ms)
    anim.comments.append(f"# limbo: from {clip.source} {clip.name!r}, scale {opts.scale:.3f}, names {opts.name_style}")

    for limb in aw_names.sort_classic(chains):
        chain = chains[limb]
        times = sorted(_chain_times(clip, chain))
        if not times:
            continue
        has_rot = any(clip.tracks.get(j) and clip.tracks[j].rot for j in chain)
        is_pelvis = limb == "pelvis"
        write_trans = is_pelvis or opts.child_translation
        keys: list[SeqKey] = []
        prev_axis = None
        moving = False
        for t in times:
            q_sl = _chain_rotation(clip, chain, t) if has_rot else Q.IDENTITY
            q_aw = sl_to_aw_quat(q_sl)
            if opts.rest is not None:
                q_aw = Q.normalize(Q.mul(Q.conj(opts.rest.R(opts.rest.parent.get(limb))), Q.mul(q_aw, opts.rest.R(limb))))
            if limb in opts.invert_xz:
                q_aw = (q_aw[0], -q_aw[1], q_aw[2], -q_aw[3])
            axis, ang = Q.to_axis_angle(q_aw)
            angle_deg = math.degrees(ang)
            if ang < 1e-9:
                axis = prev_axis or IDENTITY_AXIS
            axis, angle_deg = _stabilize(prev_axis, axis, angle_deg)
            prev_axis = axis
            trans = (0.0, 0.0, 0.0)
            if write_trans:
                p_sl = (0.0, 0.0, 0.0)
                for j in chain:
                    tr = clip.tracks.get(j)
                    if tr is not None and tr.pos:
                        p_sl = Q.vadd(p_sl, tr.pos_at(t))
                trans = Q.vscale(sl_to_aw_vec(p_sl), opts.scale)
            if abs(angle_deg) > 1e-3 or Q.vlen(trans) > 1e-5:
                moving = True
            keys.append(SeqKey(int(round(t * 1000.0)), axis, angle_deg, trans))
        if not moving:
            report.static_limbs.append(limb)
            if opts.drop_static:
                continue
        keys = _layout_keys(keys, duration_ms, opts.neutral_first)
        anim.limbs.append(SeqLimb(aw_names.style_name(limb, opts.name_style), keys))
        report.limbs_written.append(limb)
    if opts.keep_extra:
        # every moving SL joint that is not its limb's own joint: folded ones and ones without a limb.
        # Written raw (only turned into AW axes, no fitting) under the SL name, which Active Worlds
        # ignores; retarget_reverse restores them exactly and undoes the folding.
        own = {((opts.mapping or {}).get(l) or DEFAULT_MAP.get(l) or [None])[0] for l in chains}
        for jname in sorted(n for n, tr in clip.tracks.items() if n not in own and tr.has_motion()):
            tr = clip.tracks[jname]
            times = sorted({t for t, _ in tr.rot} | {t for t, _ in tr.pos})
            keys, prev_axis = [], None
            for t in times:
                q = sl_to_aw_quat(tr.rot_at(t)) if tr.rot else Q.IDENTITY
                axis, ang = Q.to_axis_angle(q)
                angle_deg = math.degrees(ang)
                if ang < 1e-9:
                    axis = prev_axis or IDENTITY_AXIS
                axis, angle_deg = _stabilize(prev_axis, axis, angle_deg)
                prev_axis = axis
                trans = sl_to_aw_vec(tr.pos_at(t)) if tr.pos else (0.0, 0.0, 0.0)
                keys.append(SeqKey(int(round(t * 1000.0)), axis, angle_deg, trans))
            if keys:
                anim.limbs.append(SeqLimb(jname, _layout_keys(keys, duration_ms, opts.neutral_first)))
                report.extra_joints.append(jname)
    return anim, report


def _drop_neutral_key(keys: list[SeqKey]) -> list[SeqKey]:
    """The 5.1+ convention puts a neutral (rest) key at 0 ms and the first pose at 1 ms. Second Life
    would play that rest pose for a moment at every loop, so the pose takes the 0 ms key's place."""
    if len(keys) >= 2 and keys[0].t_ms == 0 and keys[1].t_ms <= 1 and abs(keys[0].angle_deg) < 1e-4 \
            and Q.vlen(keys[0].trans) < 1e-5:
        k = keys[1]
        return [SeqKey(0, k.axis, k.angle_deg, k.trans)] + list(keys[2:])
    return list(keys)


def _layout_keys(keys: list[SeqKey], duration_ms: int, neutral_first: bool) -> list[SeqKey]:
    """Make the key list legal for AWSQ: unique increasing times, a key at 0, last key at Duration."""
    out: list[SeqKey] = []
    for k in sorted(keys, key=lambda k: k.t_ms):
        k.t_ms = min(max(k.t_ms, 0), duration_ms)
        if out and out[-1].t_ms == k.t_ms:
            out[-1] = k
        else:
            out.append(k)
    if out[0].t_ms != 0:
        first = out[0]
        out.insert(0, SeqKey(0, first.axis, first.angle_deg, first.trans))
    if out[-1].t_ms != duration_ms:
        last = out[-1]
        out.append(SeqKey(duration_ms, last.axis, last.angle_deg, last.trans))
    if neutral_first:
        first = out[0]
        if abs(first.angle_deg) > 1e-4 or Q.vlen(first.trans) > 1e-5:
            if len(out) > 1 and out[1].t_ms <= 1:
                out.pop(0)
            else:
                first.t_ms = 1
            out.insert(0, SeqKey(0, IDENTITY_AXIS, 0.0, (0.0, 0.0, 0.0)))
    if len(out) < 2:
        out.append(SeqKey(duration_ms, out[0].axis, out[0].angle_deg, out[0].trans))
    return out


def scale_factor(target_height: float | None, source_height: float, target_hip: float | None = None,
                 source_hip: float = SL_DEFAULT_HIP_HEIGHT, by: str = "height") -> float:
    if by == "hip" and target_hip:
        return target_hip / source_hip
    if target_height:
        return target_height / source_height
    return 1.0


def height_series(spec: str) -> list[float]:
    """Parse 'start:stop:step' (metres) into a list of heights, inclusive of stop."""
    parts = spec.split(":")
    if len(parts) != 3:
        raise ValueError("heights must be start:stop:step, e.g. 1.4:2.2:0.1")
    a, b, s = (float(p) for p in parts)
    if s <= 0 or b < a:
        raise ValueError("heights: need stop >= start and step > 0")
    out = []
    h = a
    while h <= b + 1e-9:
        out.append(round(h, 4))
        h += s
    return out


# --- reverse: Active Worlds .seq -> Second Life clip ---------------------------------

def retarget_reverse(anim: SeqAnimation, limbs: list[str] | None = None, rest: RestPose | None = None,
                     scale: float = 1.0, mapping: dict[str, list[str]] | None = None,
                     name: str = "") -> tuple[Clip, RetargetReport]:
    """Undo the SL -> AW conversion: AW axes back to SL, rest-pose compensation
    removed, each limb's rotation placed on its first SL joint (folded joints get
    identity), pelvis translation divided by `scale`.
    q_sl = R(parent) * q_aw * R(limb)^-1  (inverse of the forward formula)."""
    anim = SeqAnimation(duration_ms=anim.duration_ms, limbs=[SeqLimb(lb.name, _drop_neutral_key(lb.keys)) for lb in anim.limbs])
    present = [aw_names.to_classic(lb.name) or lb.name for lb in anim.limbs]
    limbs = limbs or present
    chains = resolve_chains([l for l in limbs if l in (mapping or DEFAULT_MAP) or l in DEFAULT_MAP], mapping)
    # ease and hand pose as the viewer's own uploader sets them (0.3 s; hands relaxed: 0 would spread the fingers)
    clip = Clip(name=name, duration=anim.duration_ms / 1000.0, loop=True, loop_in=0.0,
                loop_out=anim.duration_ms / 1000.0, ease_in=0.3, ease_out=0.3, hand_pose=1, base_priority=4, source="seq")
    report = RetargetReport(scale=scale, duration_ms=anim.duration_ms)
    from .sl_skeleton import default_skeleton
    sl_names = set(default_skeleton().bones) | {j for ch in DEFAULT_MAP.values() for j in ch}
    raw = {lb.name: lb for lb in anim.limbs if lb.name in sl_names and aw_names.to_classic(lb.name) is None}

    def raw_rot(jname, t_ms):
        lb = raw.get(jname)
        if lb is None or not lb.keys:
            return Q.IDENTITY
        ks = lb.keys
        q = lambda k: aw_to_sl_quat(Q.from_axis_angle(k.axis, math.radians(k.angle_deg)))
        if t_ms <= ks[0].t_ms:
            return q(ks[0])
        for a, b in zip(ks, ks[1:]):
            if a.t_ms <= t_ms <= b.t_ms:
                return Q.slerp(q(a), q(b), (t_ms - a.t_ms) / ((b.t_ms - a.t_ms) or 1))
        return q(ks[-1])

    for lb in anim.limbs:
        if lb.name in raw:                                   # an SL joint carried along: restore as is
            tr = clip.track(lb.name)
            tr.priority = 4
            for k in lb.keys:
                tr.rot.append((k.t_ms / 1000.0, Q.canonical(aw_to_sl_quat(Q.from_axis_angle(k.axis, math.radians(k.angle_deg))))))
                if Q.vlen(k.trans) > 1e-9:
                    tr.pos.append((k.t_ms / 1000.0, aw_to_sl_vec(k.trans)))
            report.extra_joints.append(lb.name)
            continue
        classic = aw_names.to_classic(lb.name) or lb.name
        chain = chains.get(classic) or DEFAULT_MAP.get(classic)
        if not chain:
            # a limb Second Life has no joint for (hair, props): written under its own name,
            # axes turned, so nothing is lost (the uploader may or may not accept it)
            tr = clip.track(lb.name.replace(" ", "_"))
            tr.priority = 4
            for k in lb.keys:
                tr.rot.append((k.t_ms / 1000.0, Q.canonical(aw_to_sl_quat(Q.from_axis_angle(k.axis, math.radians(k.angle_deg))))))
            report.dropped_joints.append(lb.name)
            continue
        own = (mapping or {}).get(classic) or DEFAULT_MAP.get(classic) or chain
        target = own[0]   # the limb's own joint carries the rotation; folded joints stay at rest
        ti = chain.index(target) if target in chain else 0
        tr = clip.track(target)
        tr.priority = 4
        for k in lb.keys:
            q_aw = Q.from_axis_angle(k.axis, math.radians(k.angle_deg))
            if rest is not None:
                q_aw = Q.normalize(Q.mul(rest.R(rest.parent.get(classic)), Q.mul(q_aw, Q.conj(rest.R(classic)))))
            q_sl = aw_to_sl_quat(q_aw)
            # undo folding: the chain's product was written; take out folded joints carried along raw
            before, after = Q.IDENTITY, Q.IDENTITY
            for j in chain[:ti]:
                before = Q.mul(before, raw_rot(j, k.t_ms))
            for j in chain[ti + 1:]:
                after = Q.mul(after, raw_rot(j, k.t_ms))
            q_sl = Q.canonical(Q.normalize(Q.mul(Q.conj(before), Q.mul(q_sl, Q.conj(after)))))
            tr.rot.append((k.t_ms / 1000.0, q_sl))
            if classic == "pelvis":
                v = Q.vscale(aw_to_sl_vec(k.trans), 1.0 / scale if scale else 1.0)
                tr.pos.append((k.t_ms / 1000.0, v))
        for extra in chain:
            if extra != target:
                report.folded.setdefault(classic, []).append(extra)
        report.limbs_written.append(classic)
    return clip, report
