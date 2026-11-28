"""Skinned avatar models: Assimp binary dumps (.assbin) and DirectX .x files.

The official Active Worlds "sile" avatars are served as Assimp binary dumps of DirectX
originals. Assimp's DirectX importer mirrors the file (DirectX is left-handed): every
matrix M becomes S M S and every vertex z is negated, with S = diag(1, 1, -1), and the
face winding is reversed. Both readers here produce the same SkinnedModel in that
mirrored, right-handed convention, so a .x and its .assbin come out alike.

Matrices are 16 floats, row-major, column-vector convention (p' = M p), translation in
m[3], m[7], m[11], which is Assimp's aiMatrix4x4 layout. DirectX stores the transpose.

Sources: Assimp code/AssetLib/Assbin/AssbinLoader.cpp and code/Common/assbin_chunks.h;
Assimp code/AssetLib/X/XFileParser.cpp and XFileImporter.cpp; Wine dlls/d3dxof/parsing.c
(compressed layout: DWORD total size incl. 16-byte header, then per block WORD
uncompressed size, WORD compressed size including the "CK" signature, raw deflate data
using the previous block's output as dictionary).
"""
from __future__ import annotations

import math
import re
import struct
import zlib
from dataclasses import dataclass, field

Mat = list  # 16 floats, see module docstring
Vec3 = tuple

IDENTITY: Mat = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]


class ModelFormatError(ValueError):
    pass


# --- matrix helpers ---------------------------------------------------------------------

def mat_mul(a: Mat, b: Mat) -> Mat:
    out = [0.0] * 16
    for r in range(4):
        for c in range(4):
            out[r * 4 + c] = (a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c]
                              + a[r * 4 + 2] * b[8 + c] + a[r * 4 + 3] * b[12 + c])
    return out


def mat_point(m: Mat, p) -> Vec3:
    x, y, z = p
    return (m[0] * x + m[1] * y + m[2] * z + m[3],
            m[4] * x + m[5] * y + m[6] * z + m[7],
            m[8] * x + m[9] * y + m[10] * z + m[11])


def transpose(m: Mat) -> Mat:
    return [m[c * 4 + r] for r in range(4) for c in range(4)]


def mirror_z(m: Mat) -> Mat:
    """S M S with S = diag(1, 1, -1, 1): negate row 2 and column 2 (element [2][2] keeps its sign)."""
    out = list(m)
    for i in range(4):
        if i != 2:
            out[2 * 4 + i] = -out[2 * 4 + i]
            out[i * 4 + 2] = -out[i * 4 + 2]
    return out


# --- model ------------------------------------------------------------------------------

@dataclass
class SkinNode:
    name: str
    parent: int | None
    matrix: Mat
    children: list = field(default_factory=list)
    meshes: list = field(default_factory=list)


@dataclass
class SkinBone:
    node: str                 # name of the node this bone follows
    offset: Mat               # mesh space -> bone space at bind time
    weights: list             # [(vertex index, weight)]


@dataclass
class SkinMesh:
    positions: list           # [(x, y, z)] in the space of the node that holds the mesh
    faces: list               # [[i, j, k, ...]]
    bones: list = field(default_factory=list)
    material: int = 0
    name: str = ""
    uvs: list = field(default_factory=list)   # [(u, v)] per vertex, DirectX convention (v down from the image top)
    normals: list = field(default_factory=list)   # [(x, y, z)] per vertex as the file gives them (smooth across seams)


