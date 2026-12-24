"""Files read the way the original Active Worlds program reads them. Every expected value here is what
its own code gave for the same file."""
import math

import pytest

from limbo.preview import _rwx_json
from limbo.rwx import RwxError, parse_rwx, texture_name, transform_point
from limbo.triangles import triangulate

CORNERS = "vertex 0 0 1\nvertex 1 0 0\nvertex 1 1 0\nvertex 0 1 0\n"
FACE = "triangle 1 2 3\n"


def model(body, before=""):
    return parse_rwx(f"modelbegin\n{before}clumpbegin\n{body}clumpend\nmodelend\n")


def faces(m):
    """(corners in the model's own space, colour) of every face"""
    out = []
    for c in m.clumps():
        w = c.world_matrix()
        for f, color in zip(c.faces, c.face_colors):
            out.append(([tuple(round(x, 4) + 0.0 for x in transform_point(w, c.vertices[k])) for k in f], color))
    return out


# --- RWX: numbers and lines ---------------------------------------------------------

@pytest.mark.parametrize("text, value", [
    ("0-.007", 0), ("1.2.3", 1.2), ("4.5-6", 4.5), ("3-", 3), ("-.5", -0.5), ("+2", 2), ("5.", 5), ("1e1", 10),
    ("1E-1", 0.1), ("2e+1", 20), ("-", 0), (".", 0),
])
def test_what_is_glued_to_a_number_is_swallowed(text, value):
    m = model(f"vertex {text} 3 1\n{CORNERS}triangle 1 2 3\n")
    assert faces(m)[0][0][0] == pytest.approx((value, 3, 1))


@pytest.mark.parametrize("text", ["1d2", "1.5f", "1,5", "0x10", "1e-3x", "a"])
def test_a_vertex_that_cannot_be_read_refuses_the_model(text):
    with pytest.raises(RwxError, match="line 3"):
        model(f"vertex {text} 0 0\n")


def test_hash_bang_is_read_and_other_comments_are_not():
    assert len(faces(model(CORNERS + "#!" + FACE + "#" + FACE + "triangle 1 2 4 # and so on\n"))) == 2


def test_wrong_lines_are_passed_over():
    m = model(CORNERS + "color 1 .5 0\ncolor x\ntag 4\ntag x\nrotate 1 0 0\ntriangle 1 2 3 foo\npolygon 4 1 2 3\n"
              + "triangle 1 2 4 tag 7\n")
    assert faces(m) == [([(0, 0, 1), (1, 0, 0), (0, 1, 0)], (1, 0.5, 0))]
    assert m.tagged()[4].faces and len(m.ignored_lines) == 5
    assert m.ignored_lines[0] == (8, "color: bad numbers")


def test_only_the_first_clump_counts_and_nothing_after_modelend():
    one = "clumpbegin\n" + CORNERS + FACE + "clumpend\n"
    assert len(faces(parse_rwx(one + one))) == 1
    assert len(faces(parse_rwx(one + "clumpend\n" + "modelend\nvertex x\n"))) == 1
    with pytest.raises(RwxError, match="no clump"):
        parse_rwx("modelbegin\nmodelend\n")


# --- RWX: colours, transforms and prototypes ----------------------------------------

def test_the_start_colour_is_black_and_a_share_wraps():
    m = model(CORNERS + FACE + "color 2 -.1 1\n" + FACE)
    assert [c for _, c in faces(m)] == [(0, 0, 0), pytest.approx((254 / 255, 231 / 255, 1))]


def test_materialbegin_keeps_the_colour_for_materialend():
    m = model(CORNERS + "color 1 0 0\nmaterialbegin\ncolor 0 1 0\n" + FACE + "materialend\n" + FACE)
    assert [c for _, c in faces(m)] == [(0, 1, 0), (1, 0, 0)]


def test_a_prototype_keeps_its_own_colour_and_does_not_leave_it_behind():
    proto = "protobegin a\n" + CORNERS + "color 1 0 0\n" + FACE + "protoend\n"
    m = model("color 0 1 0\nprotoinstance a\nprotoinstancegeometry a\n" + CORNERS + FACE, before=proto)
    assert [c for _, c in faces(m)] == [(1, 0, 0), (0, 1, 0), (0, 1, 0)]
    m = model("color 0 1 0\nprotoinstance a\n", before=proto.replace("color 1 0 0\n", ""))
    assert [c for _, c in faces(m)] == [(0, 0, 0)]


