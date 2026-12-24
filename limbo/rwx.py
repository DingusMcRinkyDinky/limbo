"""Minimal RenderWare script (.rwx) reader for Active Worlds avatars.

Enough for classic avatars: nested clumps with transforms and joint transforms,
vertices, triangles/quads/polygons, colour/opacity, tags, protos. Textures are
recorded by name only. Units are decametres (AW convention: 1 unit = 10 m).

Matrix convention is RenderWare's row-vector form: v' = v * M, translation in
m[12], m[13], m[14].

Frame: the avatar files face +Z with the left arm at +X; text sequences use this same
frame (binary sequences are left-handed and get converted when read, see seq_binary).
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field

from .quat import Vec3

Mat4 = list[float]

IDENTITY4: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]


def mat_mul(a: Mat4, b: Mat4) -> Mat4:
    """Row-vector convention: (v*a)*b == v*(a*b)."""
    out = [0.0] * 16
    for r in range(4):
        for c in range(4):
            out[r * 4 + c] = sum(a[r * 4 + k] * b[k * 4 + c] for k in range(4))
    return out


def transform_point(m: Mat4, p: Vec3) -> Vec3:
    x, y, z = p
    return (
        x * m[0] + y * m[4] + z * m[8] + m[12],
        x * m[1] + y * m[5] + z * m[9] + m[13],
        x * m[2] + y * m[6] + z * m[10] + m[14],
    )


def mat_translate(t: Vec3) -> Mat4:
    m = list(IDENTITY4)
    m[12], m[13], m[14] = t
    return m


def mat_scale(s: Vec3) -> Mat4:
    m = list(IDENTITY4)
    m[0], m[5], m[10] = s
    return m


def mat_rotate(axis: Vec3, angle_deg: float) -> Mat4:
    x, y, z = axis
    n = math.sqrt(x * x + y * y + z * z)
    if n < 1e-12:
        return list(IDENTITY4)
    x, y, z = x / n, y / n, z / n
    a = math.radians(angle_deg)
    c, s, t = math.cos(a), math.sin(a), 1 - math.cos(a)
    # row-vector rotation matrix (transpose of the column form)
    return [
        t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0,
        t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0,
        t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0,
        0, 0, 0, 1,
    ]


@dataclass
class Clump:
    tag: int | None = None
    name: str = ""
    matrix: Mat4 = field(default_factory=lambda: list(IDENTITY4))  # relative to parent clump
    vertices: list[Vec3] = field(default_factory=list)
    uvs: list[tuple[float, float] | None] = field(default_factory=list)
    faces: list[list[int]] = field(default_factory=list)   # 0-based vertex indices
    face_colors: list[Vec3] = field(default_factory=list)
    face_opacity: list[float] = field(default_factory=list)
    face_textures: list[str | None] = field(default_factory=list)
    children: list["Clump"] = field(default_factory=list)
    parent: "Clump | None" = field(default=None, repr=False)

    def iter_all(self):
        yield self
        for c in self.children:
            yield from c.iter_all()

    def world_matrix(self) -> Mat4:
        m = self.matrix
        p = self.parent
        while p is not None:
            m = mat_mul(m, p.matrix)
            p = p.parent
        return m


@dataclass
class RwxModel:
    root: Clump
    protos: dict[str, list[list[str]]] = field(default_factory=dict)
    unknown_commands: dict[str, int] = field(default_factory=dict)
    skipped_faces: int = 0  # faces that name a vertex the clump does not have

    def clumps(self) -> list[Clump]:
        return list(self.root.iter_all())

    def tagged(self) -> dict[int, Clump]:
        out: dict[int, Clump] = {}
        for c in self.root.iter_all():
            if c.tag is not None and c.tag not in out:
                out[c.tag] = c
        return out

    def bbox(self) -> tuple[Vec3, Vec3] | None:
        lo = [math.inf] * 3
        hi = [-math.inf] * 3
        found = False
        for c in self.root.iter_all():
            if not c.vertices:
                continue
            wm = c.world_matrix()
            for v in c.vertices:
                p = transform_point(wm, v)
                for i in range(3):
                    lo[i] = min(lo[i], p[i])
                    hi[i] = max(hi[i], p[i])
                found = True
        if not found:
            return None
        return (lo[0], lo[1], lo[2]), (hi[0], hi[1], hi[2])

    def height_m(self) -> float | None:
        bb = self.bbox()
        if bb is None:
            return None
        return (bb[1][1] - bb[0][1]) * 10.0

    def vertex_count(self) -> int:
        return sum(len(c.vertices) for c in self.root.iter_all())

    def face_count(self) -> int:
        return sum(len(c.faces) for c in self.root.iter_all())


class RwxError(ValueError):
    pass


class _State:
    def __init__(self):
        self.color: Vec3 = (1.0, 1.0, 1.0)
        self.opacity: float = 1.0
        self.texture: str | None = None

    def copy(self) -> "_State":
        s = _State()
        s.color, s.opacity, s.texture = self.color, self.opacity, self.texture
        return s


def _tokenize(text: str) -> list[list[str]]:
    rows = []
    for raw in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        rows.append(line.split())
    return rows


def parse_rwx(text: str) -> RwxModel:
    rows = _tokenize(text)
    protos: dict[str, list[list[str]]] = {}
    # Inline protos first (protobegin NAME ... protoend; protoinstance NAME).
    expanded: list[list[str]] = []
    i = 0
    while i < len(rows):
        row = rows[i]
        cmd = row[0].lower()
        if cmd == "protobegin":
            name = row[1].lower() if len(row) > 1 else ""
            body: list[list[str]] = []
            i += 1
            while i < len(rows) and rows[i][0].lower() != "protoend":
                body.append(rows[i])
                i += 1
            protos[name] = body
        elif cmd == "protoinstance":
            # a prototype instance has its own transform scope: a Transform inside the prototype
            # applies on top of where the instance sits, and everything is restored afterwards
            # (COBDump3 exports place each body part's geometry this way)
            name = row[1].lower() if len(row) > 1 else ""
            expanded.append(["__protopush"])
            expanded.extend(protos.get(name, []))
            expanded.append(["__protopop"])
        else:
            expanded.append(row)
        i += 1

    root = Clump(name="model")
    model = RwxModel(root=root, protos=protos)
    current = root
    state = _State()
    state_stack: list[_State] = []
    ctm: Mat4 = list(IDENTITY4)
    ctm_stack: list[Mat4] = []        # saved by clumpbegin, restored by clumpend
    tbegin_stack: list[Mat4] = []     # saved by transformbegin, restored by transformend
    clump_stack: list[Clump] = []
    first_stack: list[int] = []       # saved by clumpbegin, restored by clumpend
    proto_stack: list[tuple] = []     # (ctm, transformbegin depth, first vertex) at each prototype instance
    first = 0                         # faces count their vertices from here

    _num = re.compile(r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")

    def floats(row, n, start=1):
        # old files glue numbers together ("0-.007"): split on number boundaries
        toks = _num.findall(" ".join(row[start:]))
        if len(toks) < n:
            raise RwxError(f"bad numbers in: {' '.join(row)}")
        return [float(x) for x in toks[:n]]

    for row in expanded:
        cmd = row[0].lower()
        if cmd in ("vertexext", "triangleext", "quadext", "polygonext", "textureext"):
            cmd = cmd[:-3]  # older exporters write these; the original program reads them alike
        if cmd in ("modelbegin", "modelend", "identityjoint", "jointtransformbegin",
                   "jointtransformend", "addhint", "removehint", "lightsampling",
                   "geometrysampling", "texturemodes", "materialmodes", "surface",
                   "ambient", "diffuse", "specular", "axisalignment", "hints",
                   "addmaterialmode", "removematerialmode", "addtexturemode",
                   "removetexturemode", "collision", "tagbegin", "tagend", "opacityfix",
                   "randomuvs", "seamless", "texturedithering", "trace", "blockbegin", "blockend"):
            continue
        if cmd == "__protopush":
            # a prototype numbers its vertices from 1, also when others came before it in the clump
            proto_stack.append((list(ctm), len(tbegin_stack), first))
            first = len(current.vertices)
            continue
        if cmd == "__protopop":
            if proto_stack:
                ctm, depth, first = proto_stack.pop()
                del tbegin_stack[depth:]
            continue
        if cmd == "clumpbegin":
            clump = Clump(matrix=list(ctm), parent=current)
            first_stack.append(first)
            first = 0
            current.children.append(clump)
            clump_stack.append(current)
            current = clump
            state_stack.append(state)
            state = state.copy()
            ctm_stack.append(ctm)
            ctm = list(IDENTITY4)
        elif cmd == "clumpend":
            if not clump_stack:
                raise RwxError("clumpend without clumpbegin")
            current = clump_stack.pop()
            first = first_stack.pop()
            state = state_stack.pop()
            ctm = ctm_stack.pop()
        elif cmd == "transformbegin":
            tbegin_stack.append(list(ctm))
        elif cmd == "transformend":
            if tbegin_stack:
                ctm = tbegin_stack.pop()
        elif cmd == "identity":
            ctm = list(IDENTITY4)
        elif cmd == "transform":
            m = floats(row, 16)
            # RenderWare uses the 4x3 affine part; old exporters leave junk in the
            # last column (helmut.rwx has m[11] = -1.93, m[15] = 0).
            m[3] = m[7] = m[11] = 0.0
            m[15] = 1.0
            # inside a prototype instance the matrix is relative to where the instance sits
            ctm = mat_mul(m, proto_stack[-1][0]) if proto_stack else m
        elif cmd == "translate":
            ctm = mat_mul(mat_translate(tuple(floats(row, 3))), ctm)  # type: ignore[arg-type]
        elif cmd == "scale":
            ctm = mat_mul(mat_scale(tuple(floats(row, 3))), ctm)  # type: ignore[arg-type]
        elif cmd == "rotate":
            v = floats(row, 4)
            ctm = mat_mul(mat_rotate((v[0], v[1], v[2]), v[3]), ctm)
        elif cmd == "tag":
            try:
                current.tag = int(row[1])
            except (IndexError, ValueError):
                raise RwxError(f"bad tag: {' '.join(row)}") from None
        elif cmd == "color":
            c = floats(row, 3)
            state.color = (c[0], c[1], c[2])
        elif cmd == "opacity":
            state.opacity = floats(row, 1)[0]
        elif cmd == "texture":
            name = row[1] if len(row) > 1 else "null"
            state.texture = None if name.lower() == "null" else name
        elif cmd == "vertex":
            v = floats(row, 3)
            p = (v[0], v[1], v[2])
            if ctm != IDENTITY4:
                p = transform_point(ctm, p)  # transform inside a clump bakes into vertices
            current.vertices.append(p)
            uv = None
            low = [t.lower() for t in row]
            if "uv" in low:
                k = low.index("uv")
                try:
                    uv = (float(row[k + 1]), float(row[k + 2]))
                except (IndexError, ValueError):
                    uv = None
            current.uvs.append(uv)
        elif cmd in ("triangle", "quad", "polygon"):
            if cmd == "polygon":
                n = int(row[1])
                idx = [int(x) - 1 for x in row[2:2 + n]]
            else:
                n = 3 if cmd == "triangle" else 4
                idx = [int(x) - 1 for x in row[1:1 + n]]
            idx = [first + k for k in idx]
            if any(k < first or k >= len(current.vertices) for k in idx):
                model.skipped_faces += 1  # as the original program: the face is dropped, the rest of the model is read
                continue
            current.faces.append(idx)
            current.face_colors.append(state.color)
            current.face_opacity.append(state.opacity)
            current.face_textures.append(state.texture)
        else:
            model.unknown_commands[cmd] = model.unknown_commands.get(cmd, 0) + 1
    return model


def read_rwx(path) -> RwxModel:
    with open(path, "rb") as f:
        data = f.read()
    return parse_rwx(data.decode("latin-1"))


def looks_like_rwx(data: bytes) -> bool:
    head = data[:2048].lower()
    return b"modelbegin" in head or b"clumpbegin" in head or b"protobegin" in head