@dataclass
class SkinnedModel:
    nodes: list
    meshes: list
    colors: list = field(default_factory=list)   # per material: (r, g, b)
    textures: list = field(default_factory=list) # per material: (image file name or "", opacity image name or "")
    source: str = ""

    def node_index(self, name: str) -> int | None:
        for i, n in enumerate(self.nodes):
            if n.name == name:
                return i
        return None

    def world_matrix(self, i: int) -> Mat:
        m = self.nodes[i].matrix
        p = self.nodes[i].parent
        while p is not None:
            m = mat_mul(self.nodes[p].matrix, m)
            p = self.nodes[p].parent
        return m

    def mesh_nodes(self) -> dict:
        """mesh index -> index of the node that holds it."""
        out = {}
        for i, n in enumerate(self.nodes):
            for m in n.meshes:
                out.setdefault(m, i)
        return out

    def mesh_matrix(self, mi: int, holders: dict | None = None) -> Mat:
        """Mesh space -> model space at rest. A skinned mesh's space is the one its bones bind
        it in (a bone's rest world matrix times its offset): some exports hang the mesh on a
        node that is turned (sile_femaletourist: the pelvis, -90 degrees about x) while the
        vertices are already in model space. An unskinned mesh rides on its node."""
        mesh = self.meshes[mi]
        for b in mesh.bones:
            bi = self.node_index(b.node)
            if bi is not None:
                return mat_mul(self.world_matrix(bi), b.offset)
        holders = holders if holders is not None else self.mesh_nodes()
        return self.world_matrix(holders.get(mi, 0))

    def rest_vertices(self):
        """All vertices in model space at rest (bind pose), with their mesh index."""
        holders = self.mesh_nodes()
        for mi, mesh in enumerate(self.meshes):
            wm = self.mesh_matrix(mi, holders)
            for p in mesh.positions:
                yield mi, mat_point(wm, p)

    def bbox(self):
        lo = [math.inf] * 3
        hi = [-math.inf] * 3
        for _, p in self.rest_vertices():
            for k in range(3):
                lo[k] = min(lo[k], p[k])
                hi[k] = max(hi[k], p[k])
        return tuple(lo), tuple(hi)

    def vertex_count(self) -> int:
        return sum(len(m.positions) for m in self.meshes)

    def face_count(self) -> int:
        return sum(len(m.faces) for m in self.meshes)

    def bone_names(self) -> list:
        names = []
        for m in self.meshes:
            for b in m.bones:
                if b.node not in names:
                    names.append(b.node)
        return names


# --- Assimp binary dump ----------------------------------------------------------------

CHUNK_SCENE, CHUNK_NODE, CHUNK_MESH, CHUNK_BONE = 0x1239, 0x123C, 0x1237, 0x123A
CHUNK_MATERIAL, CHUNK_MATPROP, CHUNK_ANIM, CHUNK_NODEANIM = 0x123D, 0x123E, 0x123B, 0x1238
CHUNK_TEXTURE, CHUNK_LIGHT, CHUNK_CAMERA = 0x1236, 0x1235, 0x1234


class _R:
    def __init__(self, data: bytes, pos: int = 0):
        self.d = data
        self.p = pos

    def take(self, fmt: str):
        size = struct.calcsize("<" + fmt)
        if self.p + size > len(self.d):
            raise ModelFormatError(f"unexpected end of data at byte {self.p}")
        v = struct.unpack_from("<" + fmt, self.d, self.p)
        self.p += size
        return v

    def u32(self) -> int:
        return self.take("I")[0]

    def string(self) -> str:
        n = self.u32()
        if n >= 1024:
            raise ModelFormatError("string too long")
        s = self.d[self.p:self.p + n].decode("latin-1")
        self.p += n
        return s

    def mat(self) -> Mat:
        return list(self.take("16f"))

    def chunk(self, expected: int):
        tag, size = self.take("II")
        if tag != expected:
            raise ModelFormatError(f"expected chunk {expected:#x}, found {tag:#x} at byte {self.p - 8}")
        return size


def looks_like_assbin(data: bytes) -> bool:
    return data[:19] == b"ASSIMP.binary-dump."


def read_assbin(data: bytes, name: str = "") -> SkinnedModel:
    if not looks_like_assbin(data):
        raise ModelFormatError("not an Assimp binary dump")
    major, minor, _rev, _flags = struct.unpack_from("<4I", data, 44)
    shortened, compressed = struct.unpack_from("<2H", data, 60)
    if (major, minor) != (1, 0):
        raise ModelFormatError(f"unsupported assbin version {major}.{minor}")
    if shortened:
        raise ModelFormatError("shortened assbin files carry no geometry")
    body = data[512:]
    if compressed:
        body = zlib.decompress(body[4:])
    r = _R(body)
    r.chunk(CHUNK_SCENE)
    _flags, n_meshes, n_materials, n_anims, n_tex, n_lights, n_cams = r.take("7I")
    nodes: list = []
    _read_node(r, nodes, None)
    meshes = [_read_mesh(r) for _ in range(n_meshes)]
    mats = [_read_material(r) for _ in range(n_materials)]
    # animations, embedded textures, lights and cameras follow; avatars do not need them
    return SkinnedModel(nodes=nodes, meshes=meshes, colors=[m[0] for m in mats], textures=[m[1] for m in mats],
                        source=name or "assbin")


