import io
import os
import zipfile

import pytest

from limbo import aw_names
from limbo.xmodel import (ModelFormatError, mat_mul, mszip_compress, mszip_decompress, read_assbin, read_model,
                          read_x, write_x_text, x_text_to_binary)
from pathlib import Path

_DATA = Path(__file__).resolve().parent / "data"                          # official files the tests need
# OCM files (DirectX .x avatars and a DirectX .seq, from other makers): the only real-world DirectX files we have,
# kept outside the repo (~/src/limbo-ocm, or the folder in LIMBO_OCM); the tests that need them skip without them
_OCM = Path(os.environ.get("LIMBO_OCM", Path.home() / "src" / "limbo-ocm"))


class _Fixtures:
    """FILES / name: tests/data first, then the OCM folder's avatars (skipped when it is not there)."""
    def __truediv__(self, name):
        for d in (_DATA, _OCM / "avatars"):
            if (d / name).exists():
                return d / name
        pytest.skip(f"{name} is an OCM file, kept outside the repo (LIMBO_OCM)")

    @property
    def ocm(self):
        return _OCM


FILES = _Fixtures()


def _assbin(name):
    z = zipfile.ZipFile(io.BytesIO((FILES / name).read_bytes()))
    return z.read(z.namelist()[0])


def _close_models(a, b, tol=1e-5):
    assert [n.name for n in a.nodes] == [n.name for n in b.nodes]
    for na, nb in zip(a.nodes, b.nodes):
        assert na.parent == nb.parent
        assert max(abs(x - y) for x, y in zip(na.matrix, nb.matrix)) < tol
    assert len(a.meshes) == len(b.meshes)
    for ma, mb in zip(a.meshes, b.meshes):
        assert len(ma.positions) == len(mb.positions)
        assert max(abs(p - q) for pa, pb in zip(ma.positions, mb.positions) for p, q in zip(pa, pb)) < tol
        assert ma.faces == mb.faces
        assert [x.node for x in ma.bones] == [x.node for x in mb.bones]
        for ba, bb in zip(ma.bones, mb.bones):
            assert max(abs(x - y) for x, y in zip(ba.offset, bb.offset)) < tol
            assert [v for v, _ in ba.weights] == [v for v, _ in bb.weights]
            assert max(abs(w1 - w2) for (_, w1), (_, w2) in zip(ba.weights, bb.weights)) < tol


def test_official_assbin_avatar():
    m = read_assbin(_assbin("sile_abby.zip"), "abby")
    assert m.vertex_count() == 6240 and m.face_count() == 6053
    lo, hi = m.bbox()
    assert 1.7 < hi[1] - lo[1] < 1.9                     # metres
    assert hi[0] - lo[0] > 1.6                           # T-pose: arms out sideways
    for limb in ("pelvis", "lfhip", "lfknee", "lfankle", "rtshoulder", "head"):
        assert any(aw_names.to_classic(b) == limb for b in m.bone_names()), limb
    toes = m.world_matrix(m.node_index("aw_lftoes"))
    ankle = m.world_matrix(m.node_index("aw_lfankle"))
    assert toes[11] > ankle[11] + 0.05                   # toes point to +z: the avatar faces +z
    assert m.world_matrix(m.node_index("aw_lfshoulder"))[3] > 0.1    # left arm at +x
    # bind pose consistency: bone world matrix times offset gives the mesh's own matrix
    holders = m.mesh_nodes()
    for mi, mesh in enumerate(m.meshes):
        mg = m.world_matrix(holders[mi])
        for b in mesh.bones:
            prod = mat_mul(m.world_matrix(m.node_index(b.node)), b.offset)
            assert max(abs(x - y) for x, y in zip(prod, mg)) < 1e-5


@pytest.mark.parametrize("variant", ["txt", "bin", "tzip", "bzip"])
def test_directx_formats_roundtrip_official_avatar(variant):
    m = read_assbin(_assbin("sile_abby.zip"), "abby")
    text = write_x_text(m)
    if variant == "txt":
        data = text.encode("latin-1")
    elif variant == "bin":
        data = x_text_to_binary(text)
    elif variant == "tzip":
        body = text.split("\n", 1)[1].encode("latin-1")
        data = b"xof 0303tzip0032" + mszip_compress(body)
    else:
        binary = x_text_to_binary(text)
        data = b"xof 0303bzip0032" + mszip_compress(binary[16:])
    back = read_x(data, "roundtrip")
    assert read_model(data).vertex_count() == m.vertex_count()
    _close_models(m, back, tol=2e-5 if variant in ("txt", "tzip") else 1e-6)


def test_mszip_blocks_use_previous_output_as_dictionary():
    body = (b"Frame aw_pelvis { FrameTransformMatrix { 1,0,0,0,0,1,0,0,0,0,1,0,0,1,0,1;; } }\n" * 3000)
    packed = mszip_compress(body)
    assert len(packed) < len(body) / 20                  # repetitive text compresses well across blocks
    assert mszip_decompress(packed) == body


