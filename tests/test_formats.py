import math

from limbo import quat as Q
from limbo.aw_names import TAG_TO_CLASSIC, style_name, to_classic
from limbo.rwx import parse_rwx, read_rwx, transform_point
from limbo.seq_binary import binary_to_text, read_binary_seq, text_to_binary, write_binary_seq
from limbo.seq_text import SeqFormatError, format_text_seq, parse_text_seq, validate
from limbo.sl_anim import read_anim, write_anim
from limbo.sl_bvh import bvh_to_clip, read_bvh
from limbo.sl_skeleton import default_skeleton
from sampleutil import sample

import pytest


# --- .anim ---------------------------------------------------------------------

def test_anim_sample_parses():
    clip, info = read_anim(sample("angry_walk.anim").read_bytes())
    assert (info.version, info.sub_version) == (1, 0)
    assert info.num_joints == 54
    assert abs(clip.duration - 1.4) < 1e-6
    assert clip.loop
    pelvis = clip.tracks["mPelvis"]
    assert len(pelvis.rot) == 43 and len(pelvis.pos) == 43
    zs = [p[2] for _, p in pelvis.pos]
    assert -0.17 < min(zs) < -0.15 and max(zs) < 0.0
    assert all(len(t.pos) == 0 for n, t in clip.tracks.items() if n != "mPelvis")


def test_anim_roundtrip_is_stable():
    data = sample("angry_walk.anim").read_bytes()
    clip, _ = read_anim(data)
    out = write_anim(clip)
    assert len(out) == len(data)
    clip2, _ = read_anim(out)
    for name, tr in clip.tracks.items():
        tr2 = clip2.tracks[name]
        for (t, q), (t2, q2) in zip(tr.rot, tr2.rot):
            assert abs(t - t2) < 1e-6
            assert Q.angle_between(q, q2) < 1e-4
        for (t, p), (t2, p2) in zip(tr.pos, tr2.pos):
            assert Q.vlen(Q.vsub(p, p2)) < 1e-4
    # second pass must be byte-identical (quantization is idempotent)
    assert write_anim(clip2) == out


# --- BVH vs .anim cross-check (the .anim was uploaded from this very BVH) -------

def test_bvh_matches_anim_from_uploader():
    bvh = read_bvh(sample("angry_walk.bvh"))
    assert bvh.root.name == "mPelvis"
    assert abs(bvh.root.offset[1] * 0.0254 - 1.067) < 0.002  # default SL hip height, inches
    clip_b, unmapped = bvh_to_clip(bvh, default_skeleton())
    clip_a, _ = read_anim(sample("angry_walk.anim").read_bytes())
    assert abs(clip_b.duration - clip_a.duration) < 1e-3
    worst = 0.0
    compared = 0
    for name, tr_a in clip_a.tracks.items():
        tr_b = clip_b.tracks.get(name)
        if tr_b is None or not tr_a.has_motion():
            continue
        for t, qa in tr_a.rot:
            qb = tr_b.rot_at(t)
            worst = max(worst, math.degrees(Q.angle_between(qa, qb)))
            compared += 1
    assert compared > 1000
    assert worst < 0.5, f"rotations differ by up to {worst:.2f} degrees"
    pa = clip_a.tracks["mPelvis"]
    pb = clip_b.tracks["mPelvis"]
    worst_pos = max(Q.vlen(Q.vsub(p, pb.pos_at(t))) for t, p in pa.pos)
    assert worst_pos < 0.002, f"pelvis positions differ by up to {worst_pos:.4f} m"


# --- text .seq -----------------------------------------------------------------

XELAGOT_EXAMPLE = """AWSQ Version=1 Limbs=2 Duration=4633
pelvis frames=4
0 0.000000 0.000000 1.000000 0.0000 0.0153 0.0000 -0.0043
1700 0.000000 0.000000 1.000000 0.0000 0.0153 0.0000 -0.0043
3133 0.005932 0.000000 -0.999982 349.1282 0.0269 -0.0008 -0.0086
4633 0.005932 0.000000 -0.999982 349.1282 0.0269 -0.0008 -0.0086
lfhip frames=4
0 0.036796 -0.028458 -0.998918 353.6962 0.0000 0.0000 0.0000
1700 0.036796 -0.028458 -0.998918 353.6962 0.0000 0.0000 0.0000
3133 -0.226745 0.004188 0.973945 345.7601 0.0000 0.0000 0.0000
4633 -0.226745 0.004188 0.973945 345.7601 0.0000 0.0000 0.0000
"""


def test_text_seq_roundtrip():
    anim = parse_text_seq(XELAGOT_EXAMPLE)
    assert anim.duration_ms == 4633 and len(anim.limbs) == 2
    assert anim.limb("pelvis").keys[2].trans == (0.0269, -0.0008, -0.0086)
    assert validate(anim) == []
    text = format_text_seq(anim)
    assert text.startswith("AWSQ Version=1 Limbs=2 Duration=4633\r\n")
    again = parse_text_seq(text)
    assert again.limb("lfhip").keys[3].angle_deg == pytest.approx(345.7601)


def test_text_seq_with_fewer_keys_than_promised_opens_and_says_so():
    a = parse_text_seq("AWSQ Version=1 Limbs=1 Duration=100\npelvis frames=3\n0 0 0 1 0 0 0 0\n100 0 0 1 0 0 0 0\n")
    assert len(a.limb("pelvis").keys) == 2 and "2 of 3 keys" in a.warnings[0]
    with pytest.raises(SeqFormatError):
        parse_text_seq("AWSQ Version=1 Limbs=1 Duration=100\n")