def _read_node(r: _R, nodes: list, parent: int | None) -> int:
    r.chunk(CHUNK_NODE)
    name = r.string()
    m = r.mat()
    n_children, n_meshes, n_meta = r.take("3I")
    idx = len(nodes)
    node = SkinNode(name=name, parent=parent, matrix=m)
    nodes.append(node)
    if parent is not None:
        nodes[parent].children.append(idx)
    node.meshes = list(r.take(f"{n_meshes}I")) if n_meshes else []
    for _ in range(n_children):
        _read_node(r, nodes, idx)
    for _ in range(n_meta):
        r.string()
        (kind,) = r.take("H")
        size = {0: 1, 1: 4, 2: 8, 3: 4, 4: 8, 6: 12, 8: 8, 9: 4}.get(kind)
        if kind == 5:
            r.string()
        elif size is None:
            raise ModelFormatError(f"unsupported node metadata type {kind}")
        else:
            r.p += size
    return idx


def _read_mesh(r: _R) -> SkinMesh:
    r.chunk(CHUNK_MESH)
    _prim, n_verts, n_faces, n_bones, material = r.take("5I")
    flags = r.u32()
    positions = []
    if flags & 0x1:
        vals = r.take(f"{3 * n_verts}f")
        positions = [(vals[i], vals[i + 1], vals[i + 2]) for i in range(0, len(vals), 3)]
    normals = []
    if flags & 0x2:
        vals = r.take(f"{3 * n_verts}f")            # the author's normals
        normals = [(vals[i], vals[i + 1], vals[i + 2]) for i in range(0, len(vals), 3)]
    if flags & 0x4:
        r.p += 24 * n_verts                       # tangents and bitangents
    for n in range(8):
        if not flags & (0x10000 << n):
            break
        r.p += 16 * n_verts                       # vertex colours
    uvs = []
    for n in range(8):
        if not flags & (0x100 << n):
            break
        r.u32()                                   # number of UV components
        if n == 0:                                # Assimp keeps v pointing up: back to DirectX's v down
            vals = r.take(f"{3 * n_verts}f")
            uvs = [(round(vals[i], 6), round(1.0 - vals[i + 1], 6)) for i in range(0, len(vals), 3)]
        else:
            r.p += 12 * n_verts                   # further texture coordinate sets
    small = n_verts < (1 << 16)
    faces = []
    for _ in range(n_faces):
        (k,) = r.take("H")
        faces.append(list(r.take(f"{k}{'H' if small else 'I'}")))
    bones = []
    for _ in range(n_bones):
        r.chunk(CHUNK_BONE)
        bname = r.string()
        n_w = r.u32()
        off = r.mat()
        w = r.take(f"{2 * n_w}I")
        weights = [(w[i], struct.unpack("<f", struct.pack("<I", w[i + 1]))[0]) for i in range(0, len(w), 2)]
        bones.append(SkinBone(node=bname, offset=off, weights=weights))
    return SkinMesh(positions=positions, faces=faces, bones=bones, material=material, uvs=uvs, normals=normals)


