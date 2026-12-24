"""Minimal RenderWare script (.rwx) reader for Active Worlds avatars.

Enough for classic avatars: nested clumps with transforms and joint transforms,
vertices, triangles/quads/polygons, colour/opacity, tags, protos. Textures are
recorded by name only; the ready-made shapes (block, sphere ...) are not drawn. Units are decametres (AW convention: 1 unit = 10 m).

Matrix convention is RenderWare's row-vector form: v' = v * M, translation in
m[12], m[13], m[14].

Frame: the avatar files face +Z with the left arm at +X; text sequences use this same
frame (binary sequences are left-handed and get converted when read, see seq_binary).
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field, replace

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
    protos: dict[str, Clump] = field(default_factory=dict)
    unknown_commands: dict[str, int] = field(default_factory=dict)
    skipped_faces: int = 0  # faces that name a vertex the clump does not have
    ignored_lines: list[tuple[int, str]] = field(default_factory=list)  # (line number, why it was passed over)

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


# --- one line, read as the original program reads it ------------------------------

_SPACE = " \t\n\v\f\r"
# A number ends at the first character it cannot use, but digits, signs and points glued to its end
# are swallowed with it: "0-.007 3" is 0 and then 3.
_FLOAT = re.compile(r"[ \t]*(?=[-+.0-9])([-+]?)([0-9]*)\.?([0-9]*)(?:([eE])(?:[ \t]*(?=[-+0-9])([-+]?[0-9]*)[-+0-9]*)?)?[-+.0-9]*")
_INT = re.compile(r"[ \t]*(?=[-+0-9])([-+]?)([0-9]*)[-+0-9]*")
# "#!" is read past, so what follows it counts; any other # ends the line
_WORD = re.compile(r"(?:[ \t]*#!)*[ \t]*([A-Za-z0-9_!][^ \t\n\v\f\r]*)")


class _Line:
    def __init__(self, text: str):
        self.text = text
        self.at = 0

    def word(self) -> str | None:
        m = _WORD.match(self.text, self.at)
        if m is None:
            return None
        self.at = m.end()
        return m.group(1).lower()

    def int(self) -> int | None:
        m = _INT.match(self.text, self.at)
        if m is None:
            return None
        self.at = m.end()
        n = int(m.group(2) or 0)
        return -n if m.group(1) == "-" else n

    def float(self) -> float | None:
        m = _FLOAT.match(self.text, self.at)
        if m is None:
            return None
        self.at = m.end()
        sign, whole, part, e, power = m.groups()
        v = float(f"{whole or 0}.{part or 0}")
        if e:
            digits = (power or "1").lstrip("+-") or "0"
            n = min(int(digits), 300)
            v *= 10.0 ** (-n if power and power[0] == "-" else n)
        return -v if sign == "-" else v

    def floats(self, n: int) -> list[float] | None:
        out = []
        for _ in range(n):
            v = self.float()
            if v is None:
                return None
            out.append(v)
        return out


class _Ignored(Exception):
    """A line the original program passes over, with a warning at most."""


def _share(v: float) -> float:
    """A colour share. The original keeps it in a byte without holding it to 0-1, so it wraps round."""
    return v if 0.0 <= v <= 1.0 else (int(v * 255.0) & 255) / 255.0


# file kinds that leave a trace in a texture's name when it is cut
_KEPT_KINDS = ("gif", "png", "tif", "emf", "wmf", "ico")


def texture_name(name: str) -> str:
    """The name a texture goes by in the original program: lower case and without its file kind, though
    brick.gif becomes brick_gif. It cuts twice: a.b.jpg is a."""
    name = name.lower()
    for _ in range(2):
        stem, dot, kind = name.rpartition(".")
        if dot:
            name = f"{stem}_{kind}" if kind in _KEPT_KINDS else stem
    return name


def _affine(e: list[float]) -> Mat4:
    # RenderWare uses the 4x3 affine part; old exporters leave junk in the last column
    # (helmut.rwx has m[11] = -1.93, m[15] = 0).
    return [e[0], e[1], e[2], 0.0, e[4], e[5], e[6], 0.0, e[8], e[9], e[10], 0.0, e[12], e[13], e[14], 1.0]


@dataclass(frozen=True)
class _Material:
    color: Vec3 = (0.0, 0.0, 0.0)   # what the original starts with
    opacity: float = 1.0
    texture: str | None = None


@dataclass
class _Open:
    """A clump being read. Faces count the vertices written in the clump itself, not those that came
    with a prototype instance: own[n-1] is where vertex n lies in clump.vertices."""
    clump: Clump
    own: list[int] = field(default_factory=list)


# read by the original but without an effect on what Limbo shows
_QUIET = {
    "modelbegin", "identityjoint", "addhint", "removehint", "hints", "lightsampling", "geometrysampling",
    "texturemode", "texturemodes", "addtexturemode", "removetexturemode", "textureaddressmode",
    "texturemipmapstate", "texturedithering", "materialmode", "materialmodes", "addmaterialmode",
    "removematerialmode", "surface", "ambient", "diffuse", "specular", "axisalignment", "collision", "tagbegin",
    "tagend", "opacityfix", "randomuvs", "seamless", "trace", "blockbegin", "blockend",
}


class _Loader:
    def __init__(self):
        self.root = Clump(name="model")
        self.model = RwxModel(root=self.root)
        self.open: list[_Open] = []
        self.materials = [_Material()]
        self.transforms = [list(IDENTITY4)]       # one stack for clumps and TransformBegin alike
        self.protos = self.model.protos
        self.in_proto: str | None = None
        self.shapes: set[int] = set()             # clumps that hold a ready-made shape (block, sphere ...)

    # --- state ---------------------------------------------------------------------

    def need_clump(self) -> _Open:
        if not self.open:
            raise _Ignored("outside every clump")
        return self.open[-1]

    def material(self, **change) -> None:
        self.materials[-1] = replace(self.materials[-1], **change)

    def before(self, m: Mat4) -> None:
        self.transforms[-1] = mat_mul(m, self.transforms[-1])

    def push(self, clump: Clump) -> None:
        self.open.append(_Open(clump))
        self.materials.append(self.materials[-1])
        self.transforms.append(list(IDENTITY4))

    def pop(self) -> None:
        if not self.open:
            return
        self.open.pop()
        if len(self.materials) > 1:
            self.materials.pop()
        if len(self.transforms) > 1:
            self.transforms.pop()

    # --- commands ------------------------------------------------------------------

    def run(self, cmd: str, line: _Line) -> None:
        if cmd in ("vertex", "vertexext"):
            self.vertex(line)
        elif cmd in ("triangle", "triangleext"):
            self.face(line, 3)
        elif cmd in ("quad", "quadext"):
            self.face(line, 4)
        elif cmd in ("polygon", "polygonext"):
            n = line.int()
            if n is None:
                raise _Ignored("bad numbers")
            self.face(line, n)
        elif cmd == "clumpbegin":
            clump = Clump(matrix=list(self.transforms[-1]))
            if self.open:
                clump.parent = self.open[-1].clump
                clump.parent.children.append(clump)
            elif not self.root.children:          # only the first clump at the top is the model
                clump.parent = self.root
                self.root.children.append(clump)
            self.push(clump)
        elif cmd == "clumpend":
            self.pop()
        elif cmd == "protobegin":
            name = line.word()
            if name is None:
                raise RwxError("protobegin without a name")
            if self.in_proto is not None:
                raise RwxError("a prototype inside a prototype")
            self.in_proto = name
            self.protos[name] = Clump(name=name)
            self.push(self.protos[name])
        elif cmd == "protoend":
            if self.in_proto is None:
                raise RwxError("protoend without protobegin")
            self.in_proto = None
            self.pop()
        elif cmd in ("protoinstance", "protoinstancegeometry"):
            self.instance(line, own_material=cmd == "protoinstancegeometry")
        elif cmd == "materialbegin":
            self.materials.append(self.materials[-1])
        elif cmd == "materialend":
            if len(self.materials) < 2:
                raise _Ignored("nothing to end")
            self.materials.pop()
        elif cmd in ("transformbegin", "jointtransformbegin"):
            self.transforms.append(list(self.transforms[-1]))
        elif cmd in ("transformend", "jointtransformend"):
            if len(self.transforms) < 2:
                raise _Ignored("nothing to end")
            self.transforms.pop()
        elif cmd == "identity":
            self.transforms[-1] = list(IDENTITY4)
        elif cmd == "transform":
            self.need_clump()
            e = [line.float() for _ in range(16)]
            self.transforms[-1] = _affine([v or 0.0 for v in e])   # missing numbers count as 0
            if None in e:
                raise _Ignored("fewer than 16 numbers")
        elif cmd == "transformjoint":
            self.need_clump()
            self.before(_affine(self.numbers(line, 16)))
        elif cmd == "translate":
            self.need_clump()
            self.before(mat_translate(tuple(self.numbers(line, 3))))  # type: ignore[arg-type]
        elif cmd == "scale":
            self.before(mat_scale(tuple(self.numbers(line, 3))))  # type: ignore[arg-type]
        elif cmd in ("rotate", "rotatejoint"):
            self.need_clump()
            x, y, z, angle = self.numbers(line, 4)
            self.before(mat_rotate((x, y, z), angle))
        elif cmd == "tag":
            here = self.need_clump()
            tag = line.int()
            if tag is None:
                raise _Ignored("bad tag")
            here.clump.tag = tag
        elif cmd == "color":
            r, g, b = self.numbers(line, 3)
            self.material(color=(_share(r), _share(g), _share(b)))
        elif cmd == "opacity":
            self.material(opacity=_share(self.numbers(line, 1)[0]))
        elif cmd in ("texture", "textureext"):
            self.texture(line)
        elif cmd not in _QUIET:
            if cmd in ("block", "cone", "cylinder", "disc", "hemisphere", "sphere") and self.open:
                self.shapes.add(id(self.open[-1].clump))
            self.model.unknown_commands[cmd] = self.model.unknown_commands.get(cmd, 0) + 1

    @staticmethod
    def numbers(line: _Line, n: int) -> list[float]:
        v = line.floats(n)
        if v is None:
            raise _Ignored("bad numbers")
        return v

    def vertex(self, line: _Line) -> None:
        here = self.need_clump()
        v = line.floats(3)
        if v is None:
            raise RwxError("bad numbers in a vertex")   # the one fault in a line that stops the original
        m = self.transforms[-1]
        p = (v[0], v[1], v[2])
        here.own.append(len(here.clump.vertices))
        here.clump.vertices.append(p if m == IDENTITY4 else transform_point(m, p))   # baked into the vertices
        here.clump.uvs.append(None)
        while (word := line.word()) is not None:
            n = {"uv": 2, "prelight": 3, "normal": 3}.get(word)
            values = line.floats(n) if n else None
            if values is None:
                raise _Ignored(f"bad {word}")
            if word == "uv":
                here.clump.uvs[-1] = (values[0], values[1])

    def face(self, line: _Line, n: int) -> None:
        here = self.need_clump()
        idx = []
        for _ in range(n):
            k = line.int()
            if k is None:
                raise _Ignored("too few corners")
            if not 1 <= k <= len(here.own):
                self.model.skipped_faces += 1
                return
            idx.append(here.own[k - 1])
        word = line.word()
        if word is not None and (word != "tag" or line.int() is None):
            raise _Ignored(f"unknown word {word}")
        if not idx:
            return
        c, m = here.clump, self.materials[-1]
        c.faces.append(idx)
        c.face_colors.append(m.color)
        c.face_opacity.append(m.opacity)
        c.face_textures.append(m.texture)

    def texture(self, line: _Line) -> None:
        name = line.word()
        if name is None:
            raise _Ignored("no name")
        name = texture_name(name)
        if name != "null":
            extra = line.word()
            if extra is not None and (extra not in ("mask", "bump") or line.word() is None):
                raise _Ignored(f"unknown word {extra}")
        self.material(texture=None if name == "null" else name)

    # --- prototypes ------------------------------------------------------------------

    def instance(self, line: _Line, own_material: bool) -> None:
        name = line.word()
        if name is None:
            raise RwxError("protoinstance without a name")
        proto = self.protos.get(name)
        if proto is None:
            raise _Ignored(f"no prototype {name}")
        if name == self.in_proto:
            raise RwxError("a prototype that contains itself")
        into = self.need_clump().clump
        material = self.materials[-1] if own_material else None
        # A prototype that holds nothing of its own is a wrapper: its clumps are taken apart too.
        wrapper = not proto.vertices and id(proto) not in self.shapes
        self.pour(proto, into, material)
        for child in proto.children:
            if wrapper:
                self.pour(child, into, material)
                for grandchild in child.children:
                    self.copy(grandchild, into, material, self.transforms[-1])
            else:
                self.copy(child, into, material, self.transforms[-1])

    def pour(self, source: Clump, into: Clump, material: _Material | None) -> None:
        """What lies in a clump itself, moved by the present transform and laid in the open one."""
        if source.tag and not into.tag:
            if into.vertices:                     # another part's: this one keeps its own joint
                part = Clump(parent=into)
                into.children.append(part)
                into = part
            into.tag = source.tag
        self.add(source, into, material, self.transforms[-1])

    @staticmethod
    def add(source: Clump, into: Clump, material: _Material | None, m: Mat4) -> None:
        base = len(into.vertices)
        into.vertices.extend(source.vertices if m == IDENTITY4 else [transform_point(m, v) for v in source.vertices])
        into.uvs.extend(source.uvs)
        into.faces.extend([base + k for k in f] for f in source.faces)
        n = len(source.faces)
        into.face_colors.extend([material.color] * n if material else source.face_colors)
        into.face_opacity.extend([material.opacity] * n if material else source.face_opacity)
        into.face_textures.extend([material.texture] * n if material else source.face_textures)

    def copy(self, source: Clump, into: Clump, material: _Material | None, m: Mat4 | None = None) -> None:
        """A clump with all below it; only the topmost is moved, the others hang on it."""
        clump = Clump(tag=source.tag, matrix=mat_mul(source.matrix, m) if m else list(source.matrix), parent=into)
        into.children.append(clump)
        if id(source) in self.shapes:
            self.shapes.add(id(clump))
        self.add(source, clump, material, IDENTITY4)
        for child in source.children:
            self.copy(child, clump, material)


def parse_rwx(text: str) -> RwxModel:
    """What a wrong line gives here is what it gives in the original program: most are passed over
    (see RwxModel.ignored_lines), a few refuse the whole file (RwxError)."""
    if "\n" not in text:
        text = text.replace("\r", "\n")
    loader = _Loader()
    for number, raw in enumerate(text.split("\n"), 1):
        raw = raw.strip(_SPACE)
        if not raw or (raw[0] == "#" and raw[:2] != "#!"):
            continue
        line = _Line(raw)
        cmd = line.word()
        if cmd is None:
            continue
        if cmd == "modelend":
            break
        try:
            loader.run(cmd, line)
        except _Ignored as e:
            loader.model.ignored_lines.append((number, f"{cmd}: {e}"))
        except RwxError as e:
            raise RwxError(f"line {number}: {e} (Active Worlds refuses the model too): {raw[:60]}") from None
    if not loader.root.children:
        raise RwxError("no clump in the file: there is no model to show")
    return loader.model


def read_rwx(path) -> RwxModel:
    with open(path, "rb") as f:
        data = f.read()
    return parse_rwx(data.decode("latin-1"))


def looks_like_rwx(data: bytes) -> bool:
    head = data[:2048].lower()
    return b"modelbegin" in head or b"clumpbegin" in head or b"protobegin" in head
