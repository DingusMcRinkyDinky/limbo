import math

from limbo import quat as Q
from limbo.retarget import RetargetOptions, rest_pose_from_avatar, retarget, retarget_reverse
from limbo.rwx import read_rwx
from limbo.sl_anim import read_anim, write_anim
from limbo.sl_bvh import bvh_to_clip, parse_bvh, write_bvh
from sampleutil import sample

HELMUT_LIMBS = ["pelvis", "back", "neck", "head", "lfshoulder", "lfelbow", "lfwrist", "rtshoulder", "rtelbow", "rtwrist",
                "lfhip", "lfknee", "lfankle", "rthip", "rtknee", "rtankle"]


def _max_rot_diff(clip_a, clip_b, joints):
    worst = 0.0
    for j in joints:
        ta, tb = clip_a.tracks[j], clip_b.tracks[j]
        for t, q in ta.rot:
            worst = max(worst, math.degrees(Q.angle_between(q, tb.rot_at(t))))
    return worst


def test_reverse_undoes_forward_with_rest_and_scale():
    """Without the carried-along joints: folded joints come back merged into their limb."""
    clip, _ = read_anim(sample("angry_walk.anim").read_bytes())
    av = read_rwx(sample("helmut.rwx"))
    rest = rest_pose_from_avatar(av, HELMUT_LIMBS)
    anim, _ = retarget(clip, RetargetOptions(limbs=HELMUT_LIMBS, rest=rest, scale=0.845, neutral_first=False, keep_extra=False))
    back, rep = retarget_reverse(anim, HELMUT_LIMBS, rest=rest, scale=0.845)
    # unfolded joints: the shoulder carries collar+shoulder, so compare the chain products
    for side in ("Left", "Right"):
        for t, q in clip.tracks[f"mShoulder{side}"].rot:
            orig = Q.mul(clip.tracks[f"mCollar{side}"].rot_at(t), q)
            assert math.degrees(Q.angle_between(orig, back.tracks[f"mShoulder{side}"].rot_at(t))) < 0.1  # ms rounding of key times
        assert f"mCollar{side}" not in back.tracks or not back.tracks[f"mCollar{side}"].rot
    for t, q in clip.tracks["mTorso"].rot:
        orig = Q.mul(q, clip.tracks["mChest"].rot_at(t))
        assert math.degrees(Q.angle_between(orig, back.tracks["mTorso"].rot_at(t))) < 0.1
    # unfolded joints come back exactly
    assert _max_rot_diff(clip, back, ["mPelvis", "mNeck", "mHead", "mHipLeft", "mKneeLeft", "mAnkleLeft", "mElbowRight", "mWristRight"]) < 0.1
    for t, p in clip.tracks["mPelvis"].pos:
        assert Q.vlen(Q.vsub(p, back.tracks["mPelvis"].pos_at(t))) < 1e-3  # ms rounding of key times
    assert rep.folded == {"back": ["mChest"], "lfshoulder": ["mCollarLeft"], "rtshoulder": ["mCollarRight"]}
    # and it serialises as a valid .anim
    data = write_anim(back)
    again, info = read_anim(data)
    assert info.num_joints == len(back.tracks) and abs(again.duration - 1.4) < 1e-6


def test_bvh_writer_roundtrips_through_uploader_rules():
    clip, _ = read_anim(sample("angry_walk.anim").read_bytes())
    text = write_bvh(clip, fps=30.0)
    bvh = parse_bvh(text)
    assert bvh.root.name == "mPelvis" and bvh.root.channels[:3] == ["Xposition", "Yposition", "Zposition"]
    assert abs(bvh.root.offset[1] * 0.0254 - 1.067) < 1e-3
    assert all(v == 0.0 for v in bvh.frames[0][3:])  # reference pose
    back, unmapped = bvh_to_clip(bvh)
    assert not unmapped
    assert abs(back.duration - clip.duration) < 1e-4
    joints = [n for n, tr in clip.tracks.items() if tr.has_motion() and n in back.tracks and not n.startswith("mHand")]
    assert len(joints) > 15
    assert _max_rot_diff(clip, back, joints) < 0.05
    for t, p in clip.tracks["mPelvis"].pos:
        assert Q.vlen(Q.vsub(p, back.tracks["mPelvis"].pos_at(t))) < 1e-3


def test_round_trip_is_lossless_with_carried_joints():
    """Default: every moving SL joint survives SL -> AW (Helmut, 16 limbs) -> SL, folded ones unfolded."""
    clip, _ = read_anim(sample("angry_walk.anim").read_bytes())
    av = read_rwx(sample("helmut.rwx"))
    rest = rest_pose_from_avatar(av, HELMUT_LIMBS)
    anim, rep = retarget(clip, RetargetOptions(limbs=HELMUT_LIMBS, rest=rest, scale=0.845, neutral_first=False))
    assert "mChest" in rep.extra_joints and "mHandIndex1Left" in rep.extra_joints
    assert len(anim.limbs) == len(HELMUT_LIMBS) + len(rep.extra_joints)
    back, _ = retarget_reverse(anim, HELMUT_LIMBS, rest=rest, scale=0.845)
    moving = [n for n, tr in clip.tracks.items() if tr.has_motion() and tr.rot]
    assert set(moving) <= set(back.tracks)
    # exact at the key times as written (the .seq stores whole milliseconds)
    for n in moving:
        for t, q in clip.tracks[n].rot:
            assert math.degrees(Q.angle_between(q, back.tracks[n].rot_at(round(t * 1000) / 1000))) < 1e-3, n
    data = write_anim(back)
    again, info = read_anim(data)
    assert info.num_joints == len(back.tracks)


def test_aw_only_limbs_go_into_second_life_files():
    from limbo.seq_text import SeqAnimation, SeqKey, SeqLimb
    from limbo.sl_bvh import parse_bvh, write_bvh
    anim = SeqAnimation(duration_ms=1000, limbs=[
        SeqLimb("pelvis", [SeqKey(0, (0, 1, 0), 0.0), SeqKey(1000, (0, 1, 0), 10.0)]),
        SeqLimb("rtan,1", [SeqKey(0, (1, 0, 0), 0.0), SeqKey(1000, (1, 0, 0), 30.0)]),
    ])
    back, rep = retarget_reverse(anim)
    assert "rtan,1" in back.tracks and rep.dropped_joints == ["rtan,1"]
    again, _ = read_anim(write_anim(back))
    assert "rtan,1" in again.tracks
    assert abs(math.degrees(Q.angle_between(again.tracks["rtan,1"].rot_at(1.0), back.tracks["rtan,1"].rot_at(1.0)))) < 0.1
    text = write_bvh(back)
    assert "JOINT rtan,1" in text
    assert "rtan,1" in parse_bvh(text).joints