def _read_material(r: _R) -> tuple:
    """((r, g, b), (diffuse image, opacity image))"""
    r.chunk(CHUNK_MATERIAL)
    n_props = r.u32()
    color = (0.8, 0.8, 0.8)
    tex = {1: "", 8: ""}                          # aiTextureType: 1 diffuse, 8 opacity
    for _ in range(n_props):
        r.chunk(CHUNK_MATPROP)
        key = r.string()
        sem, idx, length, ptype = r.take("4I")
        raw = r.d[r.p:r.p + length]
        r.p += length
        if key == "$clr.diffuse" and ptype == 1 and length >= 12:
            color = struct.unpack_from("<3f", raw, 0)
        elif key == "$tex.file" and ptype == 3 and idx == 0 and sem in tex and length >= 4:
            (n,) = struct.unpack_from("<I", raw, 0)
            tex[sem] = image_name(raw[4:4 + n].decode("latin-1"))
    return color, (tex[1], tex[8])


def image_name(path: str) -> str:
    """The file name of a texture reference, without folders."""
    return path.replace("\\", "/").rsplit("/", 1)[-1].strip()


# --- DirectX .x ---------------------------------------------------------------------------

def looks_like_x(data: bytes) -> bool:
    return data[:4] == b"xof "


def mszip_decompress(data: bytes) -> bytes:
    """Body of a tzip/bzip .x file (bytes after the 16-byte header) -> uncompressed body."""
    (total,) = struct.unpack_from("<I", data, 0)
    pos, out, prev = 4, bytearray(), b""
    while pos + 4 <= len(data):
        dsize, csize = struct.unpack_from("<HH", data, pos)
        pos += 4
        chunk = data[pos:pos + csize]
        pos += csize
        if chunk[:2] != b"CK":
            raise ModelFormatError("compressed .x block without the CK signature")
        d = zlib.decompressobj(-15, zdict=prev) if prev else zlib.decompressobj(-15)
        block = d.decompress(chunk[2:])
        if len(block) != dsize:
            raise ModelFormatError(f"compressed .x block gave {len(block)} bytes, header says {dsize}")
        out += block
        prev = bytes(block[-32768:])
    if len(out) != total - 16:
        raise ModelFormatError(f"compressed .x gave {len(out)} bytes, header says {total - 16}")
    return bytes(out)


def mszip_compress(body: bytes) -> bytes:
    """Inverse of mszip_decompress (used for tests and export)."""
    out = bytearray(struct.pack("<I", len(body) + 16))
    prev = b""
    for i in range(0, len(body), 32768):
        block = body[i:i + 32768]
        c = zlib.compressobj(9, zlib.DEFLATED, -15, zdict=prev) if prev else zlib.compressobj(9, zlib.DEFLATED, -15)
        comp = c.compress(block) + c.flush()
        out += struct.pack("<HH", len(block), len(comp) + 2) + b"CK" + comp
        prev = block
    return bytes(out)


_TEXT_TOKEN = re.compile(
    r'\s+|//[^\n]*|#[^\n]*|(?P<guid><[^>]*>)|(?P<str>"[^"]*")|(?P<brace>[{}])|(?P<sep>[;,\[\]])'
    r"|(?P<num>[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)|(?P<name>[A-Za-z_$][\w.\-$]*)|(?P<dot>\.)|(?P<bad>.)",
    re.S)


def _text_tokens(body: str):
    out = []
    for m in _TEXT_TOKEN.finditer(body):
        kind = m.lastgroup
        if kind is None or kind in ("sep", "guid", "dot"):   # punctuation; "[...]" appears in templates
            continue
        v = m.group(kind)
        if kind == "num":
            out.append(("num", float(v)))
        elif kind == "str":
            out.append(("str", v[1:-1]))
        elif kind == "brace":
            out.append((v, None))
        elif kind == "name":
            out.append(("name", v))
        else:
            raise ModelFormatError(f"unexpected character {v!r} in .x text")
    return out


_BIN_KEYWORDS = {31: "template", 40: "WORD", 41: "DWORD", 42: "FLOAT", 43: "DOUBLE", 44: "CHAR",
                 45: "UCHAR", 46: "SWORD", 47: "SDWORD", 48: "void", 49: "string", 50: "unicode",
                 51: "cstring", 52: "array"}


