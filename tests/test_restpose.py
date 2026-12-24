import math

import pytest

from limbo import quat as Q
from limbo.clip import Clip
from limbo.retarget import RetargetOptions, limb_parents, rest_pose_from_avatar, retarget, sl_to_aw_quat
from limbo.rwx import parse_rwx, read_rwx
from sampleutil import sample

# A tiny avatar: pelvis -> back -> lfshoulder -> lfelbow -> lfwrist, arm hanging straight down.
ARMS_DOWN = """modelbegin
clumpbegin
tag 1
vertex 0 0 0
vertex 0.01 0 0
vertex 0 0.01 0
triangle 1 2 3
transformbegin
transform 1 0 0 0 0 1 0 0 0 0 1 0 0 0.02 0 1
clumpbegin
tag 2
vertex 0 0 0
vertex 0.01 0 0
vertex 0 0.01 0
triangle 1 2 3
transformbegin
transform 1 0 0 0 0 1 0 0 0 0 1 0 0.02 0.04 0 1
clumpbegin
tag 11
vertex 0 0 0
vertex 0 -0.03 0
vertex 0.005 0 0
triangle 1 2 3
transformbegin
transform 1 0 0 0 0 1 0 0 0 0 1 0 0 -0.03 0 1
clumpbegin
tag 12
vertex 0 0 0
vertex 0 -0.025 0
vertex 0.005 0 0
triangle 1 2 3
transformbegin
transform 1 0 0 0 0 1 0 0 0 0 1 0 0 -0.025 0 1
clumpbegin
tag 13
vertex 0 0 0
vertex 0 -0.01 0
vertex 0.005 0 0
triangle 1 2 3
clumpend
transformend
clumpend
transformend
clumpend
transformend
clumpend
transformend
clumpend
modelend
"""
LIMBS = ["pelvis", "back", "lfshoulder", "lfelbow", "lfwrist"]


def _limb_quat(anim, name):
    k = anim.limb(name).keys[0]
    return Q.from_axis_angle(k.axis, math.radians(k.angle_deg))


def test_rest_pose_rotations_for_arms_down_avatar():
    av = parse_rwx(ARMS_DOWN)
    assert limb_parents(LIMBS, av) == {"pelvis": None, "back": "pelvis", "lfshoulder": "back", "lfelbow": "lfshoulder", "lfwrist": "lfelbow"}
    rest = rest_pose_from_avatar(av, LIMBS)
    # spine points up in both -> no compensation; arm: avatar down (-Y), SL left (+X) -> 90 deg about forward (Z)
    assert math.degrees(Q.to_axis_angle(rest.rotation["back"])[1]) < 1.0
    axis, ang = Q.to_axis_angle(rest.rotation["lfshoulder"])
    assert math.degrees(ang) == pytest.approx(90, abs=0.5)
    assert abs(axis[2]) > 0.999
    assert Q.angle_between(rest.rotation["lfelbow"], rest.rotation["lfshoulder"]) < 1e-6
    assert Q.angle_between(rest.rotation["lfwrist"], rest.rotation["lfelbow"]) < 1e-6  # leaf inherits


def test_arm_hanging_in_sl_is_identity_on_arms_down_avatar():
    av = parse_rwx(ARMS_DOWN)
    rest = rest_pose_from_avatar(av, LIMBS)
    # In SL the left arm rests along +Y (left). Hanging down = rotate -90 deg about +X (forward).
    q_hang = Q.from_axis_angle((1, 0, 0), math.radians(-90))
    assert Q.rotate(q_hang, (0, 1, 0)) == pytest.approx((0, 0, -1), abs=1e-9)
    clip = Clip(name="t", duration=1.0)
    for j in ("mPelvis", "mTorso", "mChest", "mCollarLeft", "mElbowLeft", "mWristLeft"):
        clip.track(j).rot = [(0.0, Q.IDENTITY), (1.0, Q.IDENTITY)]
    clip.track("mShoulderLeft").rot = [(0.0, q_hang), (1.0, q_hang)]
    anim, _ = retarget(clip, RetargetOptions(limbs=LIMBS, rest=rest))
    # the avatar's arm already hangs: shoulder, elbow and wrist should stay (near) identity
    for limb in ("lfshoulder", "lfelbow", "lfwrist"):
        assert math.degrees(Q.to_axis_angle(_limb_quat(anim, limb))[1]) < 0.5, limb
    # without compensation the shoulder would get the full 90 degrees
    anim2, _ = retarget(clip, RetargetOptions(limbs=LIMBS, rest=None))
    assert math.degrees(Q.to_axis_angle(_limb_quat(anim2, "lfshoulder"))[1]) == pytest.approx(90, abs=0.01)