def test_vertices_after_a_prototype_instance_go_on_from_the_clumps_own():
    m = model("vertex 5 0 0\nprotoinstance a\nvertex 6 0 0\nvertex 7 0 0\n" + FACE,
              before="protobegin a\n" + CORNERS + "protoend\n")
    assert faces(m)[0][0] == [(5, 0, 0), (6, 0, 0), (7, 0, 0)]


def test_joint_transforms_move_the_corners():
    assert faces(model("rotatejoint 0 0 1 90\n" + CORNERS + FACE))[0][0] == [(0, 0, 1), (0, 1, 0), (-1, 1, 0)]
    m = model("transformjoint 1 0 0 0 0 1 0 0 0 0 1 0 5 0 0 1\n" + CORNERS + FACE)
    assert faces(m)[0][0] == [(5, 0, 1), (6, 0, 0), (6, 1, 0)]


def test_a_transform_with_too_few_numbers_and_scale_before_the_first_clump():
    m = model("transform 1 0 0 0 0 1 0 0 0 0 1 0\n" + CORNERS + FACE, before="translate 5 0 0\nscale 2 2 2\n")
    assert faces(m)[0][0] == [(0, 0, 2), (2, 0, 0), (2, 2, 0)]     # outside a clump translate is passed over, scale is not


# --- texture names --------------------------------------------------------------------

@pytest.mark.parametrize("written, name", [
    ("a.jpg", "a"), ("a.b.jpg", "a"), ("a.b.gif", "a"), ("a.b.c.png", "a.b"), ("x.gif.jpg", "x_gif"),
    ("x.jpg.gif", "x"), ("A.GIF", "a_gif"), ("Brick1", "brick1"),
])
def test_texture_names_are_cut_twice(written, name):
    assert texture_name(written) == name
    assert model(CORNERS + f"texture {written}\n" + FACE).clumps()[1].face_textures == [name]


def test_no_texture():
    m = model(CORNERS + "texture a\n" + FACE + "texture b foo\n" + FACE + "texture null.jpg\n" + FACE)
    assert m.clumps()[1].face_textures == ["a", "a", None]


# --- polygons cut into triangles --------------------------------------------------------

def test_a_hollow_polygon_keeps_its_hollow():
    # an L: cut as a fan from the first corner it would cover the corner that is not there
    ell = [(2, 0, 0), (2, 1, 0), (1, 1, 0), (1, 2, 0), (0, 2, 0), (0, 0, 0)]
    tris = triangulate(ell)
    area = sum(abs((ell[b][0] - ell[a][0]) * (ell[c][1] - ell[a][1]) - (ell[b][1] - ell[a][1]) * (ell[c][0] - ell[a][0])) / 2 for a, b, c in tris)
    assert len(tris) == 4 and area == pytest.approx(3, abs=1e-3)


def test_a_bent_square_folds_along_the_originals_diagonal():
    assert triangulate([(0, 0, 1), (1, 0, 0), (1, 1, 0), (0, 1, 0)]) == [(3, 0, 1), (3, 1, 2)]


def test_corners_in_a_line_give_fewer_triangles_and_each_its_colour():
    line = "".join(f"vertex {x} 0 5\n" for x in range(4))
    m = model(line + "color 1 0 0\npolygon 4 1 2 3 4\n" + CORNERS + "color 0 1 0\nquad 5 6 7 8\n")
    c = _rwx_json(m)["clumps"][1]
    assert c["indices"] == [3, 1, 2, 7, 4, 5, 7, 5, 6]
    assert c["colors"] == [1, 0, 0] + [0, 1, 0] * 2


def test_a_face_with_a_picture_and_no_colour_is_not_drawn_black():
    m = model(CORNERS + FACE + "texture brick\n" + FACE)
    assert _rwx_json(m)["clumps"][1]["colors"] == [0, 0, 0, 1, 1, 1]


# --- .seq ------------------------------------------------------------------------------