def _bin_tokens(body: bytes, float_size: int):
    out, p, n = [], 0, len(body)
    ffmt = "<d" if float_size == 8 else "<f"
    while p + 2 <= n:
        (tok,) = struct.unpack_from("<H", body, p)
        p += 2
        if tok == 1:                                            # name
            (k,) = struct.unpack_from("<I", body, p)
            out.append(("name", body[p + 4:p + 4 + k].decode("latin-1")))
            p += 4 + k
        elif tok == 2:                                          # string + terminator token
            (k,) = struct.unpack_from("<I", body, p)
            out.append(("str", body[p + 4:p + 4 + k].decode("latin-1")))
            p += 4 + k + 2
        elif tok == 3:                                          # integer
            out.append(("num", float(struct.unpack_from("<I", body, p)[0])))
            p += 4
        elif tok == 5:                                          # GUID
            p += 16
        elif tok == 6:                                          # integer list
            (k,) = struct.unpack_from("<I", body, p)
            out.extend(("num", float(v)) for v in struct.unpack_from(f"<{k}I", body, p + 4))
            p += 4 + 4 * k
        elif tok == 7:                                          # float list
            (k,) = struct.unpack_from("<I", body, p)
            for i in range(k):
                out.append(("num", struct.unpack_from(ffmt, body, p + 4 + i * float_size)[0]))
            p += 4 + float_size * k
        elif tok == 10:
            out.append(("{", None))
        elif tok == 11:
            out.append(("}", None))
        elif tok in (12, 13, 14, 15, 16, 17, 18, 19, 20):
            continue                                            # punctuation
        elif tok in _BIN_KEYWORDS:
            out.append(("name", _BIN_KEYWORDS[tok]))
        else:
            raise ModelFormatError(f"unknown binary .x token {tok} at byte {p - 2}")
    return out