# --- binary .seq ---------------------------------------------------------------

def test_binary_seq_roundtrip_via_text():
    anim = parse_text_seq(XELAGOT_EXAMPLE)
    b = text_to_binary(anim)
    data = write_binary_seq(b)
    assert data[:4] == b"\x7f\x7f\x7f\x7a"
    b2 = read_binary_seq(data)
    assert b2.total_frames == b.total_frames and len(b2.joints) == 2
    assert [j.name for j in b2.joints] == ["pelvis", "lfhip"]
    back = binary_to_text(b2)
    assert abs(back.duration_ms - 4633) <= 34  # 30 fps rounding
    k = back.limb("lfhip").keys[-1]
    q_orig = Q.from_axis_angle(anim.limb("lfhip").keys[-1].axis, math.radians(345.7601))
    q_back = Q.from_axis_angle(k.axis, math.radians(k.angle_deg))
    assert Q.angle_between(q_orig, q_back) < 1e-5
    loc = b2.location_keys()
    assert loc[0][1] == pytest.approx((0.0153, 0.0, 0.0043), abs=1e-6)   # binary files are left-handed: z mirrored
    assert back.limb("pelvis").keys[0].trans == pytest.approx((0.0153, 0.0, -0.0043), abs=1e-6)


# --- RWX -------------------------------------------------------------------------

def test_helmut_rwx():
    model = read_rwx(sample("helmut.rwx"))
    tags = model.tagged()
    assert set(tags) == {1, 2, 3, 4, 6, 7, 8, 11, 12, 13, 15, 16, 17, 19, 20, 21}
    assert 1.85 < model.height_m() < 1.95
    assert model.vertex_count() == 417 and model.face_count() == 465
    assert not model.unknown_commands
    # file frame: left shoulder at +X, feet extend forward along +Z
    def centre(tag):
        c = tags[tag]
        wm = c.world_matrix()
        pts = [transform_point(wm, v) for v in c.vertices]
        return tuple(sum(p[i] for p in pts) / len(pts) for i in range(3))
    assert centre(11)[0] > 0.01 > -0.01 > centre(6)[0]
    ankle = tags[21]
    wm = ankle.world_matrix()
    zmax = max(transform_point(wm, v)[2] for v in ankle.vertices)
    assert zmax > 0.015


def test_rwx_transform_commands():
    text = """modelbegin
clumpbegin
translate 0 1 0
vertex 1 0 0
vertex 0 0 0
vertex 0 0 1
triangle 1 2 3
tag 4
clumpend
modelend
"""
    m = parse_rwx(text)
    c = m.tagged()[4]
    assert c.vertices[0] == pytest.approx((1, 1, 0))


# --- names -----------------------------------------------------------------------

def test_name_styles():
    assert style_name("lfshoulder", "cav") == "aw_shoulderl"
    assert style_name("rthip", "dx") == "aw_hip_r"
    assert style_name("pelvis", "aw_classic") == "aw_pelvis"
    assert style_name("lf1finger2", "cav") == "aw_1finger2l"
    for spelling in ("lfshoulder", "aw_lfshoulder", "aw_shoulderl", "aw_shoulder_l", "LfShoulder", "11"):
        assert to_classic(spelling) == "lfshoulder", spelling
    assert to_classic("aw_lipdownl") == "lfliplower"
    assert to_classic("aw_obj") == "obj1"
    assert to_classic("blendweights") is None
    for tag, name in TAG_TO_CLASSIC.items():
        assert to_classic(style_name(name, "cav")) == name, name
        assert to_classic(style_name(name, "dx")) == name, name


def _binary(joints, move):
    import struct
    from limbo.seq_binary import BinBlock, BinJoint, BinSeq
    seq = BinSeq(total_frames=11, model_name="m", root_name="pelvis", joints=[BinJoint(n, k) for n, k in joints])
    for axis in range(3):
        seq.blocks.append(BinBlock(4, [(f, struct.pack(">f", v[axis])) for f, v in move]))
    return read_binary_seq(write_binary_seq(seq))


def test_binary_root_movement_has_its_own_keys():
    # a rotation key without a movement key stays on the path, a movement key without a rotation key is kept
    still = (1.0, 0.0, 0.0, 0.0)
    a = binary_to_text(_binary([("pelvis", [(1, still), (6, still), (11, still)])],
                               [(1, (0, 1, 0)), (3, (0, 2, 0)), (11, (0, 10, 0))]))
    keys = {round(k.t_ms * 30 / 1000) + 1: k.trans[1] for k in a.limb("pelvis").keys}
    assert keys == pytest.approx({1: 1, 3: 2, 6: 5, 11: 10})


def test_binary_movement_without_a_root_joint_is_kept():
    a = binary_to_text(_binary([("back", [(1, (1.0, 0.0, 0.0, 0.0))])], [(1, (0, 0, 0)), (11, (0, 0, 3))]))
    assert [k.trans[2] for k in a.limb("pelvis").keys] == pytest.approx([0, -3])   # z mirrored
    assert all(k.trans == (0.0, 0.0, 0.0) for k in a.limb("back").keys)


def test_names_the_original_program_knows():
    from limbo.aw_names import client_knows
    for style in ("classic", "aw_classic", "cav", "dx"):
        for limb in ("pelvis", "obj1", "obj2", "rtshoulder", "lf2finger2", "lfbrow"):
            assert client_knows(style_name(limb, style)), (limb, style)
            assert to_classic(style_name(limb, style)) == limb
    assert not any(client_knows(n) for n in ("obj1", "lf2finger3", "spine0", "spine2", "hips", "root", "11"))