def text(joints, head="AWSQ Version=1 Limbs={n} Duration=1000"):
    out = [head.format(n=len(joints))]
    for name, times in joints:
        out.append(f"{name} frames={len(times)}")
        out += [f"{t} 0 0 1 {10 * i} 0 {i} 0" for i, t in enumerate(times)]
    return "\n".join(out) + "\n"


def times(anim, name="pelvis"):
    return [k.t_ms for k in anim.limb(name).keys]


@pytest.mark.parametrize("written, played", [
    ([0, 300, 600], [0, 300, 1000]), ([0, 300, 600, 700], [0, 300, 600, 1000]), ([0, 500, 5000], [0, 500, 1000]),
    ([200, 500, 1000], [0, 500, 1000]), ([0, 500], [0, 1000]),
])
def test_the_first_key_begins_and_the_last_one_ends_the_sequence(written, played):
    from limbo.seq_text import parse_text_seq
    assert times(parse_text_seq(text([("pelvis", written)]))) == played


def binary(joints, blocks=(), frames=31, promised=None):
    import struct
    s = lambda t: struct.pack(">H", len(t) + 1) + t.encode() + b"\0"
    out = struct.pack(">IHI", 0x7F7F7F7A, frames, promised or len(joints)) + s("m") + s("pelvis")
    for name, keys in joints:
        out += s(name) + struct.pack(">II", 16, len(keys))
        out += b"".join(struct.pack(">Iffff", f, math.cos(a / 2), 0, 0, math.sin(a / 2)) for f, a in keys)
    out += struct.pack(">I", len(blocks))
    for b in blocks:
        out += struct.pack(">II", 4, len(b)) + b"".join(struct.pack(">If", *k) for k in b)
    return out


def read_binary(data):
    from limbo.seq_binary import binary_to_text, read_binary_seq
    return binary_to_text(read_binary_seq(data))


def test_the_last_key_of_a_binary_sequence_ends_it_too():
    a = read_binary(binary([("back", [(1, 0), (11, 1)]), ("neck", [(4, 1)])], [[(1, 0), (21, 9)]] * 3))
    assert times(a, "back") == [0, 1000]
    assert [(k.t_ms, k.trans[1]) for k in a.limb("pelvis").keys] == [(0, 0), (1000, 9)]
    assert a.limb("neck").keys == []                       # one key alone does nothing


def test_binary_movement_is_paired_by_order():
    x, y = [(1, 1), (16, 2), (31, 3)], [(1, 10), (31, 30)]
    a = read_binary(binary([("back", [(1, 0), (31, 1)])], [x, y, x]))
    assert [k.trans for k in a.limb("pelvis").keys] == [(1, 10, -1), (2, 30, -2), (3, 0, -3)] and not a.warnings
    x, y = [(1, 0), (31, 0)], [(1, 0), (6, 1), (11, 0), (16, 1), (31, 0)]
    a = read_binary(binary([("back", [(1, 0), (31, 1)])], [x, y, x]))
    assert "mixes up" in a.warnings[0]


def test_a_cut_binary_sequence_plays_what_is_whole():
    data = binary([("back", [(1, 0), (31, 1)]), ("neck", [(1, 0), (31, 1)])])
    a = read_binary(data[:-30])
    assert [lb.name for lb in a.limbs] == ["back"] and "cut short" in a.warnings[0]
    assert not any("refuses" in w for w in a.warnings)     # one of two is half
    a = read_binary(binary([("back", [(1, 0), (31, 1)])], promised=4)[:-4])
    assert any("refuses" in w for w in a.warnings)


@pytest.mark.parametrize("promised, there, plays", [(3, 1, True), (7, 3, True), (4, 1, False), (2, 1, True)])
def test_half_the_joints_rounded_down_are_enough(promised, there, plays):
    from limbo.seq_text import parse_text_seq
    names = ["pelvis", "back", "neck"][:there]
    a = parse_text_seq(text([(n, [0, 1000]) for n in names], f"AWSQ Version=1 Limbs={promised} Duration=1000"))
    assert len(a.limbs) == there and (not a.warnings) == plays


@pytest.mark.parametrize("version, plays", [(1, True), (7, True), (128, True), (8, False), (127, False), (256, False)])
def test_a_version_number_that_is_taken_for_directx_is_told(version, plays):
    from limbo.seq_text import parse_text_seq
    a = parse_text_seq(text([("pelvis", [0, 1000])], f"AWSQ Version={version} Limbs=1 Duration=1000"))
    assert (not a.warnings) == plays