def test_elbow_bend_keeps_world_direction():
    """Bend the SL elbow 60 deg (forearm swings forward); the avatar's forearm must end up
    pointing the same way in the world as SL's."""
    av = parse_rwx(ARMS_DOWN)
    rest = rest_pose_from_avatar(av, LIMBS)
    q_hang = Q.from_axis_angle((1, 0, 0), math.radians(-90))
    q_bend = Q.from_axis_angle((0, 1, 0), math.radians(-60))  # about SL +Y (the arm axis at rest... use parent-frame semantics)
    clip = Clip(name="t", duration=1.0)
    for j in ("mPelvis", "mTorso", "mChest", "mCollarLeft", "mWristLeft"):
        clip.track(j).rot = [(0.0, Q.IDENTITY), (1.0, Q.IDENTITY)]
    clip.track("mShoulderLeft").rot = [(0.0, q_hang), (1.0, q_hang)]
    clip.track("mElbowLeft").rot = [(0.0, q_bend), (1.0, q_bend)]
    anim, _ = retarget(clip, RetargetOptions(limbs=LIMBS, rest=rest))
    # SL world direction of the forearm (AW axes): W = q_hang * q_bend applied to the SL rest forearm (+Y_sl)
    w_sl = Q.mul(q_hang, q_bend)
    from limbo.retarget import sl_to_aw_vec, seq_to_file_vec, seq_to_file_quat
    d_sl = seq_to_file_vec(Q.rotate(sl_to_aw_quat(w_sl), sl_to_aw_vec((0, 1, 0))))   # SL forearm direction, file frame
    # avatar (file frame): W = q_sh * q_el (sequence frame -> file frame) applied to its rest forearm direction (-Y)
    w_aw = seq_to_file_quat(Q.mul(_limb_quat(anim, "lfshoulder"), _limb_quat(anim, "lfelbow")))
    d_aw = Q.rotate(w_aw, (0, -1, 0))
    assert d_aw == pytest.approx(d_sl, abs=1e-6)


def test_helmut_rest_pose_is_sane():
    av = read_rwx(sample("helmut.rwx"))
    limbs = ["pelvis", "back", "neck", "head", "lfshoulder", "lfelbow", "lfwrist", "rtshoulder", "rtelbow", "rtwrist",
             "lfhip", "lfknee", "lfankle", "rthip", "rtknee", "rtankle"]
    rest = rest_pose_from_avatar(av, limbs)
    deg = {l: math.degrees(Q.to_axis_angle(q)[1]) for l, q in rest.rotation.items()}
    assert deg["pelvis"] < 5 and deg["back"] < 5 and deg["neck"] < 5
    assert 60 < deg["lfshoulder"] < 95 and 60 < deg["rtshoulder"] < 95
    assert 80 < deg["lfelbow"] < 100
    assert deg["lfhip"] < 15 and deg["lfknee"] < 10


def test_each_prototype_instance_numbers_its_own_vertices():
    # two prototypes in one clump, as the megapath's pines have: the second one's faces are its own
    m = parse_rwx("""modelbegin
protobegin low
vertex 0 0 0
vertex 1 0 0
vertex 0 1 0
triangle 1 2 3
protoend
protobegin high
vertex 0 5 0
vertex 1 5 0
vertex 0 6 0
triangle 1 2 3
protoend
clumpbegin
protoinstance low
protoinstance high
clumpend
modelend
""")
    clump = next(c for c in m.clumps() if c.faces)
    assert clump.faces == [[0, 1, 2], [3, 4, 5]]
    assert [clump.vertices[k][1] for k in clump.faces[1]] == [5, 5, 6]


def test_a_face_with_a_missing_vertex_is_skipped_and_the_model_still_loads():
    # as the original program does
    m = parse_rwx("""modelbegin
clumpbegin
vertex 0 0 0
vertex 1 0 0
vertex 0 1 0
triangle 1 2 4
triangle 0 1 2
triangle 1 2 3
clumpend
modelend
""")
    clump = next(c for c in m.clumps() if c.faces)
    assert clump.faces == [[0, 1, 2]]
    assert m.skipped_faces == 2


def test_the_ext_commands_read_like_the_plain_ones():
    # VertexExt, QuadExt and so on: some 230 models on the megapath are written that way
    m = parse_rwx("""ModelBegin
ClumpBegin
TextureExt brick1
VertexExt 0 0 0 UV 0 1
VertexExt 1 0 0 UV 1 1
VertexExt 1 1 0 UV 1 0
VertexExt 0 1 0 UV 0 0
QuadExt 1 2 3 4
TriangleExt 1 2 3
PolygonExt 4 1 2 3 4
ClumpEnd
ModelEnd
""")
    clump = next(c for c in m.clumps() if c.faces)
    assert clump.faces == [[0, 1, 2, 3], [0, 1, 2], [0, 1, 2, 3]]
    assert clump.uvs[2] == (1.0, 0.0) and clump.face_textures[0] == "brick1"
    assert not m.skipped_faces and not m.unknown_commands