class _XParser:
    def __init__(self, tokens):
        self.t = tokens
        self.i = 0
        self.frames = []        # [name, parent index or None, matrix (file layout), meshes]
        self.meshes = []        # [positions, faces, bones [(name, weights, matrix)], material indices, materials]
        self.materials = {}     # name -> ((r, g, b), (image, ""))
        self.global_meshes = []

    def peek(self, k=0):
        return self.t[self.i + k] if self.i + k < len(self.t) else ("eof", None)

    def next(self):
        tok = self.peek()
        self.i += 1
        return tok

    def num(self) -> float:
        kind, v = self.next()
        if kind != "num":
            raise ModelFormatError(f"expected a number in .x data, found {kind} {v!r}")
        return v

    def expect(self, kind):
        k, v = self.next()
        if k != kind:
            raise ModelFormatError(f"expected {kind!r} in .x data, found {k} {v!r}")
        return v

    def skip_block(self):
        """After an opening brace: skip to the matching closing brace."""
        depth = 1
        while depth:
            k, _ = self.next()
            if k == "{":
                depth += 1
            elif k == "}":
                depth -= 1
            elif k == "eof":
                raise ModelFormatError("unbalanced braces in .x data")

    def object_header(self):
        """At an object's type name: returns (type, name) and consumes the opening brace."""
        kind = self.expect("name")
        name = ""
        if self.peek()[0] == "name":
            name = self.next()[1]
        elif self.peek()[0] == "str":
            name = self.next()[1]
        self.expect("{")
        return kind, name

    def parse(self):
        while self.peek()[0] != "eof":
            k, v = self.peek()
            if k == "name" and v == "template":
                self.next()
                self.expect("name")
                self.expect("{")
                self.skip_block()
                continue
            if k != "name":
                raise ModelFormatError(f"unexpected {k} {v!r} at the top of the .x file")
            kind, name = self.object_header()
            if kind == "Frame":
                self.frame(name, None)
            elif kind == "Mesh":
                self.global_meshes.append(self.mesh())
            elif kind == "Material":
                self.materials[name] = self.material()
            else:
                self.skip_block()

    def frame(self, name, parent):
        idx = len(self.frames)
        rec = [name, parent, list(IDENTITY), []]
        self.frames.append(rec)
        while True:
            k, v = self.peek()
            if k == "}":
                self.next()
                return
            if k == "{":                                         # reference: ignored
                self.next()
                self.skip_block()
                continue
            kind, cname = self.object_header()
            if kind == "FrameTransformMatrix":
                rec[2] = [self.num() for _ in range(16)]
                self.expect("}")
            elif kind == "Frame":
                self.frame(cname, idx)
            elif kind == "Mesh":
                rec[3].append(self.mesh())
            else:
                self.skip_block()

    def mesh(self):
        nv = int(self.num())
        positions = [(self.num(), self.num(), self.num()) for _ in range(nv)]
        nf = int(self.num())
        faces = []
        for _ in range(nf):
            k = int(self.num())
            faces.append([int(self.num()) for _ in range(k)])
        bones, face_mats, mats, uvs, vnormals = [], [], [], [], []
        while True:
            k, v = self.peek()
            if k == "}":
                self.next()
                break
            if k == "{":
                self.next()
                self.skip_block()
                continue
            kind, _ = self.object_header()
            if kind == "SkinWeights":
                bname = self.expect("str")
                nw = int(self.num())
                idx = [int(self.num()) for _ in range(nw)]
                ws = [self.num() for _ in range(nw)]
                m = [self.num() for _ in range(16)]
                self.expect("}")
                bones.append((bname, list(zip(idx, ws)), m))
            elif kind == "MeshMaterialList":
                nmat = int(self.num())
                nfi = int(self.num())
                face_mats = [int(self.num()) for _ in range(nfi)]
                while True:
                    k2, v2 = self.peek()
                    if k2 == "}":
                        self.next()
                        break
                    if k2 == "{":                                # reference to a top-level material
                        self.next()
                        ref = self.expect("name")
                        self.expect("}")
                        mats.append(self.materials.get(ref, ((0.8, 0.8, 0.8), ("", ""))))
                        continue
                    kind2, _ = self.object_header()
                    if kind2 == "Material":
                        mats.append(self.material())
                    else:
                        self.skip_block()
                del nmat
            elif kind == "MeshTextureCoords":
                nuv = int(self.num())
                uvs = [(self.num(), self.num()) for _ in range(nuv)]
                self.expect("}")
            elif kind == "MeshNormals":
                nn = int(self.num())
                nrm = [(self.num(), self.num(), self.num()) for _ in range(nn)]
                nfn = int(self.num())
                vnormals = [None] * nv
                for fi in range(nfn):
                    k = int(self.num())
                    idx = [int(self.num()) for _ in range(k)]
                    if fi < len(faces):
                        for vi, ni in zip(faces[fi], idx):
                            if 0 <= vi < nv and 0 <= ni < nn and vnormals[vi] is None:
                                vnormals[vi] = nrm[ni]
                self.expect("}")
                vnormals = vnormals if all(x is not None for x in vnormals) else []
            else:
                self.skip_block()
        return [positions, faces, bones, face_mats, mats, uvs, vnormals]

    def material(self):
        rgba = [self.num() for _ in range(4)]
        _power = self.num()
        _spec = [self.num() for _ in range(3)]
        _emis = [self.num() for _ in range(3)]
        image = ""
        while True:
            k, _ = self.peek()
            if k == "}":
                self.next()
                break
            if k == "{":
                self.next()
                self.skip_block()
                continue
            kind, _ = self.object_header()
            if kind == "TextureFilename" and not image:
                image = image_name(self.expect("str"))
                self.expect("}")
            else:
                self.skip_block()
        return (rgba[0], rgba[1], rgba[2]), (image, "")


def read_x(data: bytes, name: str = "") -> SkinnedModel:
    if not looks_like_x(data):
        raise ModelFormatError("not a DirectX .x file")
    fmt = data[8:12]
    float_size = 8 if data[12:16] == b"0064" else 4
    body = data[16:]
    if fmt in (b"tzip", b"bzip"):
        body = mszip_decompress(body)
    if fmt in (b"txt ", b"tzip"):
        tokens = _text_tokens(body.decode("latin-1"))
    elif fmt in (b"bin ", b"bzip"):
        tokens = _bin_tokens(body, float_size)
    else:
        raise ModelFormatError(f"unsupported .x format {fmt!r}")
    px = _XParser(tokens)
    px.parse()
    return _x_to_model(px, name)