def test_a_joint_with_too_few_keys_takes_the_next_ones():
    from limbo.seq_text import parse_text_seq
    a = parse_text_seq(text([("pelvis", [0, 300]), ("back", [0, 500, 900])]).replace("pelvis frames=2", "pelvis frames=4"))
    assert [lb.name for lb in a.limbs] == ["pelvis"]
    assert [k.angle_deg for k in a.limb("pelvis").keys] == [0, 10, 0, 10]
    a = parse_text_seq(text([("pelvis", [0, 300, 600])]).replace("frames=3", "frames=4"))   # and at the end of the file
    assert times(a) == [0, 300, 1000] and "3 of 4 keys" in a.warnings[0]


def test_the_same_joint_twice_overwrites_only_as_many_keys_as_it_has():
    from limbo.seq_text import parse_text_seq
    a = parse_text_seq(text([("lfhip", [0, 400, 1000]), ("aw_hipl", [0, 700])]).replace("700 0 0 1 10", "700 0 0 1 50"))
    assert len(a.limbs) == 1
    assert [(k.t_ms, k.angle_deg) for k in a.limbs[0].keys] == [(0, 0), (700, 50), (1000, 20)]


def test_which_lines_are_keys():
    from limbo.seq_text import parse_text_seq
    rows = ["0 0 0 1 0 0 0 0", ".5 0 0 1 9 0 0 0", "-1 0 0 1 9 0 0 0", " 7 0 0 1 9 0 0 0", "300 0 0 1 9", "400,0,0,1,20,0,0,0",
            "500 1 1 1 80 0 0 0", "1000 0 0 1 0 0 0 0"]
    a = parse_text_seq("AWSQ Version=1 Limbs=1 Duration=1000\npelvis frames=4\n" + "\n".join(rows))
    assert [(k.t_ms, k.angle_deg) for k in a.limbs[0].keys] == [(0, 0), (400, 20), (500, 0), (1000, 0)]


def dx(joints, ticks="AnimTicksPerSecond {\n30;\n}\n"):
    out = f"xof 0303txt 0032\n{ticks}AnimationSet {{\n"
    for name, blocks in joints:
        out += f"Animation {{\n{{ {name} }}\n"
        for kind, keys in blocks:
            rows = [f"{t};{len(v)};{','.join(map(str, v))};;" for t, v in keys]
            out += f"AnimationKey {{\n{kind};\n{len(rows)};\n" + ",\n".join(rows) + ";\n}\n"
        out += "}\n"
    return (out + "}\n").encode()


REST, TURN = (1, 0, 0, 0), (0.7, 0.1, 0.2, 0.3)


def test_directx_ticks():
    from limbo.seq_dx import read_dx_seq
    j = [("pelvis", [(0, [(0, REST), (15, TURN), (30, REST)])])]
    one = lambda ticks: (lambda a: (a.duration_ms, times(a)))(read_dx_seq(dx(j, ticks))[0])
    assert one("") == (1000, [0, 500, 1000])                                      # nothing said: 30
    assert one("AnimTicksPerSecond {\n60;\n}\n") == (500, [0, 250, 500])
    assert one("AnimTicksPerSecond {\n1;\n}\n") == (15000, [0, 7500, 15000])      # 2 at least
    assert one("AnimTicksPerSecond { 60; }\n") == (15000, [0, 7500, 15000])       # on one line it is not seen
    assert one("AnimTicksPerSecond {\n4800;\n}\n") == (15000, [0, 75, 15000])     # 200 at most, and then 2 for the length


def test_directx_keys_are_paired_by_order_and_positions_count_from_the_first():
    from limbo.seq_dx import read_dx_seq
    rot = (0, [(0, REST), (15, TURN), (30, REST)])
    pos = (2, [(0, (1, 2, 3)), (15, (2, 4, 6)), (30, (3, 6, 9))])
    a, _ = read_dx_seq(dx([("pelvis", [rot, pos]), ("armature_back", [rot, pos])]))
    assert [k.trans for k in a.limb("pelvis").keys] == [(1, 2, 3), (2, 4, 6), (3, 6, 9)]
    assert [k.trans for k in a.limb("back").keys] == [(0, 0, 0), (1, 2, 3), (2, 4, 6)]
    a, _ = read_dx_seq(dx([("back", [rot, (2, [(0, (1, 2, 3)), (30, (3, 6, 9))])])]))
    assert [(k.t_ms, k.trans) for k in a.limb("back").keys] == [(0, (0, 0, 0)), (1000, (2, 4, 6)), (1000, (0, 0, 0))]


