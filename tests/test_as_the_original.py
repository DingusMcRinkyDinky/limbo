"""Files read the way the original Active Worlds program reads them. Every expected value here is what
its own code gave for the same file."""
import math

import pytest

from limbo.rwx import RwxError, parse_rwx, texture_name, transform_point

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
