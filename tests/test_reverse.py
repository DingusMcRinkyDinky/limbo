import math

from animtool import quat as Q
from animtool.retarget import RetargetOptions, rest_pose_from_avatar, retarget, retarget_reverse
from animtool.rwx import read_rwx
from animtool.sl_anim import read_anim, write_anim
from animtool.sl_bvh import bvh_to_clip, parse_bvh, write_bvh
from conftest import sample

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
    clip, _ = read_anim(sample("angry_walk.anim").read_bytes())
    av = read_rwx(sample("helmut.rwx"))
    rest = rest_pose_from_avatar(av, HELMUT_LIMBS)
    anim, _ = retarget(clip, RetargetOptions(limbs=HELMUT_LIMBS, rest=rest, scale=0.845, neutral_first=False))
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