def test_directx_matrix_keys_turn_the_joint():
    from limbo.seq_dx import read_dx_seq
    still = (1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1)
    turned = (0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 2, 4, 6, 1)
    a, _ = read_dx_seq(dx([("back", [(4, [(0, still), (15, turned), (30, still)])])]))
    k = a.limb("back").keys[1]
    assert k.angle_deg == pytest.approx(90) and k.axis == pytest.approx((0, 0, 1)) and k.trans == (1, 2, 3)


def test_directx_files_the_original_passes_over_open_and_say_so():
    from limbo.seq_dx import read_dx_seq
    good = dx([("pelvis", [(0, [(0, REST), (30, TURN)])])])
    assert read_dx_seq(good)[0].warnings == []
    for bad in (good.replace(b"Animation {", b"Animation{"), good.replace(b"Animation {", b"Animation a {"),
                good.replace(b"xof", b"XOF"), good.replace(b"\n0;\n2;", b"\n5;\n2;")):
        a, _ = read_dx_seq(bad)
        assert len(a.limbs) == 1 and "Active Worlds" in a.warnings[0]


# --- writing .seq files that play in Active Worlds as they do here ----------------------

def clip(*limbs):
    from limbo.seq_text import SeqAnimation, SeqKey, SeqLimb
    return SeqAnimation(duration_ms=1000, limbs=[
        SeqLimb(n, [SeqKey(t, (0, 0, 1), 10.0 * i) for i, t in enumerate(ts)]) for n, ts in limbs])


def written(anim):
    from limbo.seq_binary import binary_to_text, read_binary_seq, text_to_binary, write_binary_seq
    from limbo.seq_dx import format_dx_seq, read_dx_seq
    from limbo.seq_text import format_text_seq, parse_text_seq
    yield parse_text_seq(format_text_seq(anim))
    yield binary_to_text(read_binary_seq(write_binary_seq(text_to_binary(anim))))
    yield read_dx_seq(format_dx_seq(anim).encode())[0]


def test_a_joint_that_is_done_early_is_held_to_the_end():
    for a in written(clip(("pelvis", [0, 300, 600]))):
        assert [(k.t_ms, round(k.angle_deg, 2)) for k in a.limbs[0].keys] == [(0, 0), (300, 10), (600, 20), (1000, 20)]


def test_joints_carried_along_for_second_life_are_not_promised():
    # most of a dance's joints can be of that kind, and Active Worlds refuses a file with too few it knows
    from limbo.seq_dx import format_dx_seq
    from limbo.seq_text import format_text_seq
    a = clip(("pelvis", [0, 1000]), *((f"mHand{i}", [0, 1000]) for i in range(5)), ("back", [0, 1000]))
    assert "Limbs=2 " in format_text_seq(a).split("\r\n")[0]
    dx_text = format_dx_seq(a)
    assert dx_text.count(" Animation {") == 2 and dx_text.count(" Animation carried {") == 5
    for back in written(a):
        assert [lb.name for lb in back.limbs] == [lb.name for lb in a.limbs] and not back.warnings


def test_a_binary_file_holds_99_joints():
    from limbo.seq_binary import text_to_binary
    a = clip(*((f"mFace{i}", [0, 1000]) for i in range(110)), ("pelvis", [0, 1000]))
    joints = text_to_binary(a).joints
    assert len(joints) == 99 and joints[-1].name == "pelvis"


def test_an_axis_of_three_equal_numbers_is_not_written():
    from limbo.seq_text import format_text_seq, parse_text_seq
    a = clip(("back", [0, 1000]))
    for k in a.limbs[0].keys:
        k.axis = (3 ** -0.5,) * 3
    assert parse_text_seq(format_text_seq(a)).limbs[0].keys[1].angle_deg == 10
