import math

import pytest

from limbo import quat as Q
from limbo.clip import Clip
from limbo.ground import analyse, apply_fix, model_from_rwx, model_from_skeleton
from limbo.retarget import (RetargetOptions, aw_to_sl_quat, height_series, resolve_chains,
                               retarget, scale_factor, sl_to_aw_quat, sl_to_aw_vec)
from limbo.rwx import read_rwx
from limbo.seq_text import validate
from limbo.sl_anim import read_anim
from conftest import sample


def _clip_with(joint_rots, duration=1.0, pelvis_pos=None):
    clip = Clip(name="t", duration=duration)
    for name, q in joint_rots.items():
        tr = clip.track(name)
        tr.rot = [(0.0, q), (duration, q)]
    if pelvis_pos:
        clip.track("mPelvis").pos = [(0.0, pelvis_pos), (duration, pelvis_pos)]
    return clip


def test_axis_mapping_is_a_proper_rotation():
    # SL "turn left" = rotation about +Z (up). In AW up is +Y.
    q = Q.from_axis_angle((0, 0, 1), math.radians(30))
    axis, ang = Q.to_axis_angle(sl_to_aw_quat(q))
    assert axis == pytest.approx((0, 1, 0), abs=1e-9) and math.degrees(ang) == pytest.approx(30)
    # SL "lean forward" = rotation about +Y (left axis) -> AW rotation about -X (left is -X in the display frame)
    q = Q.from_axis_angle((0, 1, 0), math.radians(20))
    axis, _ = Q.to_axis_angle(sl_to_aw_quat(q))
    assert axis == pytest.approx((-1, 0, 0), abs=1e-9)
    # forward: SL +X -> AW -Z ; up: SL +Z -> AW +Y ; left: SL +Y -> AW -X
    assert sl_to_aw_vec((1, 0, 0)) == (0, 0, -1)
    assert sl_to_aw_vec((0, 0, 1)) == (0, 1, 0)
    assert sl_to_aw_vec((0, 1, 0)) == (-1, 0, 0)
    q = Q.from_axis_angle((0.2, 0.5, -0.7), 1.0)
    assert Q.angle_between(aw_to_sl_quat(sl_to_aw_quat(q)), q) < 1e-12


def test_folding_keeps_chain_rotation():
    qt = Q.from_axis_angle((0, 1, 0), 0.3)   # torso
    qc = Q.from_axis_angle((1, 0, 0), 0.4)   # chest
    qcol = Q.from_axis_angle((0, 0, 1), 0.2)
    qsh = Q.from_axis_angle((1, 1, 0), 0.5)
    clip = _clip_with({"mTorso": qt, "mChest": qc, "mCollarLeft": qcol, "mShoulderLeft": qsh, "mPelvis": Q.IDENTITY})
    chains = resolve_chains(["pelvis", "back", "lfshoulder"])
    assert chains["back"] == ["mTorso", "mChest"]
    assert chains["lfshoulder"] == ["mCollarLeft", "mShoulderLeft"]
    anim, rep = retarget(clip, RetargetOptions(limbs=["pelvis", "back", "lfshoulder"]))
    assert rep.folded == {"back": ["mChest"], "lfshoulder": ["mCollarLeft"]}
    back = anim.limb("back").keys[0]
    q_back_aw = Q.from_axis_angle(back.axis, math.radians(back.angle_deg))
    expected = sl_to_aw_quat(Q.mul(qt, qc))
    assert Q.angle_between(q_back_aw, expected) < 1e-9
    sh = anim.limb("lfshoulder").keys[0]
    q_sh = Q.from_axis_angle(sh.axis, math.radians(sh.angle_deg))
    assert Q.angle_between(q_sh, sl_to_aw_quat(Q.mul(qcol, qsh))) < 1e-9
    # with back2 present, nothing is folded
    chains = resolve_chains(["pelvis", "back", "back2", "lfsternum", "lfshoulder"])
    assert chains["back"] == ["mTorso"] and chains["lfshoulder"] == ["mShoulderLeft"]


def test_translation_scaled_and_permuted():
    clip = _clip_with({"mPelvis": Q.IDENTITY}, pelvis_pos=(0.1, 0.2, -0.3))  # fwd, left, up
    anim, _ = retarget(clip, RetargetOptions(limbs=["pelvis"], scale=2.0))
    k = anim.limb("pelvis").keys[0]
    assert k.trans == pytest.approx((-0.4, -0.6, -0.2))  # AW x=right, y=up, z=behind


def test_keys_are_legal_and_neutral_first():
    clip, _ = read_anim(sample("angry_walk.anim").read_bytes())
    anim, rep = retarget(clip, RetargetOptions(neutral_first=True, name_style="cav"))
    assert validate(anim) == []
    assert anim.duration_ms == 1400
    assert {l.name for l in anim.limbs} >= {"aw_pelvis", "aw_shoulderl", "aw_kneer"}
    pel = anim.limb("aw_pelvis")
    assert pel.keys[0].t_ms == 0 and pel.keys[0].angle_deg == 0.0 and pel.keys[1].t_ms == 1
    assert pel.keys[-1].t_ms == 1400
    assert rep.limbs_written[0] == "pelvis"


def test_scale_and_series():
    assert scale_factor(1.9, 1.76) == pytest.approx(1.9 / 1.76)
    assert scale_factor(1.9, 1.76, target_hip=0.9, by="hip") == pytest.approx(0.9 / 1.067)
    assert height_series("1.4:1.6:0.1") == [1.4, 1.5, 1.6]


def test_ground_models_and_fixes():
    clip, _ = read_anim(sample("angry_walk.anim").read_bytes())
    stick = model_from_skeleton()
    assert 1.75 < stick.height_m < 1.85
    assert abs(stick.pelvis_height() - 1.067) < 0.02
    anim, _ = retarget(clip, RetargetOptions(scale=1.0))
    rep = analyse(anim, stick, reference="all")
    # the SL walk keeps its feet near the floor on the SL skeleton (a few cm, as SL animators tune on their own shape)
    assert -0.05 < rep.min_clearance <= 0.02 and rep.max_clearance < 0.05
    rep2 = analyse(anim, stick, reference="stance")
    assert rep2.min_clearance > -0.03 and rep2.toe_dip >= 0.0

    helmut = model_from_rwx(read_rwx(sample("helmut.rwx")))
    assert 1.85 < helmut.height_m < 1.95
    assert 0.85 < helmut.pelvis_height() < 0.95
    anim, _ = retarget(clip, RetargetOptions(limbs=["pelvis", "lfhip", "lfknee", "lfankle", "rthip", "rtknee", "rtankle"], scale=1.079))
    before = analyse(anim, helmut)
    after = apply_fix(anim, helmut, "offset")
    assert after.min_clearance == pytest.approx(0.0, abs=1e-6)
    assert after.applied_offset == pytest.approx(-before.min_clearance)
    planted = apply_fix(anim, helmut, "plant")
    assert abs(planted.min_clearance) < 0.01 and planted.max_clearance < 0.03  # stance-foot reference switches feet between keys