def test_handwritten_text_x_with_skin_and_mirror():
    text = """xof 0303txt 0032
template Frame { <3d82ab46-62da-11cf-ab39-0020af71e433> [...] }
Material Red { 1.0;0.0;0.0;1.0;; 5.0; 0.0;0.0;0.0;; 0.0;0.0;0.0;; }
Frame Root {
  FrameTransformMatrix { 1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1;; }
  Frame aw_pelvis {
    FrameTransformMatrix { 1,0,0,0, 0,1,0,0, 0,0,1,0, 0,1,0.5,1;; }
  }
  Mesh body {
    3; 0;0;0;, 1;0;0;, 0;1;2;;
    1; 3;0,1,2;;
    MeshMaterialList { 1; 1; 0;; {Red} }
    SkinWeights { "aw_pelvis"; 3; 0,1,2; 1.0,1.0,1.0; 1,0,0,0, 0,1,0,0, 0,0,1,0, 0,-1,-0.5,1;; }
  }
}
"""
    m = read_x(text.encode("latin-1"))
    pelvis = m.nodes[m.node_index("aw_pelvis")]
    assert pelvis.matrix[3] == 0 and pelvis.matrix[7] == 1 and pelvis.matrix[11] == -0.5   # transposed, z mirrored
    mesh = m.meshes[0]
    assert mesh.positions[2] == (0.0, 1.0, -2.0)                  # z mirrored
    assert mesh.faces == [[2, 1, 0]]                              # winding reversed
    assert m.colors[mesh.material] == (1.0, 0.0, 0.0)
    assert mesh.bones[0].node == "aw_pelvis" and mesh.bones[0].offset[11] == 0.5


def test_rejects_other_files():
    with pytest.raises(ModelFormatError):
        read_model(b"not a model at all")


def test_directx_seq_reader_roundtrips_our_writer():
    from limbo.retarget import RetargetOptions, retarget
    from limbo.seq_dx import format_dx_seq, read_dx_seq
    from limbo.seq_text import SeqAnimation, SeqKey, SeqLimb
    import math
    from limbo import quat as Q
    anim = SeqAnimation(duration_ms=1000, limbs=[
        SeqLimb("aw_pelvis", [SeqKey(0, (0, 1, 0), 0.0, (0, 0, 0)), SeqKey(500, (0, 1, 0), 20.0, (0, -0.1, 0.05)), SeqKey(1000, (0, 1, 0), 0.0, (0, 0, 0))]),
        SeqLimb("aw_lfhip", [SeqKey(0, (1, 0, 0), 0.0), SeqKey(1000, (1, 0, 0), -80.0)]),
    ])
    back, info = read_dx_seq(format_dx_seq(anim).encode("latin-1"))
    assert info["ticks_per_second"] == 30 and back.duration_ms == 1000
    hip = back.limb("aw_lfhip").keys[-1]
    q = Q.from_axis_angle(hip.axis, math.radians(hip.angle_deg))
    assert math.degrees(Q.angle_between(q, Q.from_axis_angle((1, 0, 0), math.radians(-80)))) < 1e-3
    pel = [k for k in back.limb("aw_pelvis").keys if k.t_ms == 500][0]
    assert pel.trans == pytest.approx((0, -0.1, 0.05), abs=1e-5)


