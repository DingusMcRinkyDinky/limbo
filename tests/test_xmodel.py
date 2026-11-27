import io
import zipfile

import pytest

from limbo import aw_names
from limbo.xmodel import (ModelFormatError, mat_mul, mszip_compress, mszip_decompress, read_assbin, read_model,
                          read_x, write_x_text, x_text_to_binary)
from pathlib import Path

BUNDLED = Path(__file__).resolve().parent.parent / "app" / "avatars"   # official avatars shipped with the app


def _assbin(name):
    z = zipfile.ZipFile(io.BytesIO((BUNDLED / name).read_bytes()))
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