def _x_to_model(px: _XParser, name: str) -> SkinnedModel:
    """Build the model the way Assimp's DirectX importer does: transpose the matrices into
    column-vector form, mirror z, reverse the winding."""
    nodes: list = []
    top = [i for i, f in enumerate(px.frames) if f[1] is None]
    root_offset = 0
    if len(top) != 1 or px.global_meshes:
        nodes.append(SkinNode(name="$dummy_root", parent=None, matrix=list(IDENTITY)))
        root_offset = 1
    for i, (fname, parent, m, _meshes) in enumerate(px.frames):
        p = parent + root_offset if parent is not None else (0 if root_offset else None)
        nodes.append(SkinNode(name=fname, parent=p, matrix=mirror_z(transpose(m))))
    for i, n in enumerate(nodes):
        if n.parent is not None:
            nodes[n.parent].children.append(i)
    meshes: list = []
    colors: list = []
    textures: list = []

    def add_meshes(raw_list, node_idx):
        for positions, faces, bones, face_mats, mats, uvs, vnormals in raw_list:
            base = len(colors)
            mats = mats or [((0.8, 0.8, 0.8), ("", ""))]
            colors.extend(m[0] for m in mats)
            textures.extend(m[1] for m in mats)
            # one mesh per material, like Assimp, keeping the original vertex indices
            groups: dict = {}
            for fi, f in enumerate(faces):
                mat = face_mats[fi] if fi < len(face_mats) else (face_mats[-1] if face_mats else 0)
                groups.setdefault(mat, []).append(list(reversed(f)))
            for mat, fl in sorted(groups.items()):
                sm = SkinMesh(positions=[(x, y, -z) for x, y, z in positions], faces=fl,
                              bones=[SkinBone(node=b, offset=mirror_z(transpose(m)), weights=w) for b, w, m in bones],
                              material=base + (mat if mat < len(mats) else 0), uvs=list(uvs) if len(uvs) == len(positions) else [],
                              normals=[(x, y, -z) for x, y, z in vnormals] if len(vnormals) == len(positions) else [])
                nodes[node_idx].meshes.append(len(meshes))
                meshes.append(sm)

    for i, (_fname, _parent, _m, fmeshes) in enumerate(px.frames):
        add_meshes(fmeshes, i + root_offset)
    if px.global_meshes:
        add_meshes(px.global_meshes, 0)
    model = SkinnedModel(nodes=nodes, meshes=meshes, colors=colors, textures=textures, source=name or "x")
    if _faces_backwards(model):
        # Not every .x is stored like the official ones: DeltaWorldsTools / Blender / Ultimate
        # Unwrap3D exports (the OCM avatars) already face +Z with the left side at +X, and the
        # mirror above would turn them round. Undo it for those (checked on Shadow1, a horse
        # and a cat with their own sequences: only unmirrored do knees and forelegs bend right).
        for n in model.nodes:
            n.matrix = mirror_z(n.matrix)
        for mesh in model.meshes:
            mesh.positions = [(x, y, -z) for x, y, z in mesh.positions]
            mesh.normals = [(x, y, -z) for x, y, z in mesh.normals]
            mesh.faces = [list(reversed(f)) for f in mesh.faces]
            for b in mesh.bones:
                b.offset = mirror_z(b.offset)
        model.source += " (stored facing forward, not mirrored)"
    return model


def _faces_backwards(model: SkinnedModel) -> bool:
    """True when the avatar would face -Z: toes behind the ankles, else head behind the pelvis."""
    from . import aw_names
    pos = {}
    for i, n in enumerate(model.nodes):
        c = aw_names.to_classic(n.name)
        if c and c not in pos:
            m = model.world_matrix(i)
            pos[c] = (m[3], m[7], m[11])
    h, p = pos.get("head") or pos.get("neck"), pos.get("pelvis")
    if h and p and abs(h[2] - p[2]) > 0.05 and abs(h[2] - p[2]) > abs(h[1] - p[1]):   # four legs: the head is well ahead
        return h[2] < p[2]
    votes = []
    for side in ("lf", "rt"):
        a, t = pos.get(side + "ankle"), pos.get(side + "toes")
        if a and t and abs(t[2] - a[2]) > 0.01:
            votes.append(t[2] < a[2])
    if votes:
        return sum(votes) > len(votes) / 2
    return False