def test_ocm_directx_sit_reads_as_a_sit():
    """An OCM sit exported from Blender (60 ticks/s, absolute keys): thighs point forward."""
    import math
    from limbo import quat as Q
    from limbo.seq_dx import read_dx_seq
    f = FILES.ocm / "seqs" / "ocm_sit001.zip"
    if not f.exists():
        pytest.skip("ocm_sit001 is an OCM file, kept outside the repo (LIMBO_OCM)")
    z = zipfile.ZipFile(io.BytesIO(f.read_bytes()))
    anim, info = read_dx_seq(z.read(z.namelist()[0]))
    assert info["ticks_per_second"] == 60 and anim.duration_ms > 400_000
    k = anim.limb("aw_lfhip").keys[len(anim.limb("aw_lfhip").keys) // 2]
    thigh = Q.rotate(Q.from_axis_angle(k.axis, math.radians(k.angle_deg)), (0, -1, 0))
    assert thigh[2] > 0.8          # forward (+z), nearly horizontal


@pytest.mark.parametrize("name", ["sile_abby.zip", "ocm_shadowgirl1.zip", "ocm_sile_oblhorse.zip", "ocm_sile_cat.zip"])
def test_every_skinned_avatar_faces_forward_with_left_at_plus_x(name):
    """Official files (Assimp dumps) and DirectX exports from other tools end up the same way round."""
    from limbo.avatar import load_avatar
    p = load_avatar(FILES / name).limb_pivots()
    head = p.get("head") or p.get("neck")
    if abs(head[2] - p["pelvis"][2]) > abs(head[1] - p["pelvis"][1]):      # four legs: head ahead
        assert head[2] > p["pelvis"][2]
    else:                                                                  # two legs: toes ahead of the ankles
        assert p["lftoes"][2] > p["lfankle"][2]
    assert p["lfhip"][0] > 0


def test_exact_bone_name_wins_over_an_alias():
    from limbo import aw_names
    names = ["aw_pelvis", "aw_back", "spine1", "spine2", "aw_back2", "Hips"]
    assert aw_names.assign_limbs(names) == ["pelvis", "back", None, None, "back2", None]


def test_exact_bone_name_wins_in_a_real_file():
    from limbo.avatar import load_avatar
    av = load_avatar(FILES / "ocm_sile_oblhorse.zip")
    assert av.model.nodes[av.limb_nodes()["back2"]].name == "aw_back2"


def test_rwx_prototype_transforms_and_scaled_parts():
    """COBDump3 exports: a Transform inside a prototype is relative to the instance and
    scoped to it, and a part may carry a scale (Scale .1 on the pelvis)."""
    from limbo.rwx import parse_rwx
    from limbo import ground
    text = """ModelBegin
 ProtoBegin box
  Transform 0.1 0 0 0 0 0.1 0 0 0 0 0.1 0 0 0.5 0 1
  Vertex -1 -1 0
  Vertex 1 -1 0
  Vertex 0 1 0
  Triangle 1 2 3
 ProtoEnd box
 ClumpBegin
  Scale .1 .1 .1
  ClumpBegin
   Tag 1
   ProtoInstance box
   TransformBegin
    Translate 0 -1 0
    ClumpBegin
     Translate 0 1 0
     Tag 2
     ProtoInstance box
    ClumpEnd
   TransformEnd
  ClumpEnd
 ClumpEnd
ModelEnd
"""
    m = parse_rwx(text)
    pelvis = [c for c in m.root.iter_all() if c.tag == 1][0]
    hip = [c for c in m.root.iter_all() if c.tag == 2][0]
    assert abs(hip.matrix[13] - (-1.0)) < 1e-9          # the pivot translate, not the prototype's matrix
    assert abs(pelvis.vertices[2][1] - 0.6) < 1e-9       # 0.1 * 1 + 0.5
    assert abs(hip.vertices[2][1] - 1.6) < 1e-9          # instance sits at +1 (the shift back), then the prototype
    gm = ground.model_from_rwx(m)
    from limbo import aw_names
    hip_node = [n for n in gm.nodes if n.limb == aw_names.TAG_TO_CLASSIC[2]][0]
    assert abs(hip_node.rest_pos[1] - (-1.0)) < 1e-9     # metres: -1 file unit x scale .1 x 10


def test_skinned_avatars_keep_texture_coordinates_and_image_names():
    from limbo.avatar import load_avatar
    av = load_avatar(FILES / "sile_abby.zip")
    m = av.model
    assert ("sile_abby_body.jpg", "") in m.textures
    assert all(len(mesh.uvs) == len(mesh.positions) for mesh in m.meshes)
    from limbo.preview import avatar_json
    skin = avatar_json(av)["skins"][0]
    assert skin["texture"] and len(skin["uvs"]) * 3 == len(skin["positions"]) * 2


def test_text_x_keeps_texture_coordinates_and_image_names():
    from limbo.avatar import load_avatar
    xs = load_avatar(FILES / "ocm_shadowgirl1.zip").model          # text .x: MeshTextureCoords, TextureFilename
    assert xs.textures[0][0] == "logogirl_body2.jpg" and xs.meshes[0].uvs


def test_skinned_mesh_hung_on_a_turned_node():
    """sile_femaletourist hangs its meshes on the pelvis node, turned -90 degrees about x,
    while the vertices are already in model space: the bones' bind matrices say so. The
    rest pose must come out upright and the skin must agree with the skeleton."""
    from limbo.avatar import load_avatar
    from limbo.xmodel import mat_point
    av = load_avatar(FILES / "sile_femaletourist.zip")
    m = av.model
    assert abs(av.height_m() - 1.79) < 0.03
    holders = m.mesh_nodes()
    for mi, mesh in enumerate(m.meshes):
        wm = m.mesh_matrix(mi, holders)
        for b in mesh.bones[:5]:
            bw = m.world_matrix(m.node_index(b.node))
            for v, _w in b.weights[:10]:
                a = mat_point(wm, mesh.positions[v]); c = mat_point(mat_mul(bw, b.offset), mesh.positions[v])
                assert max(abs(a[i] - c[i]) for i in range(3)) < 1e-6


@pytest.mark.parametrize("name", ["sile_femaletourist.zip", "ocm_shadowgirl1.zip"])
def test_skinned_models_keep_their_normals(name):
    """The author's normals (smooth across mesh seams) are read from assbin and DirectX .x."""
    from limbo.avatar import load_avatar
    m = load_avatar(FILES / name).model
    assert all(len(x.normals) == len(x.positions) for x in m.meshes), name