# --- writer (text .x), for tests and export ----------------------------------------------

def write_x_text(model: SkinnedModel) -> str:
    """Write the model as text .x, undoing the Assimp conventions (mirror z, winding,
    transposed matrices) so read_x(write_x_text(m)) gives m back."""
    def fmt_m(m):
        f = transpose(mirror_z(m))
        return ",".join(f"{v:.6f}" for v in f) + ";;"

    lines = ["xof 0303txt 0032", ""]

    def frame(i, depth):
        n = model.nodes[i]
        ind = " " * depth
        lines.append(f"{ind}Frame {n.name} {{")
        lines.append(f"{ind} FrameTransformMatrix {{ {fmt_m(n.matrix)} }}")
        for mi in n.meshes:
            m = model.meshes[mi]
            lines.append(f"{ind} Mesh {{")
            lines.append(f"{ind}  {len(m.positions)};")
            lines.append(",\n".join(f"{ind}  {x:.6f};{y:.6f};{-z:.6f};" for x, y, z in m.positions) + ";")
            lines.append(f"{ind}  {len(m.faces)};")
            lines.append(",\n".join(f"{ind}  {len(f)};" + ",".join(str(v) for v in reversed(f)) + ";" for f in m.faces) + ";")
            col = model.colors[m.material] if m.material < len(model.colors) else (0.8, 0.8, 0.8)
            lines.append(f"{ind}  MeshMaterialList {{ 1; {len(m.faces)}; " + ",".join("0" for _ in m.faces)
                         + f";; Material {{ {col[0]:.6f};{col[1]:.6f};{col[2]:.6f};1.000000;; 0.000000; 0.0;0.0;0.0;; 0.0;0.0;0.0;; }} }}")
            for b in m.bones:
                idx = ",".join(str(v) for v, _ in b.weights)
                ws = ",".join(f"{w:.6f}" for _, w in b.weights)
                lines.append(f'{ind}  SkinWeights {{ "{b.node}"; {len(b.weights)}; {idx}; {ws}; {fmt_m(b.offset)} }}')
            lines.append(f"{ind} }}")
        for c in n.children:
            frame(c, depth + 1)
        lines.append(f"{ind}}}")

    for i, n in enumerate(model.nodes):
        if n.parent is None:
            frame(i, 0)
    return "\n".join(lines) + "\n"


def x_text_to_binary(text: str) -> bytes:
    """Encode text .x as binary .x (for tests): names, strings, number lists, braces."""
    toks = _text_tokens(text.split("\n", 1)[1])
    out = bytearray(b"xof 0303bin 0032")
    nums: list = []

    def flush():
        if not nums:
            return
        if all(float(v).is_integer() and 0 <= v < 2 ** 32 for v in nums):
            out.extend(struct.pack("<HI", 6, len(nums)) + struct.pack(f"<{len(nums)}I", *[int(v) for v in nums]))
        else:
            out.extend(struct.pack("<HI", 7, len(nums)) + struct.pack(f"<{len(nums)}f", *nums))
        nums.clear()

    for kind, v in toks:
        if kind == "num":
            nums.append(v)
            continue
        flush()
        if kind == "name":
            raw = v.encode("latin-1")
            out.extend(struct.pack("<HI", 1, len(raw)) + raw)
        elif kind == "str":
            raw = v.encode("latin-1")
            out.extend(struct.pack("<HI", 2, len(raw)) + raw + struct.pack("<H", 20))
        elif kind == "{":
            out.extend(struct.pack("<H", 10))
        elif kind == "}":
            out.extend(struct.pack("<H", 11))
    flush()
    return bytes(out)


def read_model(data: bytes, name: str = "") -> SkinnedModel:
    if looks_like_assbin(data):
        return read_assbin(data, name)
    if looks_like_x(data):
        return read_x(data, name)
    raise ModelFormatError(f"{name or 'file'}: not an Assimp dump or a DirectX .x file")
